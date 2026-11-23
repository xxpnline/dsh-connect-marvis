# v0.3 验收结论（客户端 UI）

范围：`SPEC-UI-v0.3.md` 的 U1–U8（MUST）与 S1–S4（SHOULD）。本结论只陈述本插件事实；
真实/仿真证据分开标注，路径均相对仓库内 `plugins/dsh-connect-marvis/` 与
`../.dsh-tmp/marvis-plan/artifacts/ui-v0.3/`。

## 1. MUST 对照

| # | 要求 | 结论 | 证据 |
| --- | --- | --- | --- |
| U1 | 设置页入口「Marvis」，原生 settings 面板内 | 已实现 | `settings.section` + `settings.section.icon` 注册；真实浏览器点开导航可见（`ui-browser.mjs` settings-opened / settings-six-cards） |
| U2 | 六类数据（额度+占比、今日+预算、预估天数、账号池、限流、模型） | 已实现 | 设置页实测文案含六类；`marvis-settings` innerText 见 `ui-browser.json` 与 `settings-state.png` |
| U3 | 输入框胶囊：余额、点击面板、5 分钟刷新、失败保留、非 marvis 隐藏 | 已实现 | `PILL_TEXT=MB · 9M`；portal 面板、Esc 关闭；C10 单测覆盖 300000ms/失败保留/stop；C08 覆盖非 marvis 隐藏 |
| U4 | 模型标签替换槽：marvis 品牌行；非 marvis 宿主等效（绝不 null） | 已实现 | `priority: -1` shadow 宿主单槽；`LABEL_TEXT=Marvis · 省心组合`、title「Marvis 未提供推理强度（该服务没有 effort 档位）」；非 marvis 行走 host-fallback，off/paint 全等 |
| U5 | 每日额度快照 + 纯 SVG 趋势，禁称签到 | 已实现 | `snapshots` 路由 + `recordSnapshot`（同日幂等）；`/marvis/snapshots` 实测 `source=snapshots`；文案统一「每日额度快照（非签到）」；空数据显示「暂无快照数据」，不画假线 |
| U6 | 至少 3 条 exact 路由，405/403/500/无明文 | 已实现 | `ui-verify.mjs` 8/8、`ui-route-server.mjs` 8/8；POST 405+Allow、跨源 403、无 token 401、错误 `safeMessage` 去 token/UUID |
| U7 | 装 marvis-test dump +1；真实 web profile 可见；否则 unverified | 已实现 | `DUMP_DELTA_OK 0->1`（按 `^# == dsh-connect-marvis$` 计）；boot entry `plugins/??dsh-connect-marvis/client.js&rev=…`；combo 200 含包标识；`ui-browser.mjs` 7/7 |
| U8 | 单文件 ≤500 行（经批准上限 750）；文案走 locale；零运行时依赖 | 偏离但已批准 | `lib/client.js` 739/750（`require('./sibling.js')` 实验证明相对路径拆分不可行，见 docs/UI.md §6.2）；`locale/zh|en.json` 各 36 键；仍零依赖 |

## 2. SHOULD 对照

| # | 要求 | 结论 |
| --- | --- | --- |
| S1 | 状态条（连接状态） | 已实现（设置页面板顶部） |
| S2 | 手动刷新按钮 | 已实现（设置页「刷新」） |
| S3 | 余额 <5% 警示色 | 部分：`lowQuota` 文案存在，颜色未做独立验证（标 unverified） |
| S4 | CDP 9222 未开时提示 | 未实现：只在路由 `connection.state`/错误码里体现，不做浏览器弹窗 |

## 3. 七维自评（100 分制，权重沿用 v0.1）

| 维度 | 权重 | 自评 | 依据 |
| --- | --- | --- | --- |
| 功能覆盖 | 25 | 23 | U1–U8 全实现；S3/S4 未做/未验证，U8 行数经批准偏离 |
| 真实可用 | 20 | 19 | 真实 17801 + headless Chrome：胶囊/标签/设置页/异常 0/截图；真实 HTTP 8/8；仿真不冒充界面 |
| 健壮性 | 15 | 13 | off/paint、无 token、405/403、错误脱敏；槽位 `name` 写错只 console 的坑由 `priority` 修正覆盖 |
| 安全 | 10 | 10 | 响应无 token/openid；`lastError` 用 canonical 文案；路由只读、loopback 限制 |
| 性能 | 10 | 9 | 首屏轮询一次，5 分钟刷新；路由并行 5s 超时；未做长跑内存统计 |
| 可维护性 | 10 | 8 | 四槽 + 六卡单文件 739 行（技术债已记录）；i18n 双侧 36 键；文档完整 |
| 可复现 | 10 | 9 | 三个脚本一条命令可复跑；依赖本机 Marvis/Chrome 的项已标注环境要求 |
| **合计** | **100** | **91** | |

## 4. 已知限制（诚实边界）

1. **推理强度**：Marvis gateway 的 `agent.run` payload 无 effort 字段，action 表也无该
   能力，因此不伪造 `high`；标签显示真实模型名并在 title 说明“未提供推理强度”。
2. **上下文窗口**：`contextWindow=49152` 是 47.7k 观测之上的 48 KiB guard，不是实测
   窗口上限；显式 under-claim，宁可早压缩也不冒被网关静默截断的风险。
3. **单文件 739 行**：运行时 `require('./sibling.js')` 被 loader 拒绝（module table 未命
   中），构建期拆包未评估，列入技术债。
4. **UI 证据环境依赖**：`ui-verify`/`ui-browser` 需要本机 `marvis-ui` web 实例（17801）
   与 headless Chrome；没有则只能跑 `ui-route-server.mjs`（中间证据）。
5. **Pill 在未知 provider props 时仍渲染**：装饰槽拿不到 provider 时按“可能是 marvis”
   处理，避免误隐藏；这是有意的保守选择。
6. **S3/S4**：低额度颜色与 CDP 未开提示未做浏览器级验证，标 unverified。

## 5. 真实运行证据索引

- `artifacts/ui-v0.3/u1-r2/`：路由 200/405/403、`fresh=1` live、无 token 500 语义。
- `artifacts/ui-v0.3/u2/`：dump `0->1`、boot entry、combo 200。
- `artifacts/ui-v0.3/u3/`：off/paint 全等、胶囊 bbox、标签 title。
- `artifacts/ui-v0.3/u4/`：`ui-route-server.json`、`ui-verify.json`、`ui-browser.json`、
  `pill-state.png`、`settings-state.png`、三处 boundingBox。

## 6. 第三方独立结论（C，2026-11-23）

**结论：U4_PASS；v0.3 可交付。C 独立评分 90/100（B 自评 91，C 保守低 1 分）。**

C 独立启动 `marvis-ui`（17801）并重跑，不信 B 日志：`UI_VERIFY_PASS 8/8`、
`UI_BROWSER_PASS 7/7`；`entry.rev=ecefcfa5d1cf`；胶囊 `MB · 9M`；标签
`Marvis · 省心组合` + title；设置面板 bbox `{x:518,y:78,w:564,h:507}`；六卡全 true；
`Runtime.exceptionThrown=[]`；off/paint 全等；截图与三 bbox 见
`../.dsh-tmp/marvis-plan/artifacts/review-u4/`。

C 的四条独立判断：

1. `priority: -1` 是 DSH 正式机制：`packages/client/ui-slots/src/index.ts:487-495` 明确
   “lowest renders”，`:795-802` 明确同 priority 才抛错；`:722-723` 说明不同 priority 才 shadow。
   U3 的标签证据在未显式 priority 时曾存在“宿主渲染”歧义；U4 加 priority 后是决定性证据。
2. ~~`element.click()` 不展开设置导航是宿主 pointer 输入模型~~ —— **此条已被 lead 的对照实验推翻（2026-11-23 17:04），保留原记录以示更正**。
   C 当时引用 `InputBar.tsx:527`（mousedown 抑制焦点）与 `:668-675`（workspace trigger 的
   `onPointerDown` 阻止冒泡）作为"宿主只认 pointer"的依据，但那几行讲的是**焦点保持**与
   **workspace 触发器**，不是账号菜单。实测：把 `ui-browser.mjs` 的三个导航步骤
   （账号菜单、菜单项、设置面板里的 `Marvis`）**全部**换成 `element.click()`，仍得
   `UI_BROWSER_PASS 7/7`。当时的失败真因是 **token 被 `grep -o "token=[a-zA-Z0-9]*"`
   在 `_` 处截断**（传了 7 个字符，真实 43 个），页面 401 什么都没渲染。
   `ui-browser.mjs` 保留真实鼠标事件无妨（更接近用户操作），但它**不是**必要条件。
   详见 `docs/UI.md` §7.3。
3. 不伪造推理强度：Marvis 无 effort 字段；标签只显示真实模型名，title 明确说明“未提供
   推理强度”。这是能力缺口，不是 bug。
4. 每日快照不是签到：Marvis 无签到接口；不得把“每日额度快照”写成签到。

**诚实边界**：v0.3 相对 workbuddy，不能整体宣称持平/超越。可确认的持平项仅是设置页、
模型标签、输入框胶囊等可见位置；不如项包括推理强度（Marvis 无 effort）、插件图标侧栏
（本机 DSH 为竖排导航）、签到（Marvis 无接口）、多账号池/双 provider/模型目录等未实现或
未验证项；本插件可确认的不同点是真实本地数据、不伪造 effort、只读脱敏路由、零运行时依赖、
不写 desktop。以上只陈述本插件事实，不推断 workbuddy 没有同类能力。

**非阻塞**：C07 测试名仍含 effort 但断言已不含；`client.js` 739/750 是批准后的技术债上限，
构建期拆包不在 v0.3 范围。（原文另提"`docs/UI.md:88` 的 29/36 键统计与 `:3` 的 U2-only
说明可后续统一"—— 两项已在 U4 修完，`grep` 确认无残留。）

## 7. Lead 终审补记（2026-11-23 17:05）

C 在给出上面结论后进程异常退出（无 closing message）。我据其已落盘的报告接手收尾，
并做了两项独立复核：

1. **`priority: -1` 确认为 DSH 正式契约**：我直接读
   `packages/client/ui-slots/src/index.ts:795-800`，原文
   "Cell occupancy clashes only at the exact priority: a different priority shadows"，
   报错文案含 "lowest renders"；`single` 分支 `:801-804` 只在同 priority 时抛错。C 的判断成立。
2. **C 的第 2 条判断被推翻**：见 §6 第 2 条的更正。我用对照实验证明 `element.click()`
   同样能通过 7/7，原失败是 token 截断导致的 401。

最终数字（我本机复跑）：`node --test lib/*.test.mjs` → **134/134/0**；
`lib/client.js` **739/750**；三个脚本 110/94/157 行；泄漏扫描 `TOKEN_VALUE_HITS=0`、
`LEAK_SCAN_CLEAN=1`；`desktop-baseline.mjs verify` → `DESKTOP_OK`（全程未动 desktop）。

