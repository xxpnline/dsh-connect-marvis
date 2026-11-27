# 能力对照清单 v0.7（含「Marvis 不开也能用」）

本文件回答三个问题：**插件现在能做什么**、**每一项的证据在哪**、**哪些明确做不到**。
所有"能"都指向可复跑的命令与原始输出；没有证据的项一律列在 §4「未验证」。

采集时间：2026-11-24 13:58 (+0800)
基线提交：`d04e916`（`v2-develop`），版本 `0.7.1`
运行环境：DSH `0.2.2-rc.5` / node `24.21.0` / Windows `10.0.26300` / Marvis 客户端 `1.60.3200.327`

---

## 1. 双 provider 总览

| provider | 前置条件 | 走什么链路 | 用途 |
|---|---|---|---|
| `marvis`（v0.1–v0.6 原有） | 本地 Marvis 客户端**必须运行** | 本机 gateway `ws://127.0.0.1:10123` → `agent.run` | 完整 Agent 能力（工具、MCP、知识库、四个管家） |
| `marvis-cloud`（v0.7 新增） | 客户端**可以完全不运行**，但本机必须**曾登录过** | `node:sqlite` 读 Cookies → `beacon_napi.node` 出票 → HTTPS 直连 `yybadaccess.3g.qq.com/v1/chat/completions` | 纯对话推理（文本、推理链、视觉、tool_calls） |

两个 provider 独立注册、独立 namespace（`marvis` / `marvis-cloud`），互不 fallback——
`marvis` 失败不会自动切到 `marvis-cloud`，因为两者能力集不同（见 §3）。
可用 `MARVIS_CLOUD_ENABLED=0` 或 config `cloudEnabled: false` 关闭云端 provider。

---

## 2. 能力清单（逐项证据）

### 2.1 云端 provider（v0.7 新增，硬目标）

| # | 能力 | 状态 | 证据 |
|---|---|---|---|
| C1 | **Marvis 客户端全关时对话** | ✅ 已验证（打包产物；headless 在 `8b91c82`，served app 在 `42bdfd7`） | `cloud-final-v17-live.txt`：`PRECONDITION_OK marvis=0 host=0 listen10123=0`、隔离 profile 装 tarball、两轮输出 `云通` / `42`、exit 0、卸载后 desktop `package.json` 哈希不变；served app 的两轮真对话在 `v19-web-chat/`。最早那条 recon spike 证据保留在 `recon-cloud-plugin/P1D-P2-LIVE.md`，但不再是这条主张的唯一依据 |
| C2 | 凭据离线读取（不需 CDP / UAC） | ✅ 已验证（产品模块） | `v17-product-probe.txt`：直接调 `lib/cloud-credentials.js`，`CREDENTIALS_OK fields=10`（`accessToken,cookieDb,expiresAt,guid,loginType,nickname,openid,qimei36,refreshToken,source`），Marvis 零进程。**cookie 库 12 行明文 → 产品读取面 10 个字段**（其中 3 个是元数据），两个数字不是矛盾，是两个口径 |
| C3 | uskey 票据现算 | ✅ 已验证（产品模块） | `v17-product-probe.txt`：`USKEY_LEN=504`、`USKEY_IN_BAND=yes`、`TICKET_IDS_OK=yes`、`ADDON_VERSION=1.60.3200.327`，由 `lib/cloud-beacon.js` 在 Marvis 零进程下算出；`beacon_napi.node` 是纯 N-API（41 个 `napi_*`、0 个 `v8::`）。DSH 运行时下同样实测 524 字节 |
| C4 | 推理链与正文分离 | ✅ 已验证 | `delta.reasoning_content` → `reasoning-delta`、`delta.content` → `text-delta`；recon spike 时实测 `reasoning_len=1405`（该 spike 的原始输出未留存，无法重测；本轮真机证据只证明正文与推理链被分成两类增量，见 `v19-web-chat/`） |
| C5 | tool_calls 标准形状 | ✅ 已验证 | `tools` + `tool_choice` 强制 → `finish_reason="tool_calls"`、标准 OpenAI `tool_calls[]`；`tests/cloud-adapter.test.mjs` C-ADP15/16 |
| C6 | 视觉输入 | ✅ 已验证（上游）/ ⚠️ 未验证（插件端到端） | 上游：base64 PNG data URL → 200 正确描述颜色。插件端到端见 §4 |
| C7 | token 用量归一 | ✅ 已验证 | `prompt_tokens - cached_tokens = inputTokens`；`tests/cloud-client.test.mjs` C-CLI 组（274−256=18） |
| C8 | token 自动续期 | ✅ 已验证 | `marvis_client_login/marvis_refresh_token` → `code=0`、`expires_in=7200`、token 不轮换 |
| C9 | 模型目录（7 个可用槽位） | ✅ 已验证 | 逐 id 实测；`tests/cloud-models.test.mjs` 22 条断言 |
| C10 | 7 个槽位的实际路由 | ✅ 已验证 | `main-auto`→`default`、`deepseek-v4-pro-external`→`deepseek-v4-1-flash-261017`、`hy3`→`hy3`、`hy3-preview-agent`→`deepseek-v4-flash-ga-260731`、`HY-Vision-2.0-instruct`→同名、`hunyuan-turbos-vision`→`HY-Vision-2.0-instruct`、`venus-vision-llm`→`default` |
| C11 | system prompt 折叠（绕过内容过滤） | ✅ 已验证 | `src/cloud-adapter.ts` `toCloudMessages`/`#foldSystemPrefix`；`tests/cloud-adapter.test.mjs` C-ADP13/13b/13c/13d |
| C12 | 输出上限自适应降级 | ✅ 已验证 | `src/cloud-client.ts` 3000100 → 减半重试，`CLOUD_MIN_OUTPUT_TOKENS=2048` |
| C13 | 日预算门（与 gateway 同语义） | ✅ 已验证（v0.7.1） | `src/cloud-adapter.ts` 在 `ensureFreshCredentials()` 之前调 `checkBudgetFile`，fail-closed；`tests/cloud-adapter.test.mjs` C-ADP44 断言预算耗尽时 `calls.length===0` |
| C14 | 用量账本（`stats`/`daily` 不漏记） | ✅ 已验证（v0.7.1） | 成功轮次先 `recordTurnUsage` 再发 `usage` chunk；C-ADP45 断言 `input=18`（274−256）、`cached=256`、`output=42`、`budget.usedTokens=316` |

> **v0.7.0 的缺陷与 v0.7.1 的修复**：v0.7.0 的云端 provider **既不做日预算检查、也不写用量账本**——`stats`/`daily` 会漏记每一次云端对话，且只要改用云 provider 就能绕过日预算。本节 2.2 曾把「预算门在连接前拦截」列为优于 workbuddy 的能力，而当时云端路径并没有它。v0.7.1 修的是实现（C13/C14），不是文档措辞。

### 2.2 gateway provider（v0.1–v0.6，未改动）

| # | 能力 | 状态 | 证据 |
|---|---|---|---|
| G1 | 本机 gateway 对话（`agent.run`） | ✅ 已验证 | `tests/adapter.test.mjs:96` U46 断言帧序与正文拼接；真机见 §6 |
| G2 | 会话复用（同 conversation_id） | ✅ 已验证 | `tests/adapter.test.mjs` U50 |
| G3 | 限流/冷却/预算门 | ✅ 已验证（单测 + 真机损坏态） | 预算门在连上游之前：`src/adapter.ts` 与 `src/cloud-adapter.ts` 都在每轮之前调 `checkBudgetFile`；形状规则由 B117/B117b/B117c/B117d/B118/B118b 钉住；真机见 `r12-corrupt-gate/`（根为 `[]`、`days` 为数组时 exit 1 且文件字节不变，修好后 exit 0）。限流与冷却只有注入测试。`scripts/integration.mjs` 的 I05（`socketsOpened=0`）是 v0.2 时点的产物，本 head 未重跑 |
| G4 | 多账号池与失败换号 | ✅ 单测（**真机换号未验证**） | `tests/accounts.test.mjs` A01–A08 与 `tests/v2-core-accounts.test.mjs` 钉住池结构、401/402/429 映射与换号顺序；**没有一次真实换号**：本机只有一个账号，也没有能返回 401/429 的上游。按 B 类记，不当 A 类使用 |
| G5 | 模型目录自动读取 + 即刻落盘 | ✅ 已验证 | `refreshModelCatalog()` 在 `src/models.ts:229`，产品入口是 `dsh-connect-marvis models refresh`（`src/bin.ts` 的 `models` 分支；发现即落盘，后续所有进程的 `listModels` 立刻生效）。七条测试钉住入口、失败面与成功路径：`tests/v2-core-bin.test.mjs` B232（无 accessKey → `no_access_key` 且 exit 1）、B233（后端不可达 → `unreachable` 且 exit 1）、B234（未知子命令 → exit 2）；`tests/v2-core-models.test.mjs` Y114（注入 `cookieReader`+`fetchImpl` 走真实 `refreshModelCatalog`，断言 `count`、签名头，并在同一进程内用 `listModels({}, 'en', {home})` 看到新模型）、Y115（作用域决定读哪个 state 目录）、Y116（失败刷新不破坏已有目录）。成功路径用的是**注入的 fetch**，不是真实网络；真实刷新仍需 `MARVIS_ACCESS_KEY` 与可用的 CDP/cookie |
| G6 | 额度/用量/每日快照 | ✅ 已验证 | `stats`/`daily` 子命令；快照文案为「每日额度快照（非签到）」。端到端测试：`tests/v2-core-bin.test.mjs` B235（`stats --json` 走完整收集路径、`source` 合法、不可达网关进 `problems` 而不是崩）、B236（同日第二次 `daily` 返回 `created:false` 且路径不变、`checkin.supported=false`） |
| G7 | Web 控制台 18 条 exact 路由 + `/marvis` prefix | ✅ 已验证 | `tests/v2-routes-*.test.mjs`（order/security/validation）与 `tests/web-routes.test.mjs` |
| G8 | 客户端 UI：胶囊 + 五面板设置页 | ✅ 单测 + served-app 装载（**无渲染级断言**） | `tests/client.test.mjs` 28 条；`settings.section` order=34、`conversation.input.model.label` priority=-1。served app 里插件被装载、`client.js` 被引用、`/marvis/*` 路由可达，见 `v19-web-chat/` 与 `v18-web/`；**没有在浏览器里断言胶囊或设置页可见**。**范围：仅 gateway provider**（见 N8） |
| G9 | CLI（doctor/wallet/models/accounts/stats/daily/…） | ✅ 已验证 | `tests/v2-core-bin.test.mjs` 与 `tests/bin.test.mjs`；退出码 0–6 |

---

## 3. 明确做不到（有理由，不是偷懒）

| # | 做不到 | 原因 |
|---|---|---|
| N1 | **从未装过 Marvis 的机器**上使用云端 provider | 凭据来自客户端落盘的 Cookies，`beacon_napi.node` 也来自安装目录。开源方案 `uskey_pure.py:50` 的 `PUBLIC_STUB=True` 同样做不到——出票算法未公开 |
| N2 | 云端 provider 提供**工具执行**（本机操作） | 云端只做推理，工具执行在本机 gateway。`marvis-cloud` 能**产生** `tool_calls`（标准形状），但工具本身由 DSH 侧执行，不是 Marvis 的四个管家 |
| N3 | 云端 provider 访问**知识库 / MCP / 浏览器管家** | 这些都在本机 `MarvisHost` 里，客户端关闭即不存在。`openclaw` 云端中继是反向桥接本机（`recon-cloud-endpoint.md` 已证 NO-GO） |
| N4 | 签到 / 积分 | Marvis 无签到接口（v0.2 实测 31 个 gateway action 无 signin/checkin，REST 端点 400/403/999/-107） |
| N5 | 积分 → 人民币换算 | 无公开汇率 |
| N6 | `marvis` 与 `marvis-cloud` 自动互相 fallback | 能力集不同（N2/N3），静默切换会让用户以为有工具能力却实际没有 |
| N7 | 卸载 Marvis 后云端 provider 继续工作 | 依赖 `beacon_napi.node`；出票能力随卸载消失 |
| N8 | 客户端 UI（输入框胶囊 + 设置页五面板）跟随 `marvis-cloud` | 胶囊与面板的数据全部来自 gateway 路由：`src/client/selection.ts:100` 的 `shouldShowPill()` 只在 `activeProviderId === "marvis"` 时为真，`src/web-routes-console.ts:86` 的 `modelsPayload()` 硬编码 `provider: { id: "marvis" }` 并列出 gateway 模型目录，余额/额度面板读的是 gateway 缓存的 wallet。选中云端 provider 时胶囊不显示、设置页仍列 gateway 模型。**这不是待修的缺陷**：把胶囊改成对云端也返回真只会渲染一张空面板，所以 v0.7 的边界是「UI 为 gateway-only」 |

---

## 4. 未验证（如实列出，不算"能"）

| # | 项 | 说明 |
|---|---|---|
| U1 | 插件端到端的**图片输入** | 上游视觉已实测可用，但插件 `toCloudContent` 只接受内联 base64；DSH 的 durable attachment 无法解引用，故图片路径未做端到端验证 |
| U2 | 长对话下的 `toolHistory` 重放 | 单轮 `tools` 已验证；多轮 `assistant(tool_calls)` + `role:"tool"` 的重放在真实会话里未跑过完整循环 |
| U3 | 长时间（>2h）无人值守的 token 续期 | 续期接口已验证；但 accessToken 绝对寿命未测到边界，长期不刷新需重开客户端登录 |
| U4 | 云端接口的版本稳定性 | 非公开契约，实测 `1.60.3200.327`；客户端升级可能变更 |
| U5 | `hy3` 等非默认槽位的完整链路 | 仅验证了 `content` 返回 200，未验证流式 chunk 序列与 usage |

---

## 5. 与 `dsh-connect-workbuddy` 的差异（v0.7 更新）

| 维度 | workbuddy | 本插件 v0.7 |
|---|---|---|
| 多 provider | 双 provider（cn / global） | 双 provider（gateway / cloud），**能力集不同而非区域不同** |
| 客户端关闭可用 | 声明不需要装 App（README「不必先装 App」「不要求 App 在场」）；5.6.0 起凭据加密后需 App 解密 | ✅ `marvis-cloud` 可脱离客户端（前提：曾登录过） |
| 模型目录 | 随刷新自动读取 | gateway 走目录读取；cloud 为**静态 7 槽位**（上游 `/v1/models` 不存在） |
| 额度展示 | 积分 | token 额度 + 每日预算 + 预估可用天数 |
| 限流/冷却 | 有 | 有（+ 预算门在连接前拦截；v0.7.1 起 **两个 provider 都受同一预算门约束**） |
| 签到 | 有 | ❌ 无接口 |
| 客户端 UI | 设置页 + 胶囊 | 设置页 + 胶囊（同层，DSH 原生 slot；仅 gateway provider，见 N8） |
| 失败注入仿真 | 安装包只发 `lib/`，无法判定 | 6 场景独立进程仿真 + net-guard |
| 可复现证据链 | 有（7 个 `*.spec.ts` + `verify:entries`） | 每波证据文件 + 负向对照 + 28 组攻击矩阵 |

**诚实结论**：核心链路的可靠性（限流/预算/证据）与"客户端关闭仍可用"强于 workbuddy；
功能广度仍窄（无签到、无积分换算、云端 provider 无工具执行、模型目录为静态）。
