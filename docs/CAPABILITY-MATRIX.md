# 能力矩阵（SPEC → 实现 → 证据）

列含义：**状态** = 已实现并通过真实运行 / 部分 / 未验证 / 主动不做。

> **数字来自 2026-11-23 本机实跑**（逐项见 [TEST-REPORT.md](TEST-REPORT.md)）：
> v0.4 收尾 **单测 181/181/0**（21 文件，18:47）、**集成 8/8**、**身份 14/14**、
> **浏览器 13/13**、**五 tab `UI_TABS_PASS 5`**、**`UI_VERIFY_PASS 8/8`**。
> 19:07 复测已含并行开工的 v0.5：单测 **202/202/0**（22 文件）、`/marvis/*` **16 条**
> （8 GET + 8 POST；v0.4 为 **11 条** = 7 GET + 4 POST）。未复跑项在行内标「历史」。

## MUST（12 条）

| # | 要求 | 状态 | 实现 | 证据 |
| --- | --- | --- | --- | --- |
| 1 | 可安装 bundle（package.json + cordis.patch.yml + lib/index.js） | 已实现 | `dsh.bundle.patch`；`plugin add` → dump ≥2；装后骨架期 `MARVIS_NOT_IMPLEMENTED` | `artifacts/m1/m1.log`、E01（**历史**；本轮铁律禁 add/remove，E2E 未复跑） |
| 2 | Provider 注册（adapter / configurable / discovery，卸载全释放） | 已实现 | `registerAdapter` + `registerConfigurableProviders({settingsPath:[]})` + `registerModelDiscovery`；三个 handle 由 `ctx.effect(() => disposeAll)` 释放（无 effect 时退回 `ctx.on("dispose")`） | U57–U59（三个 disposer 均被调用）、E02（历史） |
| 3 | 流式适配器（文本增量 / reasoning 可选 / 收尾 / usage） | 已实现 | `TEXT_MESSAGE_CONTENT.delta` → text-delta；`REASONING_CONTENT` 仅 `showReasoning`；`RUN_FINISHED`+`CUSTOM` 收尾；`TEXT_MESSAGE_END.rawEvent.token_usage` | I03 本轮 **13 帧**（另一轮 14 帧，随 reasoning 长度变）、U07/U40 |
| 4 | 错误映射（401/1005/agent_ready/超时/额度/ok:false） | 已实现 | `errors.js` 14 个错误码；鉴权看 401/建连失败/ack 超时，关闭码 1005 归 `MARVIS_AUTH`，其余关闭码归 `MARVIS_TRANSPORT` | I04（401，2 ms）、I05（`socketsOpened=0`）、U48/U54、U66–U69 |
| 5 | 凭据优先级 config>env>cache>CDP，token 仅内存/用户缓存且脱敏 | 已实现 | `tokens.js` 四级 + 0600 缓存 + 8 位掩码 | U24/U25、CLI `identity` 输出 `oAN1****(28)`/`87b843f3****(36)` |
| 6 | 模型目录 `default` 必选 + 可读 REST 时并入 `custom:<id>`，静态 fallback 不报错 | 部分（静态部分已实现） | `models.js`：`default` 恒在，`customModels` 静态注入；REST 侧 `marvis_list_custom_llm_provider` **未验证** | U46、`/marvis/models`（浏览器 models tab 实跑：`default`、49,152/8,192） |
| 7 | 额度（wallet）在卡片/CLI/工具三处至少两处，节流 | 已实现（CLI + 请求前护栏 + 用量） | `wallet.js` 磁盘 60 s 节流；`doctor/wallet/stats/daily` + `quotaGuard`；`stats` 读真实 `token.usage_logs`、`daily` 幂等快照 | I02 本轮 `avail=8990902/used=1009098/total=10000000`；stats/daily 为 **历史**（`artifacts/v02/p3/`） |
| 8 | Config schema（schemastery 语义）默认合法、无 token 不崩 | 已实现（Standard Schema 等价实现） | `config.js` `Config['~standard']` + `normalizeConfig` 永不抛 | U22、U41–U45 |
| 9 | CLI + 退出码 | 已实现（v0.2 起持续加命令） | `bin.js` 用法实跑：`doctor\|wallet\|models\|login\|identity\|accounts\|stats\|daily\|version`（9 命令 + `help`）；`whoami` 为 `identity` 别名；`accounts` 子命令 `list\|add\|use\|remove\|test\|refresh`；退出码 0–6 | I08、本轮 `identity --json` exit 0、`whoami` 输出「NORMAN / wechat」 |
| 10 | i18n zh-CN/en 跟随 locale | 已实现 | `i18n.js`：`--lang` > config > settings `locale.preference` > `Intl`（不用 `DSH_LOCALE`） | M3 i18n 段、`artifacts/gate0/i18n-fixture/run.log`（历史） |
| 11 | 安全：不改 Marvis 目录、不写注册表、日志无正文、token 掩码 | 已实现（v0.4 身份识别改了读取方式，见右） | 无文件写 Marvis 目录、无注册表写；v0.4 起身份识别经本机 CDP **只读** `document.cookie`（`lib/identity.js:116`），不落 cookie 原文；本地只存 hash + 展示元数据（`rememberIdentity`） | I02（掩码不回吐 secret）、I09（只落 hash+元数据）、I14（不可写路径不抛）；`leak-check.log` 为历史 |
| 12 | 测试：单测 + 集成 + E2E（真实问答、证据落盘） | 已实现（E2E 本轮未复跑） | v0.4 **181 单测 / 21 文件**（70+33+31+47）、**集成 8/8**、**身份 14/14**、**浏览器 13/13**；19:07 复测 **202/22**；E2E **6/6**、仿真 **6/6** 为历史 | 本轮 stdout；`artifacts/ui-v04-browser/ui-browser.json`、`artifacts/ui-v04-visual/visual-result.json`；`artifacts/m6-fix/unit.tap`、`artifacts/m4/`（历史） |

## SHOULD

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 会话复用（同 sessionId） | 已实现 | I06；`purpose` 隔离 I07（本轮两 conv 不同） |
| 展平带角色标记 + 工具降级 + 超长截断 | 已实现 | `flatten.js`，48000 字节上限，`[历史已截断]` |
| 重连退避（RUN_ERROR 不重试） | 部分 | `maxRetries` 仅作用于传输层；RUN_ERROR 立即失败 |
| 额度护栏 | 已实现 | 开 socket 前 `QUOTA`（`socketsOpened=0`，I05） |
| 只读状态路由 | 已实现 | v0.4 共 11 条路由（7 GET + 4 POST）；`ui-verify` 8/8 覆盖 summary/snapshots/usage-days 三只读路由 + boot/404/200/405/403/401/脱敏；19:07 已 16 条（v0.5 +5） |
| 图片 attachments | 已实现但未做端到端图片问答 | `imageInput` 开时发送 `{type:image,mime_type,data}`；真实图片链路 **未验证** |
| 性能记录 | 已实现 | 本轮 I03 1578 ms / 13 帧（另一轮 2300 ms / 14 帧）；不再写死「~1.05 s」 |
| 上下文窗口 / 最大输出 | 保守假设（未实测） | `contextWindow:49152`、`defaultMaxTokens:8192`；Marvis 不公布，前者是「略高于已观测成功 prompt（≈47.7k tokens）的保守下界」，**不是测量值**；后者只是 advisory。见 `artifacts/ui-v0.3/u3/recon/MARVIS-EFFORT.md` |

## v0.4 新增能力（3 条，逐条证据）

| 能力 | 实现 | 证据（测试名 / 脚本 / 路由） |
| --- | --- | --- |
| **五 tab 控制台** | `lib/client.js:1471-1477` 的 `TABS`：overview / accounts / models / capabilities / diagnostics；`web-routes-console.js` 聚合 GET 数据；设置页由真实入口打开（侧边栏→账号菜单→设置→Marvis） | `scripts/ui-browser.mjs` 的 `settings-opened`、`five-tabs`、`all-tabs-render` 三条 OK（13/13）；`scripts/ui-tabs-check.mjs` 19:11 输出 `UI_TABS_PASS 5` + `CHECK screenshots 5/5`；`web-routes.test.mjs` 31/31（v0.4）；GET `/marvis/models`、`/marvis/capabilities`、`/marvis/diagnostics` |
| **身份自动识别** | `lib/identity.js:104-121`：`readIdentity()` 经 CDP 读 `document.cookie`，`parseCookie`/`summarizeIdentity` 做掩码摘要；`rememberIdentity` 只落 hash；`resolveToken` 处理换号/CDP 掉线/config 优先 | `lib/identity.test.mjs` **I01–I14 14/14**（`# tests 14 / # pass 14 / # fail 0`）；`node lib/bin.js identity --json` exit 0（`identity.nickname=NORMAN`、`loginType=wechat`、`openidMasked=oAN1****(28)`、`tokenExpiresInSec=1408` @19:19 / 3258 @18:47，TTL 递减）；`/marvis/summary` 身份块；`whoami` 实跑同源 |
| **像素级取证** | `scripts/ui-browser.mjs`（207 行）在真实 Chrome 里截 8 张 PNG、量胶囊/标签/面板 bbox；独立对照脚本做同 `rect` 像素统计 | 19:10 `UI_BROWSER_PASS 13/13`，胶囊 pill `{914,471,99,26}`、label `{1033,475,100,17}`；`artifacts/ui-v04-visual/visual-result.json` **6/6**：`controlDeltaPct=97.16`、深色 `rgb(44,44,46)`/`nearWhite=0.45%` vs 对照 `rgb(255,255,255)`/`nearWhite=97.61%`、三图 sha256 互异；`artifacts/ui-v04-browser/` 全量落盘 |

## 实测规模（2026-11-23 19:20 复核，行数为 `wc -l` 实测；19:10 时仅 `web-routes-views.js` 为 138，其余同）

| 文件 | 行数 | 说明 |
| --- | --- | --- |
| `lib/client.js` | **1924** | 五 tab 面板 + 胶囊；v0.3 批准上限 750，**已远超**，v0.5 仍在加账号池 UI |
| `lib/identity.js` | 147 | v0.4 身份识别 |
| `lib/web-routes.js` | 578 | 16 条路由（19:07，含 v0.5） |
| `lib/web-routes-actions.js` | 342 | 8 个 POST 动作 |
| `lib/web-routes-console.js` | 368 | 控制台数据聚合 |
| `lib/web-routes-views.js` | 155 | 路由视图（19:20 复核；19:10 时为 138） |
| `lib/web-routes-util.js` | 149 | 路由工具 |
| `lib/activity.js` | 147 | **v0.5** 活动日志 |
| `lib/capabilities.js` | 416 | gateway action 能力表 |
| `lib/identity.test.mjs` | 225 | I01–I14 |
| `lib/web-routes.test.mjs` | 824 | 39 条（v0.4 时 31 条） |
| `scripts/ui-browser.mjs` | 207 | 13 条浏览器断言 |
| `scripts/ui-tabs-check.mjs` | 469 | 五 tab 内容验收（`UI_TABS_PASS 5`） |
| `scripts/ui-verify.mjs` | 94 | HTTP 8/8 |

## 主动不做 / 未验证

| 项 | 类别 | 原因 |
| --- | --- | --- |
| 自动签到 / 积分任务 | **主动不做** | 上游无接口（31 个 action 无 `checkin`；`token.wallet` 无积分字段）；v0.5 只做「每日额度快照」 |
| 上游账号池 / 自动换号 | **主动不做** | Marvis 单登录态；v0.5 的「账号池」仅管理本机 `accounts.json` 凭证，不冒充上游多账号与限流自动换号 |
| WinUseMCP 272 action | **主动不做** | 与 LLM provider 无关 |
| 独立自建网页控制台（另起 HTTP 页面 / 自建 React 路由） | **主动不做**（控制台已改走 DSH 客户端面板） | v0.4 的五 tab 用 `dsh.client` 面板 + `/marvis/*` 路由实现，不另起页面、不引前端构建链 |
| REST 自定义模型发现（`marvis_list_custom_llm_provider`） | **未验证** | 需要 yybadaccess 旁路与登录态；失败时仅保留 `default`，不报错 |
| 端到端图片输入 | **未验证** | 帧形状随版本变化；未知 shape 被丢弃而不是猜测 |
| 坏 token 的 WS 关闭码 | **未验证/不存在** | 实测坏 token 未建连；好 token 关闭码 1006（归 TRANSPORT）；服务端无状态拒绝时的 1005 归 AUTH（U66/U68） |
| 多 query 参数 URL | **未验证/不稳定** | 复测时一次能连、一次 6 s 无 ack；实现只拼一个 `token` 参数 |
| E2E 6/6、仿真 6/6、泄漏/桌面完整性 | **历史，未复跑** | 本轮铁律禁 `dsh plugin add/remove`；历史值只作存档，不冒充本轮结果 |
| 像素脚本 `visual-proof.mjs` | **未入库** | 只在 `.dsh-tmp/`，`visual-result.json` 可读但不能一条命令复跑 |

## 已实现（真实浏览器 / HTTP 实测）

| 项 | 证据 |
| --- | --- |
| 设置页五 tab 控制台（总览/账号池/模型/能力/诊断） | `ui-browser` 13/13（`five-tabs`/`settings-opened`/`all-tabs-render`）；`ui-tabs-check` 19:11 `UI_TABS_PASS 5`，`CHECK runtime-exceptions 0`；每 tab 截图 5/5 |
| 输入框胶囊（`conversation.input.right`） | `ui-browser` 的 `pill-exact-grouped-digits`/`pill-in-composer-right-cluster`/`off-paint-equal`：`MB · 8,984,764`、pill bbox `{914,471,99,26}`；非 marvis 行不渲染（`{"pill":null,"label":null}`） |
| 11 条数据路由（v0.4：7 GET + 4 POST） | `UI_VERIFY_PASS 8/8`（19:11）；`web-routes.test.mjs` 31/31（v0.4）；`/marvis/{summary,snapshots,usage-days,models,capabilities,diagnostics,routes}` + 4 个账号 POST；19:07 已 16 条（v0.5 另加 4 POST + activity） |
