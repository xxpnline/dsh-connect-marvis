# 测试报告（真实运行记录）

> **时点说明（2026-11-23，v0.4 收尾 / v0.5 并行开工）**：本文件跨版本累积，**现行正文为 v0.4**，
> v0.1–v0.3 各节保留并标「历史时点」。本文所有数字来自 **2026-11-23 本机实跑**，不是沿用旧文档：
> v0.4 收尾 **单测 181 / 181 / 0**（21 个 test 文件，18:47）、**身份单测 14 / 14 / 0**、
> **集成 8 / 8**、**浏览器 13 / 13**（18:48 与 19:10 两次）、**五 tab `UI_TABS_PASS 5`**（19:11）、
> **HTTP 路由 `UI_VERIFY_PASS 8/8`**（19:11）。
>
> **19:07 复测注记（重要）**：同一工作区此时已并行进入 v0.5（账号池控制台，`docs/PRD-v0.5.md`），
> 单测累计 **202 / 202 / 0**（22 文件）、`/marvis/*` 路由 **16 条**（8 GET + 8 POST；v0.4 为 **11 条** = 7 GET + 4 POST）。
> 因此本文件 v0.4 节以 **181 / 11 条**定格；**202 / 16 条只作时点备注，不计入 v0.4**。v0.5 收尾后应另行追记。

所有数字来自本机真实运行，不是构造输出。证据根：`H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/`
（下文的 `artifacts/...` 均以此为根；插件仓库内相对路径写作 `../../.dsh-tmp/marvis-plan/artifacts/`）。
本轮现场复跑产物（未入库、不入文档目录）：`H:/DeepSeek Harness/.dsh-tmp/w8-ui-browser-c/`、`w8-ui-tabs/`、`w8-ui-verify/`。
运行环境：Windows 11 + MSYS bash；Node `v26.3.0`；Marvis gateway `127.0.0.1:10123`；
DSH Web GUI `http://127.0.0.1:17801/`（token 认证）。运行中的面板诊断显示插件 `0.4.0`；
仓库 `package.json` 已于 19:07 由并行任务改为 `0.5.0`（v0.5 开发中），这是本文同时记录 181 与 202 两个数的唯一原因。

## 1. 汇总（2026-11-23 实跑）

| 层 | 命令 | 实跑结果 | 证据 |
| --- | --- | --- | --- |
| 单元（v0.4 收尾） | `node --test --test-reporter=tap lib/*.test.mjs` | `1..181`，`# tests 181 / # pass 181 / # fail 0`，21 个 test 文件，`duration_ms 14984.3388`（18:47） | 本轮 stdout |
| 单元（19:07 复测） | 同上 | `1..202`，`# tests 202 / # pass 202 / # fail 0`，22 个 test 文件，`duration_ms 15121.3947` | 本轮 stdout |
| 身份单测 | `node --test --test-reporter=tap lib/identity.test.mjs` | `# tests 14 / # pass 14 / # fail 0`（18:47、19:07 两次一致） | 本轮 stdout |
| 身份 CLI | `node lib/bin.js identity --json` | exit 0：`ok=true`、`available=true`、`identity.loggedIn=true`、`loginType=wechat`、`nickname=NORMAN`、`openidMasked=oAN1****(28)`、`guidMasked=6451****(32)`、`tokenExpiresInSec=1408`（19:19 复测；18:47 为 3258）、`tokenExpired=false`、`scope=snsapi_login` | §2.3 |
| 集成 | `node scripts/integration.mjs --case all --out <A>` | `INTEGRATION_PASS 8/8`（18:51），逐例见 §2.6 | 本轮 stdout |
| UI 浏览器 | `node scripts/ui-browser.mjs --url <17801+token> --out <D>` | `UI_BROWSER_PASS 13/13` 两次（18:48、19:10），13 条逐项见 §2.2 | `artifacts/ui-v04-browser/ui-browser.json`（18:40，13/13） |
| 五 tab 内容 | `node scripts/ui-tabs-check.mjs <token> --port 17801 --out <D>` | 19:11 `UI_TABS_PASS 5`；5 个 tab 全 ok；`CHECK pool markers 9/9`、`CHECK runtime-exceptions 0`、`CHECK screenshots 5/5` | `w8-ui-tabs/`（现场） |
| HTTP 路由 | `node scripts/ui-verify.mjs --url <17801+token> --out <D>` | `UI_VERIFY_PASS 8/8`：boot-entry / single-package-404 / combo-200 / routes-json-200 / post-405 / origin-403 / no-token-401 / no-secret-in-routes | `w8-ui-verify/ui-verify.json` |
| 像素级取证 | `.dsh-tmp/visual-proof.mjs`（未入库）+ 落盘 JSON | `6/6`；`controlDeltaPct=97.16`；深色 `cardBg=rgb(44,44,46)`、`nearWhite=0.45%`、`avgLuma=49.72`；对照（主题失效）`rgb(255,255,255)`、`nearWhite=97.61%`；3 图 sha256 互异 | `artifacts/ui-v04-visual/visual-result.json` + 3 PNG（18:00） |
| E2E | `node scripts/e2e.mjs` | **历史时点 `E2E_PASS 6/6`**（v0.2 记录）；本轮未复跑（铁律禁 `dsh plugin add/remove`） | `artifacts/m6-fix/e2e.out`（历史） |
| 仿真 | `SIM_PASS 6/6` | **历史时点**，本轮未复跑 | `artifacts/m4/`（历史） |
| 泄漏 / 桌面完整性 | UUID/cookie 扫描、package.json+patch sha256 | **历史时点**（0 泄漏、`UNCHANGED`），本轮未复检 | `artifacts/leak-check.log`、`artifacts/gate0/desktop-baseline.txt`（历史） |

一次环境失败也已如实记录：19:08 用旧 token 跑 `ui-browser` 得 **2/13**（仅 `no-runtime-exceptions`、`artifacts` 绿），
根因是 17801 的 `dsh web` 在 19:00 换 token、旧 token 返回 401，页面根本没渲染；用 19:04 新 token 后 19:10 复跑 **13/13**。
这不是产品回归，见 §5 第 14 行。

19:20 收尾复核（同一命令，工作区仍有 v0.5 并行写入）：`# tests 202 / # pass 202 / # fail 0`，22 个 test 文件，
`duration_ms 14274.5013`；身份 `14/14/0`；`ROUTE_PATHS` 仍 **16** 条。若后续再变，以最新实跑为准。

## 2. v0.4 详单（当前正文）

### 2.1 单元测试：181 条 / 21 文件（18:47），19:07 复测 202 条 / 22 文件

| 文件 | v0.4（18:47） | 19:07 复测 | 备注 |
| --- | --- | --- | --- |
| `accounts.test.mjs` | 8 | 8 | 本机凭证增删改查 |
| `activity.test.mjs` | — | 9 | **v0.5 新增**（活动日志，A01–A09） |
| `adapter.test.mjs` | 10 | 10 | 入口、failover |
| `bin.test.mjs` | 5 | 5 | CLI 参数/退出码 |
| `capabilities.test.mjs` | 12 | 12 | gateway action 能力表 |
| `client.test.mjs` | 21 | 25 | v0.5 +4（账号池批量/导入导出） |
| `config.test.mjs` | 5 | 5 | Standard Schema |
| `errors.test.mjs` | 5 | 5 | 错误码映射 |
| `flatten.test.mjs` | 8 | 8 | 展平/截断 |
| `gateway.test.mjs` | 4 | 4 | 关闭码 1005/1006 |
| `i18n.test.mjs` | 4 | 4 | locale 优先级 |
| `identity.test.mjs` | 14 | 14 | **v0.4 新增**，I01–I14 |
| `index.test.mjs` | 4 | 4 | 注册生命周期 |
| `limiter.test.mjs` | 10 | 10 | 限流/预算 |
| `protocol.test.mjs` | 9 | 9 | 帧/URL/request id |
| `scripts-args.test.mjs` | 2 | 2 | 脚本参数 |
| `state-store.test.mjs` | 6 | 6 | 状态锁 |
| `stream-map.test.mjs` | 8 | 8 | finish/usage |
| `tokens.test.mjs` | 4 | 4 | 优先级/掩码 |
| `usage.test.mjs` | 7 | 7 | 账本/7 日汇总 |
| `wallet.test.mjs` | 4 | 4 | 归一化/60 s 挡板 |
| `web-routes.test.mjs` | 31 | 39 | v0.5 +8（批量/导入导出/活动） |
| **合计** | **181** | **202** | 21 → 22 文件，差 21 = activity 9 + client 4 + web-routes 8 |

覆盖：协议帧/URL/请求 id、展平与截断、i18n 与 locale、Config 默认值与 Standard Schema、错误码与失败映射、
流映射与 finish/usage、wallet 归一化与 60 s 挡板、token 优先级/掩码/缓存、适配器入口与 failover、CLI 参数/退出码、
注册生命周期、关闭码分类、限流/预算/状态锁、本机凭证存储与轮换、用量账本/7 日汇总/预算 fail-closed/daily 幂等、
gateway action 能力表、五 tab 客户端与数据整形、`/marvis/*` 路由（方法/401/403/405/脱敏/POST 动作）、
身份识别（cookie 解析/掩码/过期/TTL/指纹/缓存/守卫，I01–I14）。

v0.4 的关键断言：

- **I01–I14**：见 §2.3，覆盖「不只是能登录，还不泄漏、不越权、不因 CDP 掉线而坏」。
- **web-routes 31 条**：7 GET + 4 POST 的 200/401/403/405、跨源拒绝、错误 `safeMessage` 去 token/UUID、POST 动作参数校验。
- **client 28 条**：六个 tab 的 id/中文标题、`data-dsh-ui` 标记、设置页入口与胶囊数据整形。
- **U07/U09/U57–U59/U66–U69/U65**：v0.1 既有真实期望值（usage 扣 cached、WS 单参数、disposer 释放、1005→AUTH、插件元数据），本轮随 181 全绿一并执行，断言本身未改。

### 2.2 `scripts/ui-browser.mjs` 的 13 项断言（19:10 实跑 13/13）

脚本 207 行，固定 13 个具名检查；19:10 用 19:04 签发的 token 复跑，输出 `UI_BROWSER_PASS 13/13`。

| # | 断言名 | 19:10 实测值 / 判据 |
| --- | --- | --- |
| 1 | `gating-hidden-on-foreign-row` | 非 Marvis 行：`{"pill":null,"label":null}`（不渲染胶囊/标签） |
| 2 | `gating-shown-on-marvis-row` | `MB · 8,984,764`（Marvis 行可见） |
| 3 | `pill-exact-grouped-digits` | `MB · 8,984,764`（千分位与余额逐位一致） |
| 4 | `pill-in-composer-right-cluster` | pill `{x:914,y:471,w:99,h:26}`，label `{x:1033,y:475,w:100,h:17}`；`effortRight=null`（Marvis 无 effort 档） |
| 5 | `model-label-brand` | 文本 `Marvis · 省心组合`；title `Marvis 未提供推理强度（该服务没有 effort 档位）` |
| 6 | `off-paint-equal` | off/paint 均为 `["DeepSeek-V4.1-Flash","High"]`（面板关闭与绘制态同源） |
| 7 | `settings-opened` | 真实入口：侧边栏 → 账号菜单 → 设置 → `Marvis` 按钮，面板可见 |
| 8 | `five-tabs` | `["总览","账号池","模型","能力","诊断"]` |
| 9 | `account-card` | `当前登录账号\nNORMAN\n\n登录方式: wechat · oAN1****(28)` |
| 10 | `figures-grouped` | `剩余 token 额度 8,984,764`、`89.85% 占比`（数字分组且非 NaN/undefined） |
| 11 | `all-tabs-render` | accounts 1051 字符、models 141、capabilities 971、diagnostics 306，四次点击均 `clicked:true` |
| 12 | `no-runtime-exceptions` | `Runtime.exceptionThrown` 全程 `[]` |
| 13 | `artifacts` | 8 张 PNG + `ui-browser.json` 均非空 |

说明：18:40 的旧产物（`artifacts/ui-v04-browser/ui-browser.json`）同 13/13，余额为 `9,012,291`、占比 `90.12%`、
各 tab 字符 149/141/971/305；余额与文案随钱包/版本变化，断言校验的是「格式、同源相等、包含关系」，不是余额常量。
18:48 的第一次复跑也是 13/13；19:09 那次 2/13 是 token 失效（见 §1 与 §5），不是脚本或产品问题。

### 2.3 `lib/identity.test.mjs` 的 14 条（I01–I14，14/14）

文件 225 行，18:47 与 19:07 两次都是 `# tests 14 / # pass 14 / # fail 0`。

| 编号 | 标题（原文） | 证明什么 |
| --- | --- | --- |
| I01 | `parseCookie splits a real cookie string and keeps values verbatim` | 真实 cookie 串可解析、值不被改写 |
| I02 | `maskValue never returns the whole secret` | 掩码绝不回吐完整 secret |
| I03 | `loginTypeName accepts both the numeric codes and the literal labels` | 数字码与字面量两种登录类型都能归一 |
| I04 | `decodeNickname survives malformed percent-encoding` | 坏百分号编码不炸 |
| I05 | `summarizeIdentity reports who is signed in without leaking secrets` | 摘要能说明「谁登录」且不泄漏 |
| I06 | `summarizeIdentity treats a token past its expiry as expired and a missing one as unknown` | 过期/缺失 token 的判定 |
| I07 | `tokenTtlSec counts down and goes negative after expiry` | TTL 倒数、过期后为负 |
| I08 | `accountFingerprint is stable, opaque and refuses empty input` | 指纹稳定、不可逆、拒绝空输入 |
| I09 | `rememberIdentity persists only a hash plus display metadata` | 落盘只有 hash + 展示元数据 |
| I10 | `resolveToken follows the local login when the app switched accounts` | 换号后跟到新账号 |
| I11 | `resolveToken keeps the cache when the same account is still signed in` | 同账号不抖缓存 |
| I12 | `resolveToken keeps the cache when CDP is down, so a closed app does not break the plugin` | CDP 掉线不破坏插件 |
| I13 | `resolveToken honours config/env over the follow-login rule` | config/env 优先于跟随登录 |
| I14 | `rememberIdentity is best-effort: an unwritable path returns false instead of throwing` | 不可写路径返回 false 不抛 |

现场 CLI（`node lib/bin.js identity --json`，19:19 复测，exit 0）：

```json
{"ok":true,"available":true,"reason":null,"detail":null,
 "identity":{"loggedIn":true,"loginType":"wechat","nickname":"NORMAN",
 "openidMasked":"oAN1****(28)","guidMasked":"6451****(32)","hasAvatar":true,
 "tokenExpiresAt":"2026-11-23T11:41:48.000Z","tokenExpiresInSec":1408,
 "tokenExpired":false,"scope":"snsapi_login","platformType":"2","systemVersion":"10.0.26300"}}
```

（18:47 同结构、`tokenExpiresInSec=3258`，TTL 随时间下降，不是常量；同一数据的 `whoami` 人读版也实跑通过。）

### 2.4 产物目录 `artifacts/ui-v04-browser/`

18:39–18:40 由 `ui-browser.mjs` 生成（`ui-browser.json` 的 `when=2026-11-23T10:40:00.659Z`，本地 18:40）：

| 文件 | 字节 | 内容 |
| --- | --- | --- |
| `ui-browser.json` | 2950 | 13 条检查 + 明细（胶囊文案/bbox/五 tab/账号卡/figures/各 tab 字符） |
| `foreign-state.png` | 52573 | 非 Marvis 行：无胶囊 |
| `pill-state.png` | 53736 | Marvis 行：胶囊 `MB · 9,012,291` |
| `settings-overview.png` | 85752 | 设置面板总览 |
| `tab-accounts.png` | 59744 | 账号池 tab |
| `tab-models.png` | 62264 | 模型 tab |
| `tab-capabilities.png` | 91840 | 能力 tab |
| `tab-diagnostics.png` | 76951 | 诊断 tab |
| `chrome-profile/` | — | 脚本临时 Chrome profile（复跑可删） |

19:09–19:10 的现场复跑写到 `H:/DeepSeek Harness/.dsh-tmp/w8-ui-browser-c/`，同样 13/13、同样 8 张 PNG（未复制进仓库，
避免改动本轮归属之外的文件）。旧脚本时代的 `artifacts/ui-v04/tabs-result.json`（10/10，含 `content-bbox`/`screenshots-distinct`）
与负向对照 `tabs-result-negative.json`（7/10，故意把期望 tab 数改成 4）保留作历史，现行脚本已改为 `ui-tabs-check.mjs`。

### 2.5 五 tab 控制台与像素取证（支撑证据）

19:11 `ui-tabs-check.mjs` 的逐 tab 实测（每 tab 点中、正文非空、异常 +0、截图非空）：

| tab | cards | 可见字符 | 截图 | 首段文本（截断） |
| --- | --- | --- | --- | --- |
| overview 总览 | 7 | 252 | 100064 B | 当前登录账号 NORMAN / wechat · oAN1****(28) / 剩余 8,984,764 / 89.85% / 今日已用 27,341 / 预算余量 1,972,659 / 12.31 d |
| accounts 账号池 | 0 | 992 | 104682 B | 账号池 已选 0/1 … 测试勾选的账号 / 重新检测账号 / 本机登录 · NORMAN / 127.0.0.1:10123 · 最近成功: 7 分钟前 |
| models 模型 | 0 | 82 | 75437 B | 省心组合 默认 / 模型 ID default / 最大上下文 49,152 / 最大输出 8,192 / 推理强度：Marvis 未提供 |
| capabilities 能力 | 0 | 891 | 110820 B | 本机 gateway 共 7 个 action … token · 4 / 额度与用量账目（只读） |
| diagnostics 诊断 | 0 | 247 | 90934 B | 连接 已连接 / gateway 127.0.0.1:10123 / agent 就绪 是 / 凭据来源 cache（掩码 87b843f3****(36)）/ 版本 0.4.0 |

判定行：`TABS overview:ok accounts:ok models:ok capabilities:ok diagnostics:ok`、`UI_TABS_PASS 5`。
另：`CHECK pool markers 9/9`（账号池 9 个标记齐全）、`CHECK runtime-exceptions 0`、`CHECK screenshots 5/5`。

像素级取证（`artifacts/ui-v04-visual/visual-result.json`，18:00，`tabs:5`）：6/6 通过。
同一面板、同一 `rect {16,114,715,617}`、`pixels=260975` 下：深色 `bodyBg=rgb(21,21,23)`、`cardBg=rgb(44,44,46)`、
`nearWhite=0.45%`、`avgLuma=49.72`；对照（主题 token 失效）`cardBg=rgb(255,255,255)`、`nearWhite=97.61%`、`avgLuma=253.3`；
浅色 `nearWhite=94.74%`；`controlDeltaPct=97.16` 证明「改的不是别处」；三图 sha256 互异
（`0c4089bd…`、`d23a7f2c…`、`d681471a…`）。限制：生成脚本 `.dsh-tmp/visual-proof.mjs` 不在仓库，见 §6。

### 2.6 集成测试（真实 gateway，8 例，18:51）

| 用例 | 实测输出 | 判定 |
| --- | --- | --- |
| I01 health | `{"code":0,"agentReady":true}` | PASS |
| I02 wallet | `avail=8990902, used=1009098, total=10000000`，`requestId=26cdec49-…` | PASS |
| I03 chat | `conv_5303fce511ed419e9d0f1259896627d6`，13 帧，1578 ms，usage `{inputTokens:7726, cacheReadTokens:18752, outputTokens:16}` | PASS |
| I04 auth | 假 token → `MARVIS_AUTH`，HTTP 401，2 ms | PASS |
| I05 quota | `minAvail` 过大 → `QUOTA`，`socketsOpened=0` | PASS |
| I06 reuse | 两次同 sessionId → 同 `conv_91a751c731fc4eabab53bad58dfb55db` | PASS |
| I07 purpose | 两次 `purpose:'session-title'` → `conv_91afc047…` 与 `conv_959c86a4…` 不同 | PASS |
| I08 CLI | doctor/wallet/models/version 退出 0；`badcmd` 退出 1；`firstModel=default` | PASS |

另一轮单跑 I03 为 **14 帧**、2300 ms、usage `{inputTokens:24116, outputTokens:17, cacheReadTokens:2368}`、
`conv_220e7249a673403fb8a97331559d1b00`。**帧数随 reasoning 长度变化（13/14），不能把帧数当常量**，旧文档的「14 帧」已改为本轮实值。

## 3. 历史时点：v0.3（本次未复跑，仅存档）

- 终审 `node --test lib/*.test.mjs` → **134/134/0**（`docs/VERDICT-v0.3.md:114`，2026-11-22 时点）。
- `lib/client.js` **739 行 / 750 上限**（技术债上限，`docs/VERDICT-v0.3.md:18`、`docs/UI.md:123`）；`locale/zh|en.json` 各 36 键。
- `UI_VERIFY_PASS 8/8`、`UI_BROWSER_PASS 7/7`、`entry.rev=ecefcfa5d1cf`、胶囊 `MB · 9M`（`docs/VERDICT-v0.3.md:68-84`）。
- v0.3 的浏览器断言只有 7 条（胶囊、标签、六卡、异常 0、off/paint 全等、截图、bbox）；v0.4 扩到 13 条（§2.2）。

## 4. 历史时点：v0.2（本次未复跑，仅存档）

| 层 | 当时记录 |
| --- | --- |
| 单元 | `# tests 103 / # pass 103 / # fail 0`（v0.1 70 + P1 16 + P2 8 + P3 7 + P5 2） |
| 集成 | 8/8：I02 `9344487/655513/10000000`、I03 `conv_f23078eb…` 13 帧 1062 ms、I04 401 1 ms、I05 `socketsOpened=0`、I06/I07 会话隔离、I08 CLI |
| E2E | `E2E_PASS 6/6`，E03/E04/E06 均 `ANSWER=4`，E01 `add=0 mentions=3`，E05 sha256 与基线一致 |
| 用量/快照 | `stats` 20 items / 2 个窗口内日期 / `estimatedDaysLeft=13.45`；`daily` 首跑 `created:true`、二跑 `created:false` 且 mtime 不变 |
| 环境 | DSH `0.2.2-rc.5`、Marvis 桌面端 `1.60.3200.327`、Node `v24.21.0`（本轮为 v26.3.0） |

v0.2 的 101/103 等数字只在本节作为历史保留；v0.4 现行值见 §1/§2。

## 5. 失败与处置（真实发生过的）

### 5.1 v0.1–v0.3 历史

| 现象（真实报错） | 根因 | 处置 |
| --- | --- | --- |
| `dsh: UNKNOWN: registration.adapter.prepareCall is not a function` | 运行中的 0.2.2-rc.5 `LlmAdapter` 有 `prepareCall()`，仓库 checkout 是旧的 5 方法版本 | 适配器显式实现 `prepareCall()`，S0 预演三例验证（D7/D8） |
| `dsh: INVALID_MODEL_CONTEXT: …` | `context` 必须是 `{contextWindow}` 对象 | `resolveModel` 返回 `context:{contextWindow:100000}` |
| `TypeError: Cannot read properties of undefined (reading 'validate')` | cordis 4.1 用 Standard Schema 取 Config | 增加 `Config['~standard'].validate`（D3） |
| `TypeError: ctx.logger(...) is not a function` | `ctx.logger` 不是函数 | 改为 `ctx.logger?.debug?.()` |
| S0 `S0.json` 的 `logSha256` 早于日志最后一行（C 的 R1） | 提取脚本先算哈希再追加日志 | 两遍提取：先写 JSON（哈希为 null）→ 追加 `S0_RESULT` → 再算哈希/mtime（已实测 sha 与最终日志一致） |
| `ctx.effect` 未使用，注册不释放（C 的 R1） | 三个 handle 被丢弃 | 捕获 + `ctx.effect(() => disposeAll)`；U57–U59 |
| 1005 只写在文档里，无代码/测试（C 的 R2） | close 处理器统一 TRANSPORT | `code===1005 → AUTH`；`lib/gateway.test.mjs` U66–U69；README/DIFF/CAPABILITY-MATRIX 三处统一 |
| 集成日志里 `INTEGRATION_PASS` 被超长 JSON 挤掉 | `record()` 打印整段 JSON | 详情截断 500 字符；gate 计数 `^PASS ` |
| E2E 首跑 `E2E_FAIL` | profile 模板与 pnpm shim 路径未固定 | 脚本内固定 shim 与 headless 模板，幂等重建 |

### 5.2 v0.4 新发生

| # | 现象（真实报错/数字） | 根因 | 处置与复验 |
| --- | --- | --- | --- |
| 10 | 深色主题下设置面板 **白底**；`darkBroken` 对照 `cardBg=rgb(255,255,255)`、`nearWhite=97.61%` | 假设的 DSH 主题 CSS 变量在宿主不存在，白 token 样式落空 | 改用面板自有 token，在**面板挂载后** append；`dark` 复验 `rgb(44,44,46)`、`nearWhite=0.45%`、`controlDeltaPct=97.16` |
| 11 | 三次截图 sha256 **全为 `8f94b4cd6636…`** | 复用 CDP target，`Page.addScriptToEvaluateOnNewDocument` 在多次 navigate 间累积，样式被重复注入/覆盖 | 每轮 `PUT /json/new?about:blank` 新建、结束 `GET /json/close/<id>`；复验三图 `0c4089bd…`/`d23a7f2c…`/`d681471a…` 互异 |
| 12 | 白 token 样式被宿主样式反超，颜色不生效 | 样式在面板挂载前注入，宿主后写覆盖 | 改为面板挂载后 append（与 #10 同一处置，分开记因两次复现路径不同） |
| 13 | `token` 只剩 7 位（真实 43 位）→ 页面 401，`ui-browser` 首跑失败 | `grep -o "token=[a-zA-Z0-9]*"` 在 `_`/`-` 处截断 | 改用 `grep -o 'token=[A-Za-z0-9_-]*'`；43 位完整 token 下 13/13 |
| 14 | 19:08 旧 token 复跑 `UI_BROWSER_PASS 2/13`（仅 2 条与渲染无关的检查绿） | 17801 的 `dsh web` 于 19:00 重启并换 token；旧 token 返回 `dsh web authentication required`（HTTP 401），页面未渲染 | 从 19:04 的 `ui-web13.log` 取新 token，19:10 复跑 13/13、19:11 五 tab 5/5、19:11 `UI_VERIFY_PASS 8/8`；定性为环境失败，非产品回归 |

## 6. 未覆盖 / 未验证（如实列出）

| 项 | 原因 | 影响 |
| --- | --- | --- |
| E2E 6/6、仿真 6/6 | 本轮铁律禁止 `dsh plugin add/remove`，无法重建 profile | §1 只保留历史时点值，未冒充本轮结果 |
| `visual-proof.mjs` 像素脚本 | 只在 `.dsh-tmp/`，未入库 | `visual-result.json` 6/6 可读但**不能一条命令复跑**；已列入待入库 |
| `docs/UI.md` 数字 | 混合版本：`:123` 仍写 `client.js 739/750`、`:139` 写 `ui-browser 7/7`，`:211/:239` 已写五 tab/`UI_TABS_PASS 5` | 该文件不在本轮归属，未改；以本报告 §2 的 1924 行/13 条为准 |
| `client.js` 体积 | 19:10 实测 **1924 行**（v0.3 批准上限 750），v0.5 仍在加账号池 UI | 技术债已远超上限；构建期拆分评估需在 v0.5 评审前给出，本报告只记录不决策 |
| `ui-browser.mjs` 13 条 | 只覆盖 v0.4 五 tab/胶囊/账号卡；v0.5 的批量测试、导入导出、活动记录无浏览器断言 | v0.5 需另加断言，不能拿 13/13 冒充覆盖 |
| `ui-tabs-check.mjs` | 只断言「切到该 tab、正文非空、异常 0、截图非空」，不校验每条后端数值 | 后端部分失败可能只让 tab 变空态；金额/用量正确性看 `ui-browser` 的 figures/account 断言 |
| REST 自定义模型目录（`marvis_list_custom_llm_provider`） | 需要 yybadaccess 旁路与登录态，Gate 0 未验证 | 只列 `default` + 静态 `customModels`，不报错 |
| 逐模型积分倍率 | 协议只给总额，无逐模型倍率 | 不显示倍率（workbuddy 对照表 #2） |
| 图片 attachments 的真实帧形状 | 未拿到可复现的多模态响应 | 开关与丢弃逻辑已实现，标未验证 |
| 10 次连续请求的内存曲线 | 需要长跑采样，本轮未做 | 性能只记首字/总耗时 |
| WS 多 query 参数行为 | 复测时一次能连、一次 6 s 无 ack，不稳定 | 实现只拼一个 `token` 参数（D 记录在 GATE0/DIFF） |
| 上游账号池 / 自动换号 / 签到 | 协议无接口 + Marvis 单登录态；v0.5 只做本机 `accounts.json` 凭证管理 | 主动不做；页面不得出现可操作假开关（REALITY 文档已证） |

## 7. 复跑命令

```bash
cd "H:/DeepSeek Harness/plugins/dsh-connect-marvis"

# 单元（本次实跑：181/181/0，21 文件；19:07 复测 202/202/0，22 文件）
node --test --test-reporter=tap lib/*.test.mjs

# 身份单测（14/14/0）
node --test --test-reporter=tap lib/identity.test.mjs

# 从 dsh web 日志取完整 token：字符集必须包含 _ 和 -，否则会在 43 位里截成 7 位 → 401
TOK=$(grep -o 'token=[A-Za-z0-9_-]*' "H:/DeepSeek Harness/.dsh-tmp/ui-web13.log" | head -1 | cut -d= -f2)

node scripts/ui-browser.mjs   --url "http://127.0.0.1:17801/?token=$TOK" --out ../../.dsh-tmp/ui-browser
node scripts/ui-tabs-check.mjs "$TOK" --port 17801 --out ../../.dsh-tmp/ui-tabs
node scripts/ui-verify.mjs    --url "http://127.0.0.1:17801/?token=$TOK" --out ../../.dsh-tmp/ui-verify

# 集成（真实 gateway，8 例）
node scripts/integration.mjs --case all --out ../../.dsh-tmp/integration

# E2E 本轮未跑（需要 dsh plugin add/remove，铁律禁止）；历史命令：
# node scripts/e2e.mjs
```

契约复验（Gate 0 冻结项，本轮未改实现，保持）：

```bash
grep -rn "from '@deepseek-ai/" lib | wc -l          # 0
grep -c "prepareCall" lib/adapter.js                # ≥1
grep -c "contextWindow" lib/models.js               # ≥1
grep -c "ctx.effect" lib/index.js                   # ≥1
grep -c "1005" lib/gateway.js lib/gateway.test.mjs  # 均 ≥1
```
