> **历史文档 / 已废弃**：本计划对应的 `context-rescue` / 近窗提醒 / 超窗自动折叠已在本次改动（v1.28.0，基于 v1.27.7）全部移除；压缩改由宿主的 billion-context 承担。以下内容仅作设计沿革记录，不再反映当前实现。

# Marvis × DSH 全面适配：超窗自救（学习 WorkBuddy）+ 图片链路（v1.25.0 方案）

日期：2026-12-07 · 参考实现：`.study/wb`（dsh-connect-workbuddy 5.31.2）· 宿主契约取自运行中 app.asar 提取件（`.study/host-api/`）

## 一、为什么 WorkBuddy 超长能自己压缩，而 Marvis（v1.24.43）不能

1. **WorkBuddy 的自救不依赖宿主自动压缩。** `src/context-rescue.ts` 在 provider 确认超窗
   （错误事件仍在手里）时，用宿主三个服务主动折叠历史：
   - `tokenMeter.measure(session)` → 逐节点 token；
   - `compaction.compactRegion(start, end, agent, signal)` → 与宿主同一套
     `compaction/start…end` 事务，选"能装下的一段"而不是"全部"；
   - `agents.get(sessionId)` → 拿到 Agent（session 句柄）。
   折叠参数：目标 = 窗口 × **0.6**；每段 ≤ 窗口 × **0.35**；最多 **8** 轮；每轮复测，
   摘要不缩就停；尾边界被拒（工具配对不平衡等）向内收缩最多 **24** 次；单段 180s 超时；
   `inflight` 集合防嵌套（摘要请求会重入同一 adapter）。错误事件原样转发——重试是宿主策略。
2. **sessionId 不是 pi-ai 专属。** 宿主 `dsh-agent-loop` 给每个请求盖
   `sessionId: this.session.id`（提取件 dsh-agent-loop/lib/index.js L1104），任何 duck-typed
   adapter 都能拿到。Marvis 已声明 `GenerateOptionsLike.sessionId`（用于提醒去重），只是没接自救。
3. **本机 desktop profile 由 billion-context 关闭宿主自动压缩**
   （`compaction-basic.auto:false` + command-compact 禁用），但 `compaction` / `tokenMeter` /
   `agents` 三个服务仍在（bili 的 compress 就骑在同一事务上）。宿主自己的
   `agent/request-error` 超窗恢复只在 `auto:true` 时注册——所以在这台机器上，
   **不接自救的 provider 超窗即死**，WorkBuddy 接了所以能活。这就是用户观察到的差异。
4. Marvis 现状：本地预检（estimateCloudTokens，中文 0.64 token/字）超窗直接报
   CONTEXT_WINDOW_EXCEEDED"请新开会话"；线上 3000100/3000101 同样直接报错。没有折叠路径。

## 二、方案（严格执行）

### A. 新模块 `src/context-rescue.ts`（结构移植 WorkBuddy，零宿主 import，Gate 0 不变）
- duck-typed `RescueTokenMeter/RescueCompaction/RescueAgents`，`createContextRescue(resolve)`
  每次调用时解析服务，缺任何一个 → 返回 false（惰性，绝不失败请求）。
- 常量与 WB 对齐：TARGET 0.6 / CHUNK 0.35 / MAX_ROUNDS 8 / MAX_SHRINK 24 / FOLD_TIMEOUT 180s。
- Marvis 特有：**折叠后同调用内重建请求**（见 B），所以 rescue 返回折叠结果即可；
  另加 `purpose==='compaction'` 防嵌套 + inflight 集合双保险。

### B. `cloud-adapter.ts` 接入（云端路径；本地 gateway 路径不动）
- 新 option `resolveContextRescue?: () => ContextRescue | undefined`；config 新字段
  `contextRescue`（默认 **true**，volatile，设置页可关）。
- 触发点 1（本地预检超窗）：先尝试 rescue（window='模型窗口'），折叠成功后用
  `session.deriveMessages()` 重建 messages（保留原 options.system/tools/maxTokens，surface 里的
  system 消息由既有 #buildMessages 折叠逻辑处理），重新走图片解析→预算→发送；
  循环上限 = rescue 轮数（8）。折叠失败/不可用 → 维持既有本地拒绝（零请求、文案不变）。
- 触发点 2（线上 3000100/3000101 → CONTEXT_WINDOW_EXCEEDED，且尚未产出任何块）：
  rescue 成功后重建并重发一次（同一 ctx，重过 pacer；不换号）。再失败 → 原样报错。
- `estimateCloudTokens`、`contextWarnRatio` 提醒、预算闸、风控闸全部保留；
  自救只在"确定超窗"时运行，绝不按估算裁剪历史（不违背"不静默裁剪"——折叠是宿主
  compaction 事务，durable、可审计、有摘要）。
- 错误文案：自救可用但失败时，contextOverflowDetail 追加一句"插件已尝试自动折叠历史但未成功"。

### C. 图片全面适配（云端）
1. **工具结果图片转发**（对齐 pi-ai `userContent(message.content,…)` L1436 的行为）：
   视觉模型 + 图片可解析时，role:'tool' 消息里的 image 块不再降级为
   "[image produced by a tool — not forwarded]"，改为 OpenAI 多模态 tool content
   （text + image_url parts）；非视觉模型/解析失败保留占位符 + 既有可见降级。
   `#resolveImages` 深入 tool 消息 content 解析 durable 引用（现在只扫顶层 image 块，
   tool 消息里的截图从未被解析——这就是"发送图片问题"的主根因之一）。
2. **`imageRequestPricing(provider, model)`**：视觉模型返回
   `{ priceImages: images => images.map(→ {visualTokens: 1100, text: ''}) }`
   （与 estimateCloudTokens 的 TOKENS_PER_IMAGE 同源常量）；offloaded → 0。
   非视觉模型返回 undefined（宿主固定启发式）。这让宿主 tokenMeter/压缩/spill 对
   Marvis 路由的图片计价与真实请求一致，而不是结构占位价。
3. **`imageRequestTarget`**：与 cloud-images 的投影一致
   （requestImageDimensions, maxPixels 4_194_304 / maxBytes 1_048_576），宿主 CUA 坐标映射
   与实际发送尺寸对齐；未知尺寸回退原样。
4. `CloudContentPart`/`CloudMessage.content` 类型放宽为 tool 消息可携带 parts；
   `estimateCloudTokens` 已按 parts 计数，无需改。

### D. 设置页（「上下文提醒」tab 扩展为「上下文」）
- 新增「超窗自动折叠」开关（contextRescue，默认开），小字说明：只在 provider 确认超窗时
  调用宿主 compaction 折叠最旧历史到窗口 60%，每段 ≤35%，最多 8 轮；需要宿主装有
  compaction/tokenMeter 服务（billion-context 或原生 compaction-basic 均可）；不静默裁剪。
- 保存走 `POST /marvis/context-rescue` → DSH settings 服务（与 context-warn 同型）；
  liveConfig 下一请求生效。

### E. 门禁与交付（AGENTS.md 第 7 条）
- approved-modules / MIGRATION-MAP（58→59）/ approved-exports / approved-tests 重签；
  新测试 `context-rescue.test.mjs`（折叠算法纯函数 + 假服务驱动）+ cloud-adapter 救援集成用例
  + 工具图片用例 + pricing/target 用例 + config/web-routes 用例；变异验证（故意改坏→红）。
- `pnpm build && pnpm check`（typecheck、全部 verify 门禁、全量 node --test）。
- npm pack → 安装进 desktop profile（现装 1.24.38）→ 对**安装后的包**跑探针复验
  （rescue 折叠假服务、图片 pricing、tool 图片转换、config 默认值）。

## 三、不做的事
- 不改本地 gateway adapter（冻结契约）；不做插件联动（rescue 只认宿主服务名，不认 bili）；
- 不按估算裁剪历史；不改 WorkBuddy 仓库任何文件（只读参考）。


---

## 执行记录（2026-12-07）

- 已实现：`src/context-rescue.ts`（新模块，approved-modules/MIGRATION-MAP 58→59 已重签）、
  cloud-adapter 两个触发点 + rescueLoop、`#foldHistory`/`#rederiveRequest`、
  工具截图转发（`#resolveImages` 深入 tool content + 多模态 tool parts）、
  `imageRequestPricing`/`imageRequestTarget`、config `contextRescue`（volatile，默认开）、
  `POST /marvis/context-rescue` + 设置页「上下文」tab 开关（zh/en copy + locale 同步）。
- 中文密度修正（超出 WB 原设计）：`rescue(sessionId, window, pressureTokens)` 把
  适配器估算/meter 测量的比值折进有效窗口，避免 meter 单位下目标第一轮即达标。
- 测试：context-rescue.test.mjs R01–R13、cloud-rescue-adapter.test.mjs C-RS01–16、
  U41b、A08/A09、T58b/T58c；全量 2054 pass / 0 fail / 1 skip（122 文件）。
  变异验证 3 处（折叠目标 0.6→6.0、图片转发→false、rescue 闸门→false）全部咬红后还原。
- 顺带修复的存量缺陷：
  1. 预算/账本测试 fixture 用 UTC 日期而门禁读本地日（v1.24.29 起），本地 08:00 前必红
     （C-ADP44/45、L09）——改为 todayKey()/UTC 各归其位。
  2. `web-routes.ts` 512 行早已超 500 结构门禁（v1.24.36 引入），路由表迁至
     `web-routes-actions.ts`（路径→id→handler 同模块），回到 437 行。
  3. env 门禁把 `env.body/.o/.action`（ActionEnv 参数）误判为环境读取——两个 action
     handler 改为解构参数，语义不变。
- 门禁：typecheck / verify:fresh / map / coverage / surface / struct / tests / env / release
  逐项通过（verify:gates 对抗自检为长任务，单独跑）。

- 安装复验（2026-12-07）：`npm pack` → `dsh-connect-marvis-1.25.0.tgz`（shasum 3ea5b0fb…）→
  desktop profile `pnpm install`（1.24.38 → 1.25.0，package.json 备份 .bak-v1250）。
  对**安装后的包**跑探针 `.study/probe-installed-marvis.mjs`：
  INSTALLED_PACKAGE_PROBE_OK folds=4 requests=1 —— 超窗预检 → 假宿主折叠 4 段 →
  deriveMessages 重建 → 仅 1 次上线请求且携带折叠后消息；pricing/target/工具图片/配置默认值全部通过。
  运行中的 DSH 实例需重启（或重载插件）后生效。
