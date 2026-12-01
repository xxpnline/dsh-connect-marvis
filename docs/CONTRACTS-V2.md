# CONTRACTS-V2 — dsh-connect-marvis v2 接口冻结

> 状态：V0 之后、V1–V3 并行开发之前。
> 基线：`H:/DeepSeek Harness/.study/marvis-v051`，`v2-develop`，`HEAD e69ec9d`（release v0.5.1）。
> 目标：DSH 0.2.2-rc.5；插件 v0.6.0；方案 A（tsdown 构建链、client 物理拆分、全量 TS 迁移）。
>
> 证据等级：
> - **A**：`lib/` 源码逐行读出，或已在本机浏览器/DOM 实测（附文件:行号）。
> - **B**：由 A 级字段推导出的组合形状，未单独跑请求。
> - **TBD-EVIDENCE**：源码或真机证据不足，必须由后续席位补证据后才能当 FROZEN 用。
>
> 标记：
> - `[FROZEN]`：可直接按此实现；改变必须走 §7 变更流程。
> - `[TBD-EVIDENCE]`：不得被客户端/席位当成稳定契约；先补证据，再升级为 FROZEN。
>
> 本文只读源码，不改任何产品代码、配置或 profile。所有路径为仓库相对路径；`lib/` 指 `H:/DeepSeek Harness/.study/marvis-v051/lib/`。

---

## 1. Web 路由：总表与全局规则

### C-R01 路由前缀、数量与顺序 [FROZEN]

- 前缀：`/marvis`（`lib/web-routes.js:60`）。
- **31 条 exact 路由 + 1 条 prefix `/marvis` 404 兜底**（`lib/web-routes.js:63-80`、`:540`）。
  v0.4–v1.14 期间这张表分批长到 29 条；v1.15 追加第 30 条 `GET /marvis/cloud-wallets`
  （逐账号积分，见 C-G14）；v1.16 追加第 31 条 `GET /marvis/cloud-pool`（换号 bench 表，见 C-G15）。
- 顺序是契约的一部分：`ROUTE_PATHS` 数组顺序被 `ACTION_INDEX`、测试与 `/routes` 输出依赖，**不得在中间插入**；新增只能追加（`lib/web-routes.js:55-58`）。
- 所有 exact 路由均要求 loopback；prefix 兜底同样只对 loopback 返回 JSON 404（`lib/web-routes.js:422-433`、`:535-543`）。

| # | 方法 | 路径 | 成功响应 | 失败语义（除全局 403/405） | 状态 |
|---|------|------|----------|------------------------------|------|
| 1 | GET | `/marvis/summary` | 200 JSON，见 C-G01–C-G04 | 400 仅 CONFIG；其它 MarvisError 200；未知 500 | FROZEN |
| 2 | GET | `/marvis/snapshots` | 200 JSON，见 C-G05 | 同上；`?days` 非法 400 | FROZEN |
| 3 | GET | `/marvis/usage-days` | 200 JSON，见 C-G07 | 同上 | FROZEN |
| 4 | GET | `/marvis/models` | 200 JSON，见 C-G08 | 静态，不触网；理论 500 | FROZEN |
| 5 | GET | `/marvis/capabilities` | 200 JSON，见 C-G09 | 静态，不触网；理论 500 | FROZEN |
| 6 | GET | `/marvis/diagnostics` | 200 JSON，见 C-G10 | 降级报告；未知 500 | FROZEN |
| 7 | POST | `/marvis/account-use` | 200 JSON，见 C-A03 | 域错误 200；CONFIG 400 | FROZEN |
| 8 | POST | `/marvis/account-remove` | 200 JSON，见 C-A04 | 同上 | FROZEN |
| 9 | POST | `/marvis/account-test` | 200 JSON，见 C-A05；失败也 200 | 无账号在 body 前抛出 → 200 域错误 | FROZEN |
| 10 | POST | `/marvis/account-refresh` | 200 JSON，见 C-A06；失败也 200 | 同上 | FROZEN |
| 11 | POST | `/marvis/accounts-test-batch` | 200 JSON，见 C-A07 | 空选择 → 200 域错误 | FROZEN |
| 12 | POST | `/marvis/accounts-export` | 200 JSON，见 C-A08 | CONFIG 400 | FROZEN |
| 13 | POST | `/marvis/accounts-import` | 200 JSON，见 C-A10 | payload 缺失 400；行级失败不中断 | FROZEN |
| 14 | POST | `/marvis/accounts-redetect` | 200 JSON，见 C-A11 | 探测失败仍 200（`found:false`） | FROZEN |
| 15 | GET | `/marvis/activity` | 200 JSON，见 C-G11 | 同上 | FROZEN |
| 16 | GET | `/marvis/pool` | 200 JSON，见 C-G12 | 同上 | FROZEN |
| 17 | POST | `/marvis/pool-policy` | 200 JSON，见 C-A02 | 空 patch 400；clamp 后写盘 | FROZEN |
| 18 | GET | `/marvis/routes` | 200 JSON，见 C-G13 | 纯静态 | FROZEN |
| — | 任意 | `/marvis/*`（未匹配） | — | loopback 下 404 `MARVIS_NOT_FOUND`；非 loopback 403 | FROZEN |

### C-R02 Loopback 判定与 403 优先 [FROZEN]

- 顺序：**先 loopback，再 method**；远端不得通过状态码探知方法是否可用（`lib/web-routes.js:414-433`）。
- 403 体：`{"ok":false,"error":{"code":"MARVIS_FORBIDDEN","message":"Requests must come from loopback."}}`；带 `Allow: <该路由方法列表>`。
- `isLoopback`（`lib/web-routes-util.js:109-124`）三条独立规则：
  1. `req.socket.remoteAddress` 非空时，必须属于 `127.0.0.1 / ::1 / ::ffff:127.0.0.1 / localhost`；
  2. `Host` 头去端口、去方括号后，若非空必须是上述 loopback 之一（**Host 缺失允许**，兼容 curl/HTTP1.0）；
  3. `Origin` 存在时，其 hostname 必须是 loopback；非法 Origin 解析失败也拒绝。
- 这不是认证，只防浏览器 CSRF / DNS rebinding；不得把 403 文案改成“未登录”。

### C-R03 方法闸与 405 [FROZEN]

- 方法大写比较；不在 `spec.methods` → 405，`code:"MARVIS_METHOD_NOT_ALLOWED"`，`Allow` 与 `spec.methods.join(', ')` 一致（单方法，如 `GET`/`POST`）。
- 405 只在 loopback 通过后出现；错误体仍是统一信封。

### C-R04 失败信封与 legacy action shim [FROZEN]

- 统一失败信封：`{"ok":false,"error":{"code":string,"message":string}}`（`lib/web-routes-util.js:52-57`）。
- `error` 对象带**不可枚举**的 `toString`/`valueOf`，使旧客户端 `String(error)` 仍得到 code；JSON 输出仍是对象。不要依赖这两个方法出现在 JSON 里。
- Actions 旧格式（顶层 `error: "<CODE>"`、`message` 并列）由 `withEnvelopeShim` 包一层，发送前改写为统一信封（`lib/web-routes.js:445-466`）；**这是兼容层，不是新契约**。
- `accounts-test-batch.results[].error` 是**字符串 code**（不是对象），见 C-A07；这是唯一故意保留的嵌套字符串错误。

### C-R05 读路由错误 → HTTP 状态 [FROZEN]

- `MarvisError` 且 `code === MARVIS_CONFIG` → **400**；其它 `MarvisError` → **200**（域错误，界面渲染）。
- 非 `MarvisError` → **500**，`code:"MARVIS_INTERNAL"`，message 经 `safeMessage` 脱敏。
- `/marvis` prefix 兜底未匹配 → 404 `MARVIS_NOT_FOUND`，不返回 SPA HTML。
- `?days` 在进入 handler 前统一校验（C-R07）；非法直接 400，不会先执行查询。

### C-R06 Action 错误 → HTTP 状态 [FROZEN]

- Action 的 `runAction` 外层 catch：非 CONFIG 的 MarvisError → **200**；CONFIG → **400**；其它 → **500**；未知 action → **404** `{"ok":false,"error":"unknown_action","action":"<id>"}`（`lib/web-routes-actions.js:334-343`）。
- Action 的 loopback 403 / 405 走 `runAction` 内部，响应体初始为 `error:"forbidden"` / `"method_not_allowed"` 字符串，再经 C-R04 shim 变成对象；测试必须按最终线格式断言。
- 请求体非法 JSON、超过 256 KiB、空 patch、缺 ref 等属 CONFIG → 400。

### C-R07 查询与 body 公共约束 [FROZEN]

- `days`（`lib/web-routes-util.js:95-106`）：缺省 **7**；存在时必须是**纯十进制整数**且 `1..90`；`0x10`、`1e2`、` 3 `、`03x` 全部 400 `MARVIS_CONFIG`。**不做静默 clamp**。
- `activity.limit`：缺省 50；有限正数才接受，最终 `min(floor(limit), 200)`；≤0 或 NaN 回落 50（`lib/web-routes.js:393-403`）。
- POST body 上限 **262144 bytes**（256 KiB），超出 400 CONFIG；非法 JSON 400；`ref` 经 `sanitizeParam`：仅 `[A-Za-z0-9._:-]`，最长 64，空串视为缺省。
- `account-remove.force` 只有 `body.force === true` 才生效；字符串 `"true"` 不算。
- `accounts-export.includeTokens` **在 HTTP 上恒为 400 `MARVIS_CONFIG`**（C-A08 / C-A09 裁决：明文 token 只能经 CLI 的 `--out` 落到文件）。此条取代了 v2 早期的"`body.includeTokens === true` 才生效"。
- `accounts-import.mode` 只有 `"replace"` 才算 replace，其它一律 merge。

### C-R08 响应头、缓存戳与结尾换行 [FROZEN]

- 所有 JSON 响应头：`Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；可叠加 `Allow`（`lib/web-routes-util.js:9-13`、`:127-140`）。
- body 为 `JSON.stringify(payload) + "\n"`；客户端不得假设无换行。
- 除 `/routes`（静态，直接 now）外，每个 payload 顶层都有 `cachedAt`（ISO）与 `stale`（bool），由 `cacheStamp` 生成（`lib/web-routes-util.js:76-80`）。
- `/summary` 的 `cachedAt/stale` 以钱包缓存时间为准：live 读 `cachedAt=now`、`stale=false`；缓存读保留原 `cachedAt`，超过 `quotaTtlMs` 为 true（`lib/web-routes.js:327-339`）。

---

## 2. GET 响应 schema

> 所有字段名、大小写、复数形式按源码；`number` 是 JSON number，`number|null` 明确可空。时间均为 **ISO 8601 字符串**，除非标 `ms epoch`。

### C-G01 GET /marvis/summary 顶层 [FROZEN]

来源：`lib/web-routes.js:210-339`、`lib/web-routes-views.js`。

| 字段 | 类型 | 说明 / 空值 |
|------|------|-------------|
| `ok` | `true` | 读路由成功恒 true；失败走 C-R04 信封，没有 `ok:false` 的 200 summary |
| `generatedAt` | ISO string | 本次请求时刻 |
| `provider` | object | `{id:'marvis', displayName:'Marvis', defaultModel:'default', defaultModelName:'Marvis 默认'}` |
| `budget` | object | 见 C-G01b |
| `accounts` | array | 见 C-G01c；掩码后的账号池视图 |
| `mode` | `'cloud'` \| `'gateway'` | 控制台当前只显示哪一半（v1.15.1 新增）。由 `cloudOnly(config, env)` 判定，**不是**对 gateway 可达性的观察：把 `cloudOnly` 设为 false 时恒为 `'gateway'`。客户端据此决定状态行与诊断页措辞 |
| `cloud` | object | `{accounts:number, usable:number, active:string\|null}`；云端金库计数，**永不含 token**（v1.13 新增，见 C-G01f） |
| `account` | object | 本机登录态，见 C-G01d |
| `limiter` | object | 见 C-G01e |
| `selection` | object | 见 C-G04 |
| `warnings` | array | `[{code:string, message:string}]`；无警告为 `[]` |
| `connection` | object | 见 C-G02 |
| `wallet` | object \| null | 见 C-G03；无凭据/无钱包缓存时 null |
| `cachedAt` | ISO string | 钱包缓存时刻；无钱包时取请求时刻 |
| `stale` | boolean | 钱包是否超过 `quotaTtlMs`；无钱包时 false |

#### C-G01b `budget` [FROZEN]

来源：`lib/web-routes-views.js:13-38`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `enabled` | boolean | `config.budgetEnabled !== false` |
| `dailyTokens` | number | `config.budgetDailyTokens`，0 表示未配置/0 预算 |
| `usedTokens` | number | 仅当 `state.budget.date === 今天`，否则 0 |
| `remainingTokens` | number | `max(0, dailyTokens - usedTokens)` |
| `over` | boolean | `checkBudget` 抛 `MARVIS_BUDGET_EXCEEDED` 时为 true；其它错误继续抛 |
| `failClosed` | boolean | `config.budgetFailClosed !== false`，默认 true |
| `date` | `YYYY-MM-DD` | 本地日（`dayKey`） |
| `source` | `'usage'` | 固定 |

#### C-G01c `accounts[]`（summary 视图） [FROZEN]

来源：`lib/web-routes-views.js:94-119`。这是 `/summary` 的账号视图，**不含 `token`、`createdAt`、`tokenSource`**。

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | `acc_<12 hex>` |
| `label` | string | 用户标签 |
| `host` | string \| null | 源记录必有；视图容错 null |
| `port` | number \| null | 同上 |
| `tokenMasked` | string \| null | 形如 `前8****(长度)`；源已掩码则原样 |
| `active` | boolean | `id === activeId` |
| `lastOkAt` | string \| null | ISO；从未成功为 null |
| `lastError` | object \| null | `{code:string, message:string, at:string|null}`；message 由本地码表重建，不回显网关原文 |
| `benched` | boolean | `benchedUntil > now` |
| `benchedRemainingMs` | number | `max(0, benchedUntil - now)` |
| `wallet` | object \| null | `{avail,total,used,status}` 全 number；无缓存的旧记录为 null |

#### C-G01d `account`（本机登录 identity） [FROZEN]

来源：`lib/web-routes.js:180-204`、`lib/identity.js:summarizeIdentity`。

- 不可用：`{available:false, reason:string, checkedAt:ISO, loggedIn:false}`。
- 可用：`{available:true, loggedIn:boolean, loginType:'qq'|'wechat'|'unknown', nickname:string, openidMasked:string, hasAvatar:boolean, tokenExpiresAt:ISO|null, tokenExpiresInSec:number|null, tokenExpired:boolean|null, checkedAt:ISO}`。
- **绝不出现**明文 `openid`、`accesstoken`、`guid`；`openidMasked` 由 `maskValue` 生成。
- CDP 不可用时 `available:false` 且带 `reason`，不抛 500。

#### C-G01f `cloud` [v1.13, FROZEN]

来源：`lib/web-routes-summary.js` 的 `cloudView()` → `listAccounts()`。

| 字段 | 类型 | 说明 / 空值 |
|------|------|-------------|
| `accounts` | number | 金库里的账号总数；金库不存在为 0 |
| `usable` | number | `expired === false` 的账号数；**过期的不算可用** |
| `active` | string \| null | 当前选中的 openid；没有账号时为 null |

金库损坏（`STATE_CORRUPT`）时三个字段归零/null，并往 `warnings` 推一条 `CLOUD_ACCOUNTS_CORRUPT`，
**不**让 summary 变 500 —— 控制台的状态行靠这个字段判断「本机 gateway 不通但云端还能用」。
这个对象是投影，永不包含 `accessToken` / `refreshToken` / `guid`（T03b 钉住）。

#### C-G01e `limiter` [FROZEN]

来源：`lib/web-routes-views.js:131-154`、`lib/limiter.js:snapshot`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `active` | boolean | 当前是否有在途租约；`snapshot.active` 是计数，视图转 bool |
| `cooldownUntil` | number \| null | ms epoch；0 视为 null |
| `cooldownRemainingMs` | number | `max(0, cooldownUntil-now)`；无冷却 0 |
| `consecutiveRateLimits` | number | 连续 429 计数 |
| `today429` | number | 本地日 `daily429.count`；跨日归零 |
| `today429Date` | `YYYY-MM-DD` | 计数所属本地日 |
| `nextAllowedAt` | number \| null | ms epoch；0 视为 null |
| `minIntervalMs` | number | 快照 config 值，回退插件 config |

#### C-G02 `connection` [FROZEN]

来源：`lib/web-routes.js:276-338`。

- 无 token：`{state:'no-token', agentReady:false, checkedAt:ISO, error:null}`。
- 有 token 且 health 成功：`state` 为 `'ready'`（`agentReady:true`）或 `'agent-not-ready'`；`error` 在 ready 时 null，否则 `{code:'MARVIS_AGENT_NOT_READY', message:'agent_ready=false'}`。
- health 失败：`state` 为 `'auth'`（MarvisError AUTH）、`'unreachable'`（UNREACHABLE）或 `'unknown'`；`error:{code:string,message:string}`，message 经 `safeMessage`。
- `checkedAt` 每次请求重新生成。

#### C-G03 `wallet` [FROZEN]

来源：`lib/web-routes-views.js:63-91`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `avail` | number | 可用 token；网关字符串已转 number |
| `total` | number | 总额度 |
| `used` | number | 已用 |
| `frozen` | number | 冻结 |
| `remainingPct` | number \| null | `total>0` 时 `round(avail/total*100,2)`，否则 null |
| `estimatedDaysLeft` | number \| null | `observedDays>=2` 才计算；否则 null |
| `observedDays` | number | 用量观测天数 |
| `lowQuota` | boolean | 按 `quotaLowPct` 与 `quotaMinAvail` 判定 |
| `source` | `'live'\|'cache'` | live 读或缓存 |
| `updatedAt` | ISO string | live 为 now；cache 保留原 cachedAt |
| `stale` | boolean | cache 且 age > `quotaTtlMs`；live 恒 false |

### C-G04 `selection` 只回显、不猜测 [FROZEN]

来源：`lib/web-routes.js:151-166`。

- 无 `provider`/`model`/`reasoningEffort|effort` 任一参数：`{provider:null, model:null, reasoningEffort:null, source:'unknown'}`。
- 有任一参数：`provider` 为 sanitize 后的 query 或 null；`model` **仅当**在 `listModels` 目录中才回显，否则 null；`reasoningEffort` 为 sanitize 后的 query 或 null；`source:'query'`。
- `provider` 不校验是否为 `'marvis'`；这是 echo，不是选择真源。客户端不得把 `/summary.selection` 当“当前 DSH 选中模型”。

### C-G05 GET /marvis/snapshots [FROZEN]

来源：`lib/web-routes.js:342-353`、`lib/snapshots.js:35-94`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | true | |
| `generatedAt` / `cachedAt` | ISO string | 本次请求时刻（此路由 cacheStamp 传 now，stale=false） |
| `stale` | false | |
| `days` | number | 回显 query 的 1..90 合法值，缺省 7 |
| `source` | `'snapshots'\|'daily-migration'\|'none'` | 主文件 / 旧 daily 迁移 / 无数据 |
| `note` | string | **固定** `daily quota snapshot (not check-in)` |
| `points` | array | 升序，无补零 |
| `points[].date` | `YYYY-MM-DD` | |
| `points[].avail/total/used/frozen` | number | 缺失按 0 |
| `points[].remainingPct` | number \| null | `total>0` 时 2 位小数，否则 null |
| `points[].createdAt` | ISO string \| null | 快照写入时刻；daily 迁移用 `generatedAt` |

### C-G06 `/snapshots` 的 days 窗口与 points 窗口不一致 [TBD-EVIDENCE]

- `parseDays` 允许 1..90；`readSnapshotPoints` 内部 `span = min(30, max(1, days))`（`lib/snapshots.js:80-85`）。
- 因此 `?days=31..90` 时，响应 `days` 回显 31..90，但 `points` 只覆盖最近 30 天，**窗口语义不一致**。
- 在 V1 修复前，客户端必须按 `points` 实际日期画图，不得用 `days` 反推点数；修复后升级为 FROZEN。

### C-G07 GET /marvis/usage-days [FROZEN]

来源：`lib/web-routes.js:356-374`、`lib/usage.js:summarizeUsage`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | true | |
| `generatedAt` / `cachedAt` | ISO string | now；stale=false |
| `days` | number | 回显合法 query |
| `source` | `'usage_logs'\|'wallet_delta'\|'none'` | 汇总来源 |
| `window` | object | `{days:number, start:'YYYY-MM-DD', end:'YYYY-MM-DD'}` |
| `total` | number | **恒为 `summary.last7`（固定近 7 天）**，不是 `items` 求和，也不随 `days` 改变 |
| `items` | array | 按日升序（`summarizeUsage.days`） |
| `items[].date` | `YYYY-MM-DD` | |
| `items[].input/output/cached/total` | number | token 数 |
| `items[].source` | string | 该日来源 |
| `items[].byAgentTag` | object | `agent_tag -> number`；无 tag 用空串键 |

### C-G08 GET /marvis/models [FROZEN]

来源：`lib/web-routes-console.js:40-57`、`lib/models.js`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | true | |
| `provider` | object | `{id:'marvis', defaultModel:'default'}` |
| `contextNote` | string | 固定 `guard value, not a measured window` |
| `models` | array | 至少 1 条；`default` 恒在 |
| `models[].id` | string | `'default'` 或 `'custom:<id>'` |
| `models[].name` | string | 本地化名称 |
| `models[].description` | string \| null | |
| `models[].default` | boolean | id === `default` |
| `models[].contextWindow` | number | **49152**（guard，不是实测窗口） |
| `models[].maxTokens` | number | **8192**（advisory，不随 agent.run 下发） |

### C-G09 GET /marvis/capabilities [FROZEN]

来源：`lib/web-routes-console.js:60-110`、`lib/capabilities.js:403-421`。

- 顶层：`ok:true`、`gateway`、`coverage`、`absent`、`cachedAt`、`stale`。
- `gateway`：`{actions:number, totalActions:number, lanes:array}`；**注意 `actions` 是 lane 数（`LANE_ACTIONS.length`），不是 action 总数**；`totalActions` 才是总数。
- `coverage`：`{verified:number, observed:number, total:number, lanes:number, byRisk:{read:number,write:number,control:number}}`。
- `lanes[]`：`{lane:string, tier:'verified'|'observed', note:string, actions:string[], rows:[{action,lane,tier,risk,summary,summaryEn}], count:number, tiers:{verified:number,observed:number}, byRisk:{read,write,control}}`。
- `absent[]`：固定 4 条，顺序为 `checkin`、`points`、`account-pool`、`reasoning-effort`；每条 `{id, note, noteEn, evidence}`，`evidence` 是字符串。

### C-G10 GET /marvis/diagnostics [FROZEN]

来源：`lib/web-routes-console.js:320-369`、`lib/bin.js:523-602`。

- 顶层：`{ok:true, generatedAt, cachedAt, stale, report, checks, summary:{ok:number,warn:number,fail:number}}`。
- **顶层 `ok` 恒 true**（请求成功）；是否健康看 `report.ok` 与 `summary`。
- `report` 字段：
  - `ok:boolean`、`provider:'marvis'`、`locale:string`、`version:string`、`models:array`、`stateDir:string`
  - `limiter:{enabled,maxConcurrent,minIntervalMs,jitterMs,maxRequestsPerMinute,backoffBaseMs,backoffMaxMs,rateLimitCircuitThreshold,cooldownStepsMs,stateFile,account}`
  - `budget:{enabled,dailyTokens,failClosed,stateFile,usedTokens,remaining,date}`（**是 `remaining`，不是 `remainingTokens`**）
  - `gateway:{host,port,reachable,agentReady,authSource,maskedToken}`
  - `identity:object|null`（identity 摘要，可能含 token 过期信息，不含 token）
  - `errors:array`（`toFailure` 形状 + `where?`）
- `checks[]`：`{id:string, level:'ok'|'warn'|'fail', label:string, labelEn:string, detail:string}`；至少 8 条，失败计算报 warn，不静默丢弃。
- `report.ok` 只代表 gateway agentReady；不是七维验收结论。

### C-G11 GET /marvis/activity [FROZEN]

来源：`lib/web-routes.js:393-403`、`lib/activity.js:124-147`。

- 顶层：`{ok:boolean, total:number, limit:number, items:array, cachedAt, stale}`。
- `total` 是截断前事件总数；`limit` 是实际上限（默认 50，最大 200）。
- `items` 新到旧，最多 `limit` 条；每条至少 `{at:ISO, kind:string}`，其余字段来自 append 时的 allow-list 原语（string/number/boolean），字符串经 `scrubText`。
- `kind` 枚举：`account-add`、`account-use`、`account-remove`、`account-test`、`switch`、`account-import`、`account-export`、`redetect`、`snapshot`。
- 日志文件 `activity.jsonl` 超过 256 KiB 时只保留后半，**不是账本**；客户端不得把它当审计凭证。

### C-G12 GET /marvis/pool [FROZEN]

来源：`lib/web-routes-console.js:384-400`、`lib/pool.js`。

| 字段 | 类型 | 说明 |
|------|------|------|
| `ok` | true | |
| `policy` | object | **有效策略**（`deps.poolPolicy()` 合并 config 后），8 字段见 C-P01 |
| `file` | string \| null | `pool-policy.json` 的 **basename**；无绝对路径 |
| `activeId` | string \| null | 当前 active 账号 id |
| `accounts` | array | `describeCandidates()` 输出，见 C-P06；不含 token |
| `usable` | number | 未 benched 的数量 |
| `benched` | number | benched 的数量 |
| `cachedAt` / `stale` | | now；stale=false |

### C-G13 GET /marvis/routes [FROZEN]

来源：`lib/web-routes.js:382-389`。

- `{ok:true, prefix:'/marvis', routes:[{path:string, kind:'exact', methods:string[]}], cachedAt, stale}`。
- 纯静态：不读 deps、不读磁盘、不触网；即使 Marvis 未安装也 200。
- 顺序与 C-R01 的 `ROUTE_PATHS` 完全一致；`methods` 是数组，如 `['GET']`/`['POST']`。

---

### C-G15 GET /marvis/cloud-pool [v1.16, FROZEN]

- 返回 `{ ok: true, checkedAt: number, benched: [{ openid, until, reason }] }`。
- `until` 是 **unix 毫秒**，已过期的行不会出现（读取时就丢掉）。
- `reason` 是导致 bench 的 provider code（`MARVIS_AUTH` / `QUOTA` / `MARVIS_RATE_LIMITED` / `MARVIS_COOLDOWN`；v1.21 起还有 `MARVIS_RISK_BLOCKED`，但它只占 `benchRateLimitMs`，不是 30 分钟的 auth 窗口）。
- 数据源是 `<stateDir>/cloud-pool.json`，**不是**账号金库：金库丢了是身份丢失，这张表丢了只是多失败一次调用。
- 无 token、无 openid 全文（只可能出现 openid 本身作为键；账号行上的展示走 `maskAccount()`）。

### C-G14 GET /marvis/cloud-wallets [v1.15, FROZEN]

- 返回 `{ok:true, accounts:[...], checkedAt:number}`；每个账号是
  `{openid, tail, ok, total, used, avail, frozen, percent, status, reason}`。
- `openid` 是 vault 里的真实值（客户端用它做行 key，与 `/marvis/cloud-accounts` 一致），
  **但 token / refreshToken / cookie 一个都不出现**。
- `ok:false` 的行表示这个账号的钱包没读到（网络、过期、端点拒绝），
  `reason` 是给用户看的一句话；`total`/`used`/`avail` 这时为 0，`percent` 为 null。
- 进程级 60 秒缓存；`resetWalletCache()` 只给测试用，不对外暴露。

## 3. POST action 契约

### C-A01 通用 body / ref / 账号投影 [FROZEN]

- body 上限、JSON、CONFIG→400 见 C-R07。
- `ref` 解析：先按 `id` 精确匹配，再按 `label`；label 多义 → `MARVIS_CONFIG`；找不到 → `MARVIS_NO_ACCOUNT`（`lib/accounts.js:#resolve`）。
- 所有账号投影统一 `maskAccount`：`{id,label,host,port,tokenSource,tokenMasked}`；`tokenMasked = 前8 + "****(" + 原长度 + ")"`；**没有 `token` 字段**（`lib/web-routes-actions.js:119-128`）。
- `accounts-test-batch` 的失败 result 用 `error:<string code>`，见 C-A07；其它 action 的 `error` 是对象（shim 后）。

### C-A02 POST /marvis/pool-policy [FROZEN]

- 请求体：8 个 schema key 的任意非空子集（见 C-P01）；只读取 `normalizePolicy({})` 的 key，未知 key 忽略。
- 空 patch（一个可识别 key 都没有）→ 400 `MARVIS_CONFIG`。
- 标量类型：布尔 key 仅接受 boolean，数字 key 接受有限 number（`Number()`），范围 clamp 见 C-P02；非法类型不写、不报错，按默认/旧值。
- 成功：`{ok:true, action:'pool-policy', policy:{8字段}, file:<basename|null>}`；**返回的是写盘后重新读取的 stored policy，不是与 config 合并后的 effective policy**。
- 活动记录：`pool-policy`，字段是 patch 的标量。

### C-A03 POST /marvis/account-use [FROZEN]

- 请求体：`{ref:string}`；`ref` 必填，sanitize 后为空 → 400。
- 成功：`{ok:true, action:'account-use', accounts:masked[], activeId:string|null}`。
- 找不到/多义 → 200 域错误（信封）；不会 404。

### C-A04 POST /marvis/account-remove [FROZEN]

- 请求体：`{ref:string, force?:boolean}`；`force` 仅 `===true`。
- 删除 active 且无 force → 200 `MARVIS_CONFIG` 错误（不是 400）。
- 成功：`{ok:true, action:'account-remove', accounts:masked[], activeId:string|null}`。
- 删除后 activeId 置 null；不会自动选下一个。

### C-A05 POST /marvis/account-test [FROZEN]

- 请求体：`{ref?:string}`；缺省 active；找不到 → 200 域错误，无 account 字段。
- 成功：`{ok:true, action:'account-test', account:masked, agentReady:true, wallet:{avail,total,used}}`，并 `markOk`（清 lastError/bench）。
- 失败：**HTTP 200** `{ok:false, error:{code,message}, action, account:masked, agentReady:false}`；并 `markError`（不碰 lastOkAt）。
- 探测顺序：health → `agentReady` → wallet；`agent_ready=false` 也走失败分支。

### C-A06 POST /marvis/account-refresh [FROZEN]

- 请求体：`{ref?:string}`；缺省 active。
- 强制 `getWallet(force:true, ttlMs:0)`；成功 `markOk`，返回 `{ok:true, action, account:masked, wallet:{avail,total,used}}`。
- 失败：200 `{ok:false, error:{code,message}, action, account:masked}`；**不写 lastError**（与 account-test 的差别，必须保留）。

### C-A07 POST /marvis/accounts-test-batch [FROZEN]

- 请求体：`{refs?:string[]}`；空数组/缺省 = 全部；refs 逐个 sanitize，空串过滤。
- 目标为空 → 200 域错误 `MARVIS_NO_ACCOUNT`。
- 顺序串行探测（不是并发）；每个成功 `markOk`，失败 `markError`。
- 成功/部分成功：`{ok: passed>0, action:'accounts-test-batch', tested, passed, failed, results[], accounts:masked[]}`。
- 每个 result：
  - 成功：`{ok:true, id, label, agentReady:true, wallet:{avail,total,used}}`
  - 失败：`{ok:false, id, label, error:<string code>, message:<string>}`——**`error` 是字符串，不是对象**。
- `accounts` 是探测后的最新掩码池；不返回 activeId。

### C-A08 POST /marvis/accounts-export [FROZEN]

- 请求体：`{includeTokens?:boolean}`。**HTTP 上 `includeTokens:true` 一律 400 `MARVIS_CONFIG`**（C-A09 裁决，见下）；
  响应永远不含明文 token。
- 成功：`{ok:true, action:'accounts-export', includeTokens:false, payload:object}`。
- `payload`：`{format:'dsh-connect-marvis/accounts', version:1, exportedAt:ISO, activeLabel:string|null, accounts:array}`。
- `accounts[]`：`{label,host,port,tokenSource,lastOkAt,lastError,wallet,tokenMasked}`；不含 id/createdAt/benchedUntil。
- 明文导出只经 CLI：`accounts export --include-tokens --out <file>`（C-A09 裁决）。

### C-A09 `accounts-export includeTokens:true` 与“响应绝不含明文 token”冲突 [RESOLVED 2026-11-25]

- 原冲突：`includeTokens === true` 时 `payload.accounts[].token` 是明文，与 C-P12 的“任何响应不得含明文 token”冲突。
- **裁决（第二个选项：降级为 CLI-only）**：
  - HTTP：`POST /marvis/accounts-export` 收到 `{includeTokens:true}` → **400 `MARVIS_CONFIG`**，错误文案指明改用 CLI（`src/web-routes-actions.ts`）。
  - 客户端：明文导出按钮已删除，只剩遮罩导出（`src/client/panels/accounts-parts.tsx`）。
  - CLI：`accounts export --include-tokens --out <file>`；`--include-tokens` 无 `--out` 是用法错误（exit 2）；
    写入走同目录 staging + `rename`，文件以 0600 创建（`src/bin.ts`）。
- 因此 C-P12 的例外条款不再需要：HTTP 侧已无任何路径返回明文 token。

### C-A10 POST /marvis/accounts-import [FROZEN]

- 请求体：`{mode?:'merge'|'replace', payload:{accounts:array}}`；`payload` 缺失 → 400 CONFIG；`payload.accounts` 为空 → `MARVIS_CONFIG`（行级前抛出 → 400）。
- `mode` 仅 `"replace"` 为 replace，其它为 merge。
- 成功/部分成功：`{ok: added>0, action:'accounts-import', mode, added, skipped, failed:[{label,reason}], accounts:masked[], activeId:string|null}`。
- 行级失败不中断；无 token 的行进 `skipped` + `failed`（reason `no token in export (re-export with tokens)`）。
- replace 先清空池与 activeId，再逐行 add；中途失败可能留下部分导入，调用方必须检查 `failed`。

### C-A11 POST /marvis/accounts-redetect [FROZEN]

- 请求体：无（空 body `{}` 即可）。
- 返回：`{...detected, ok: found===true, action:'accounts-redetect', accounts:masked[], activeId:string|null}`。
- `detected` 字段：`{found:boolean, created:boolean, label?:string, accountId?:string, identity?:object, reason?:string}`；`identity` 为掩码摘要，不含 token。
- 探测失败仍 HTTP 200，`ok:false`；不要把 `found:false` 当 404。

### C-A12 未知 action 与 action 方法 [FROZEN]

- `ACTION_PATHS` 之外的 action id → 404 `{"ok":false,"error":"unknown_action","action":"<id>"}`；不返回 405。
- 每条 action 只接受 POST；GET 经 C-R03 → 405 `MARVIS_METHOD_NOT_ALLOWED`，`Allow: POST`。
- 所有 action 先过 loopback；403 文案与 C-R02 一致（经 shim 后为对象信封）。

---

## 4. Pool / 账号 / 换号契约

### C-P01 `pool-policy` 对象字段、默认值与 clamp [FROZEN]

来源：`lib/pool.js:30-68`、`lib/config.js:50-54`。

| 字段 | 类型 | 默认 | clamp / 语义 |
|------|------|------|--------------|
| `autoSwitch` | boolean | true | 总开关；false 时任何 code 都不换（等价 v0.2 AUTH-only 关闭） |
| `switchOnAuth` | boolean | true | AUTH 预检失败是否换号 |
| `switchOnQuota` | boolean | true | QUOTA/402 预检失败是否换号 |
| `switchOnRateLimit` | boolean | true | RATE_LIMITED/COOLDOWN/429 预检失败是否换号 |
| `maxSwitchesPerCall` | integer | 2 | `0..5`，`Math.trunc`；0 表示禁止换号 |
| `benchAuthMs` | integer | 1800000（30 min） | `0..86400000` |
| `benchQuotaMs` | integer | 1800000（30 min） | `0..86400000` |
| `benchRateLimitMs` | integer | 300000（5 min） | `0..86400000` |

- `normalizePolicy` 只接受上述 8 个 key；未知 key 丢弃（`lib/pool.js:60-68`）。
- 文件：`<stateDir>/pool-policy.json`，`writeState` 0600 尽力 + 原子写；文件内容含 `updatedAt`，但 **HTTP 响应不返回 `updatedAt`**。
- 文件损坏/不可读：`readPolicy` 吞错并退回默认值，不让 pool 阻断一轮调用（`lib/pool.js:82-92`）。

### C-P02 `poolPolicy()` 的有效合并规则 [FROZEN]

来源：`lib/adapter.js:403-416`。

有效值 = stored policy **与** config flags 的逻辑与：

- `autoSwitch = stored.autoSwitch && config.autoSwitch !== false`
- `switchOnAuth = stored.switchOnAuth && config.failoverOnAuth !== false`
- `switchOnQuota = stored.switchOnQuota && config.failoverOnQuota !== false`
- `switchOnRateLimit = stored.switchOnRateLimit && config.failoverOnRateLimit !== false`
- `maxSwitchesPerCall = min(stored.maxSwitchesPerCall, config.maxSwitchesPerCall ?? 2)`
- `bench*Ms` 直接取 stored（config 无对应字段）。
- 读文件异常：返回 `{...DEFAULT_POLICY, maxSwitchesPerCall: config.maxSwitchesPerCall ?? 2}`，**不**把 config 的 false 覆盖回来；这是降级，不是正常路径。

### C-P03 account 记录字段与持久化 [FROZEN]

来源：`lib/accounts.js:63-128`、`:add`。

| 字段 | 类型 | 来源/说明 |
|------|------|-----------|
| `id` | string | `acc_<12 hex>`，randomBytes(6) |
| `label` | string | 唯一；重复 add → CONFIG |
| `host` | string | 仅 `127.0.0.1` / `localhost`；小写 |
| `port` | integer | 1..65535 |
| `token` | string | 明文存放在 `accounts.json`（0600 尽力）；**任何 HTTP 响应不得带出** |
| `tokenSource` | string | `'manual'\|'import'\|...`，默认 `'manual'` |
| `createdAt` | ISO string | 创建时刻 |
| `lastOkAt` | ISO string \| null | 最近成功探测；`markError` 不碰它 |
| `lastError` | `{code,message,at}\|null` | `markError` 写；message 截 200 字符，来自 error.detail/message |
| `wallet` | `{avail,total,used,status}\|null` | `markOk` 写；数值 Number |
| `benchedUntil` | number (ms epoch) | 0 = 未 bench |

- 文件：`<stateDir>/accounts.json`，`version:1`，顶层 `{activeId, accounts[]}`；更新走 `updateState` 锁 + 原子写。
- 空状态：`activeId:null, accounts:[]`。
- 本地 host 白名单在 `add` 与 `import` 都执行；远端 gateway 不支持。

### C-P04 account 字段的响应暴露矩阵 [FROZEN]

| 上下文 | 可见字段 | 绝不出现在响应 |
|--------|----------|----------------|
| `/summary.accounts[]` | `id,label,host,port,tokenMasked,active,lastOkAt,lastError,benched,benchedRemainingMs,wallet{avail,total,used,status}` | `token`、`createdAt`、`tokenSource`、`benchedUntil`（只给 remaining） |
| Actions `account` / `accounts[]` | `id,label,host,port,tokenSource,tokenMasked` | `token`、`createdAt`、`lastOkAt`、`lastError`、`wallet` |
| `/pool.accounts[]` | `id,label,active,benched,benchedUntil,benchedReason,lastOkAt,lastError,wallet` | `token`、`tokenMasked`、`host`、`port`、`tokenSource`、`createdAt` |
| `accounts-export` includeTokens=false | `label,host,port,tokenSource,lastOkAt,lastError,wallet,tokenMasked` | `token`、`id`、`createdAt`、`benchedUntil` |
| `accounts-export` includeTokens=true | —（HTTP 400，不出现在任何响应里；见 C-A09 裁决） | — |
| `/activity` | allow-list 原语，`scrubText` 后 | 任何 token/openid/UUID 原文 |

- `lastError.message` 在 `/summary` 由本地码表重建；Actions 的 `maskAccount` 不带 lastError，因此不会回显网关原文。
- `openid` 只在 identity 摘要中以 `openidMasked` 出现；`accounts` 不含 openid。

### C-P05 `describeCandidates()` 输出 [FROZEN]

来源：`lib/pool.js:133-150`。

数组，每项：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | |
| `label` | string | |
| `active` | boolean | 调用方先给行加 active 再传入 |
| `benched` | boolean | `benchedUntil > now` |
| `benchedUntil` | number \| null | 未 bench 为 null；bench 为 ms epoch |
| `benchedReason` | string \| null | bench 时取 `lastError.code`，否则 null |
| `lastOkAt` | string \| null | |
| `lastError` | object \| null | 原样（可能含网关码表 message） |
| `wallet` | object \| null | |

- 不含 `host/port/token/tokenMasked/createdAt`；`usable`/`benched` 计数由路由基于此数组计算。

### C-P06 换号触发码映射 [FROZEN]

来源：`lib/pool.js:switchableOn`、`lib/adapter.js:217-242`、`lib/errors.js:codeForStatus/fromGatewayError`。

| 触发 | 归一 code | 是否换号（预检期） | 备注 |
|------|-----------|--------------------|------|
| 401 / 403 | `MARVIS_AUTH` | 是，若 `switchOnAuth` | 凭据失效；bench 30 min |
| 403 + `4100404` | **`MARVIS_RISK_BLOCKED`**（v1.21 起；之前误归 `MARVIS_AUTH`） | **否，永不** | 服务端风控采样，与账号无关；bench 走 `benchRateLimitMs`（默认 5 min），并触发进程内退避 30s→60s→120s→300s |
| 402 | `QUOTA` | 是，若 `switchOnQuota` | 额度不足；bench 30 min |
| 429 / “rate limit/too many” | `MARVIS_RATE_LIMITED` 或 `MARVIS_COOLDOWN` | 是，若 `switchOnRateLimit` | bench 5 min；本地熔断也归此 |
| 502 | 目标 `MARVIS_GATEWAY_ERROR`（status 502） | **目标：是**，若 `switchOnRateLimit`（与 429 同开关；实现缺口见 C-P08） | **当前源码不会换，见 C-P08** |
| 400 | `MARVIS_GATEWAY_ERROR` | 否 | 请求形状错误，换号无意义 |
| 排队 6020/6021/6022 | `MARVIS_GATEWAY_ERROR`（无专门分类） | 否 | 当前源码无 queue 分支 |
| 渠道拒绝 | `MARVIS_GATEWAY_ERROR`/`MARVIS_RUN_ERROR` | 否 | 不换号 |
| 首帧正文之后任何错误 | 任意 | **绝不换** | 见 C-P07 |

### C-P07 首帧不换号不变式 [FROZEN]

- 换号只允许发生在**预检期**：health、quota、connect 三处，且在发出 `agent.run` 帧之前（`lib/adapter.js:213-242`）。
- 一旦 `gateway.request('agent.run', ...)` 已发出、或已收到任何 AG-UI 帧，后续错误（RUN_ERROR、超时、socket close、429 流内错误）**只报错，不换号**；`catch` 块不调用 `rotateAccount`（`lib/adapter.js:330-352`）。
- 轮换次数上限 `maxSwitchesPerCall`（默认 2），每次失败先 `bench` 再 `pickNext`；没有下一个可用账号时抛**原始错误**，不抛“池为空”覆盖根因（`lib/adapter.js:rotateAccount`）。
- 轮换后必须把新账号设为 active（`store.use`），下一轮从它开始。

### C-P08 502 换号：目标契约与源码缺口 [TBD-EVIDENCE]

- 目标：502 在预检 connect/health 阶段应可换号，且遵守 C-P06/C-P07 的开关与首帧不变式。
- 当前源码缺口：`codeForStatus(502)` → `MARVIS_GATEWAY_ERROR`；`switchableOn` 对 `GATEWAY_ERROR` 返回 false；`gateway.connect()` 在轮换循环**之后**，connect 失败不会进入 `rotateAccount`。因此当前实现**不会**因 502 换号。
- V1/V2 实现必须新增“预检 connect 失败可换号”的路径（或把 connect 移入预检循环），并补一条真实/模拟证据；在此之前，任何“502 换号已支持”的声明都是假的。

### C-P09 真实 429 / 402 的网关形状 [TBD-EVIDENCE]

- 目前 429/402 的真实 `ack.data.error`/HTTP 形状**从未观测到**；本文的映射来自 workbuddy 经验与错误码表，不是 Marvis 实测。
- 实现方不得在测试中把“手写 429 帧”当真实 429 证据；至少需要一次真实触发或明确记录“未观测到，映射为推断”。
- 在该证据补齐前，`switchOnRateLimit` 的端到端行为标 TBD；单测可覆盖归一化逻辑，但不能宣称“真机 429 换号已验证”。

### C-P10 额度与 bench 的持久化 [FROZEN]

- `benchedUntil = now + benchMsFor(code, policy)`；`benchMsFor`：QUOTA → `benchQuotaMs`；RATE_LIMITED/COOLDOWN → `benchRateLimitMs`；其余（含 AUTH）→ `benchAuthMs`（`lib/pool.js:111-120`）。
- `bench` 只写 `benchedUntil`，不清 token、不改 activeId；`markOk` 会清 `lastError` 与 `benchedUntil`。
- 轮换选择排除 `excludeIds` 与 `benchedUntil > now`；已被 bench 的 active 也不会被 `resolveCredential` 复用（`lib/adapter.js:366-381`）。

### C-P11 policy 文件不得含 token [FROZEN]

- `pool-policy.json` 只有 8 字段 + `updatedAt`；`writePolicy` 不合并任意对象，未知 key 丢弃。
- `accounts.json` 才有 token；两者不得混写。客户端/日志/证据不得把 `accounts.json` 原文复制到 artifacts。

### C-P12 凭据与日志红线 [FROZEN]

- 任何 HTTP 响应、`/activity`、`/diagnostics.report`、CLI stdout 都不得出现明文 token 或明文 openid；只允许 `tokenMasked` / `openidMasked` / `maskedToken`。
- C-A09 已裁决（2026-11-25）：HTTP 上 `includeTokens:true` 返回 400，明文导出只经 CLI `accounts export --include-tokens --out`。**因此本红线没有例外。**
- `accounts.json` 的 0600 是 best-effort（Windows 上 mode 位不保证）；安全验收必须用“响应/日志无明文”作为判据，而不是只看文件 mode。

---

## 5. Client props / slot 契约

### C-C01 package.json 的 `dsh.client` 声明 [FROZEN]

来源：`package.json:24-32`（v0.5.1 实际文件）。

```json
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },
  "client": {
    "platform": "web",
    "inject": [
      "@deepseek-ai/dsh-client-ui-settings",
      "@deepseek-ai/dsh-client-ui-conversation"
    ]
  }
}
```

- `platform` 必须是字符串 `"web"`；其它值会静默不加载（没有 404 提示）。
- `dsh.client.inject` 是可选 `string[]`，只表达加载顺序，不是“包存在断言”；真正会报错的是 client `require()` 了不存在的模块。
- `exports["./client"]` 必须是字符串或 `{default:string}`；缺失会抛 `declares dsh.client but exports no "./client" bundle`，可能拖垮整个 profile 的启动。

### C-C02 `exports` 与构建产物 [FROZEN]

来源：`package.json:42-50`。

- 必须包含 `"./client": "./lib/client.js"`；同时保留 `"."`、`"./cordis.patch.yml"`、`"./locale/*.json"`、`"./package.json"`。
- `type:"module"`；Node 入口 `lib/index.js`；bin `lib/bin.js`；client 产物 `lib/client.js`。
- Node 入口与 bin 不得静态 import 宿主 peer（tsdown `neverBundle` + 动态 `import()`）；client 的 `react`/`react-dom` 必须 external，否则 `process is not defined`。

### C-C03 客户端 bundle 的 URL 形状 [FROZEN]

来源：`evidence/FACTS-UI.md:109-129`（实测）。

- 真实投递 URL 是 combo：`/plugins/??<pkg>/client.js&rev=<rev>`；多包时 `__DSH_BOOT__.batches[].url` 形如 `plugins/??@a/client.js,@b/client.js,...,dsh-connect-marvis/client.js&rev=<batchRev>`。
- **`/plugins/dsh-connect-marvis/client.js` 恒 404 是正常现象**，不是“未安装”。健康判据：从 `__DSH_BOOT__` 找本包 entry，取其 `url`（相对文档）→ 200 且 body 含包标识；或 `GET /plugins/??dsh-connect-marvis/client.js&rev=<entry.rev>`。
- 不得把单包 404 写进验收失败；也不得用 `/plugins/<pkg>/client.js` 200 当唯一成功条件。

### C-C04 模块 wrapper 形状 [FROZEN]

来源：`lib/client.js:13-26`。

```js
window.__ModuleLoader__.load({
  id: 'dsh-connect-marvis',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react')
    // ...
    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
```

- `id` 必须与 `package.json.name` 完全一致（`dsh-connect-marvis`）；否则 client-modules 的 entry 对不上。
- 工厂**无副作用**：不在 factory 顶层 fetch、setInterval、addEventListener、改 DOM。
- 只 require 宿主提供且已确认存在的模块：`react`、`react-dom`（可用时）；不要 require 未 external 的第三方。

### C-C05 `inject`、`apply` 与清理 [FROZEN]

- 模块导出 `exports.inject = ['slots']`；这是服务依赖，不是 slot 列表。
- `apply(ctx)` 内：
  - `hostLocale = readLocaleService(ctx)`，失败 null，回退 `document.documentElement.lang`/`navigator.language`；
  - `installStyles()` 幂等（按 `STYLE_ID` 删除旧节点再建）；
  - 每个 slot 注册用 `ctx.slots.inject(slotName, () => ctx.slots.register(spec, Component))`，**包 try/catch**，注册失败不拖垮其它 slot；
  - 所有 disposer 收进数组；`ctx.effect(() => disposeAll)` 返回清理函数；`disposeAll` 逆序调用并移除 style。
- 不允许替换应用根、追加第二个 app、或把组件挂到 `document.body` 之外的全局层（浮层除外，见 C-C17）。

### C-C06 `ctx.slots.register` 的 name/id 语义 [FROZEN]

来源：`evidence/FACTS-UI.md:333-344`（实测）。

- `name` 必须是**真实槽位键**（如 `settings.section`、`conversation.input.right`、`conversation.input.model.label`），不是组件名。
- `id` 是本贡献在该 slot 内的身份；同一 slot 内应唯一。
- 写错 `name` 会在 console 报 `Error: slot "<name>" is not declared ...`，**不中断加载**；因此验收必须断言 `Runtime.exceptionThrown == 0`，不能只看页面是否“有东西”。
- `label` 是函数（settings.section 必需）；`order` 是数字（list 槽用）；single 槽用 `priority`，没有 `order`/`label`。

### C-C07 `settings.section` 贡献 [FROZEN]

来源：`lib/client.js:1890-1911`、`evidence/FACTS-UI.md:346-352`。

注册 spec：

```js
ctx.slots.register({
  name: 'settings.section',
  id: 'dsh-connect-marvis',
  order: 34,
  label: () => copy().nav,          // 'Marvis'
  inject: () => ({ copy: copy(), surface: 'settings' })
}, SettingsPage)
```

- `order:34`（基线值；workbuddy 是 35，不冲突）。`section` 与 `icon` 用**同一个 id** 关联。
- 本机 DSH Web 0.2.2-rc.5 的设置是居中模态、导航**竖排在左**；本项应出现在该竖排导航中，点击后正文显示 `SettingsPage`。
- **不存在**用户截图里的横向插件图标条；U1 验收只按竖排导航，不要求横向条。
- `label` 必须是本地化函数，zh 返回 `Marvis`，en 返回 `Marvis`（专名不译）。

### C-C08 `settings.section.icon` 贡献 [FROZEN]

- 注册 spec：`{ name:'settings.section.icon', id:'dsh-connect-marvis' }`；无 `order`、无 `label`、无 `inject`。
- 组件无 props，渲染 16×16 内联 SVG，`data-dsh-ui="marvis-icon"`，颜色用 `currentColor` / 宿主主题 token。
- icon 注册失败不得阻止 section 注册；两者独立 try/catch。

### C-C09 `conversation.input.right` 胶囊 [FROZEN]

来源：`lib/client.js:1915`、`:1714-1758`、`evidence/FACTS-UI.md:351`。

注册 spec：

```js
{ name: 'conversation.input.right',
  id: 'dsh-connect-marvis-pill',
  order: 4 }
```

- 该 slot 是 **list**，组件以**空 props** 渲染：`renderSlot(slot, {})`；胶囊不得从 props 读 provider/model。
- 位置：输入框卡片右下、推理强度（如 `High`）左边；实测可渲染。
- 胶囊文本：`MB · <full grouped avail>`；余额未知显示 `MB · —`；`<5%` 或 `lowQuota` 用宿主主题警示色。
- 只有当前会话选中的 provider 是 `marvis` 时显示；非 marvis 返回 null（list 槽可安全缺席）。
- 点击打开锚定面板；面板只在打开时拉明细，5 分钟刷新；失败保留上次数值，不显示 0/空白（见 C-C16）。

### C-C10 `conversation.input.model.label` 注册 [FROZEN]

来源：`lib/client.js:1917`、`evidence/FACTS-UI.md:354-380`。

```js
{ name: 'conversation.input.model.label',
  id: 'dsh-connect-marvis-model-label',
  priority: -1 }
```

- 这是 **single 替换槽**；没有 `order`、没有 `label`。注册后宿主自己的“模型名 + 推理强度”整格不再渲染，由本组件全权负责。
- `priority:-1` 低于宿主默认 0（single 槽 lowest 生效），用于主动接管该格；不得改成正值，否则本插件不显示。
- 组件对**每个 provider 行**都会被调用（trigger、menu、每个 option），不是只对 marvis。

### C-C11 `model.label` owner props 精确形状 [FROZEN]

来源：`evidence/FACTS-UI.md:354-380`（实测原值）。

```json
{
  "sessionId": "session-…",
  "inputActions": {},
  "provider": { "id": "deepseek-official", "name": "DeepSeek" },
  "model": {
    "id": "deepseek-flash",
    "name": "DeepSeek-V4.1-Flash",
    "reasoning": {
      "efforts": [{"id":"off","name":"Off"},{"id":"low","name":"Low"},{"id":"high","name":"High"},{"id":"max","name":"Max"}],
      "defaultEffort": "high"
    }
  },
  "placement": "trigger",
  "selected": true
}
```

- 属主判断：`props.provider` 是**对象**，必须用 `props.provider.id === 'marvis'`；写成 `props.provider === 'marvis'` 永远不匹配。
- `placement` 取值 `'trigger' | 'menu' | 'option'`；`selected` 仅 trigger/menu 的当前值可能为 true；option 行也可能是 false。
- 不保证有 `reasoning`；没有时不得伪造强度。
- 不传 URL/凭据；不得在组件里 fetch、计时器、改 store。

### C-C12 `model.label` 的渲染与“禁止 null” [FROZEN]

来源：`lib/client.js:617-624`、`evidence/FACTS-UI.md:412-446`（三态实验，已跑完）。

- 本插件行（`provider.id === 'marvis'`）：
  - 恒渲染 `Marvis · <model.name>`（`model.name` 缺失回退 `Marvis`）；**不渲染推理强度**：Marvis gateway 没有 effort 字段，源码 `labelText` 也从不读 `model.reasoning`；不得把别家 effort 元数据搬到 Marvis 行，也不得伪造 low/medium/high/max。
  - 若未来能力目录提供真实 Marvis effort，先改 C-C14 并升版，再显示。
  - 加 `data-dsh-ui="marvis-model-label"` 供验收定位。
- 非 marvis 行：
  - **禁止 `return null`**；必须渲染宿主等效的 `model.name`；badge 是 C-C13 的 TBD 目标（当前 `labelText` 只回 `model.name`，未渲染 badge），在 C-C13 升为 FROZEN 前不得宣称“badge 已对齐”。
  - 目的：注册本槽后宿主 fallback 不再出现；返回 null 会让别人的模型名整块消失（三态实验 `null` 列已证伪）。
  - 验收判据：不注册本槽（off）与注册且走宿主等效（paint）两种状态下，输入框右侧文字数组**逐项全等**；截图不能替代 DOM 文本。
- 不得用“C 要求 null”作为辩解；U4 已定稿 host-fallback，null 选项删除。

### C-C13 非 marvis 行的 badge 等价 [TBD-EVIDENCE]

- 目标：`model.badge` 存在时，必须按宿主 fallback 的位置（trigger 在名称前、menu 在名称后）渲染同一 badge 内容；不重新解释、不改写 badge 数据。
- 当前源码 `labelText` 只返回 `model.name`，**未渲染 `model.badge`**（`lib/client.js:617-624`）；三态实验的 off/paint 文字相等也未覆盖 badge 存在的情况。
- 必须有至少一张带 badge 的 provider 行对比（off vs paint 的 DOM 结构/文字）才能升级为 FROZEN；在此之前，客户端实现可以按目标写，但验收只能标 TBD。

### C-C14 模型强度来源 [FROZEN]

- `props.model.reasoning.defaultEffort`（以及 `efforts[].id`）是宿主给**有真实 effort 的 provider** 的元数据；Marvis gateway 没有 effort 字段，本插件 `ModelLabel` 当前不显示任何强度。
- 若未来 V2 要为 Marvis 显示强度，只能在该模型目录确实带真实 `reasoning.defaultEffort` 时显示；且必须先升版本契约（C-C12），不得从 `/summary.selection`、URL、config 或猜测生成。
- 合法 id 以 `model.reasoning.efforts[].id` 为准；未知 id 不显示，回退模型名。
- `conversation.input.right` 拿不到 props，胶囊不得自己显示强度；它也不应显示 Marvis 强度（当前无数据）。

### C-C15 选择态侧信道（capsule 如何知道 provider） [FROZEN]

来源：`lib/client.js:490-530`、`:1714-1725`。

- `conversation.input.right` 空 props，不能直接知道当前 provider。
- `conversation.input.model.label` 每次渲染会被各 provider 行调用；本插件在**渲染期**记录 `selected === true` 行的 `provider.id`、`model.name`、`reasoningEffort` 到模块变量，并通知订阅者。
- `Pill` 通过订阅该变量决定是否显示；只有 `provider.id === 'marvis'` 才显示。
- 这是唯一允许的“渲染期副作用”：只写模块变量、只调度订阅者，不得 setState、fetch、计时器。
- 刷新期间目录项保留时 slot 仍会被调用；selection 可能短暂为 null；胶囊应隐藏而非报错。

### C-C16 胶囊面板与刷新 [FROZEN]

- 胶囊点击：记录按钮 `getBoundingClientRect()`，面板 `position:fixed`，`top = rect.bottom + 6`，`right = max(8, innerWidth - rect.right)`。
- 面板必须 `createPortal(..., document.body)`；`conversation.input.*` 的 composer 是 fixed 后代 containing block，直接渲染会被裁剪（`evidence/FACTS-UI.md:244-246`）。
- 拉取：打开时立即 `/marvis/summary`（`fresh=1`），之后每 5 分钟一次；关闭即停。
- 失败保留上次数据并显示轻量错误条；不得把余额归零或整块消失。
- 面板内显示 U2 六项：额度/百分比、预算、预估天数、账号池、限流/冷却、模型+强度；模型/强度取 C-C15 的 selection，不取 `/summary.selection`。

### C-C17 `conversation.composer.dock` [TBD-EVIDENCE]

- v0.5.1 **没有注册**该 slot；没有本机 props 实测、没有 owner 文档原值。
- 若 V2 需要把面板挂到 composer dock：必须先取 `@deepseek-ai/dsh-client-ui-conversation` 的 slots 声明与真实渲染 props，再决定注册 spec；`fixed` 浮层同样必须 `createPortal(document.body)`。
- 在该证据补齐前，不得把 composer.dock 写进“已实测四槽”或验收通过项；它不在本契约的 FROZEN 范围。

### C-C18 五个面板与 tab [FROZEN]

来源：`lib/client.js:1539-1545`。

- tab 顺序固定：`overview`（总览）、`accounts`（账号池）、`models`（模型）、`capabilities`（能力）、`diagnostics`（诊断）。
- 数据源：
  - Overview：`/marvis/summary` 的 wallet/budget/limiter/account/connection + selection；
  - Accounts：`/marvis/pool` + `/marvis/activity` + 9 个 action；
  - Models：`/marvis/models`；
  - Capabilities：`/marvis/capabilities`；
  - Diagnostics：`/marvis/diagnostics`。
- 刷新按钮/首次打开拉取；失败保留旧值；action 结果就地显示，不整页报错。
- 面板是设置页正文，不是第二个 app；不得替换宿主根。

### C-C19 “签到式快照”真实语义 [FROZEN]

- 唯一允许的名称：**每日额度快照（非签到）** / `daily quota snapshot (not check-in)`。
- `/marvis/snapshots.note` 固定 `daily quota snapshot (not check-in)`；UI 必须显示等价中文，不得使用“签到”“领取”“积分到账”等词。
- Marvis 无签到/积分接口；禁止在前端伪造签到按钮、进度条、连续天数或“今日已签到”。
- 快照只记录 `avail/total/used/frozen/remainingPct/date/createdAt`，一天一条，同日重复请求不重写（`lib/snapshots.js:recordSnapshot`）。

### C-C20 文案、locale 与零运行时依赖 [FROZEN]

- 客户端所有可见文案走内联 zh/en 字典；locale 解析顺序：宿主 locale service → `document.documentElement.lang` → `navigator.language` → `en`；`zh*` 归 zh，其余 en。
- 不得 require 服务端 `lib/i18n.js`（无 fs）；`locale/*.json` 是服务端/打包共用字典，客户端内联同 key 集。
- 客户端不新增运行时第三方依赖；图表只用 SVG/div；样式只用宿主 `--dsw-*` 主题 token。
- 不得在 client 里读 `accounts.json` 或任何文件；所有数据走 `/marvis/*` 路由。

---

## 6. TBD-EVIDENCE 汇总

以下条目在本文中**不是** FROZEN；席位不得把它们当稳定接口，也不得在验收中宣称已验证。

| ID | 缺什么证据 | 影响 | 升级条件 |
|----|------------|------|----------|
| C-G06 | `/snapshots` 的 `days` 允许 1..90，但 points 只覆盖最近 30 天 | 图表窗口与回显不一致 | 统一 clamp 或改契约后复跑 |
| ~~C-A09~~ | ~~`accounts-export includeTokens:true` 返回明文 token~~ | 已关闭 | **已裁决 2026-11-25**：HTTP 400 + 客户端按钮删除 + CLI `--include-tokens --out`，见 C-A09 |
| C-P08 | 502 预检换号当前源码不支持 | 目标映射无法落地 | 实现 connect 预检轮换 + 模拟/真机证据 |
| C-P09 | 真实 429/402 的网关形状未观测 | 换号触发可能是推断 | 真机触发或明确标注“未观测” |
| C-C13 | 非 marvis 行的 `model.badge` 未实现/未对比 | off/paint 只覆盖纯文字 | 带 badge 的 provider 行 off/paint DOM 对比 |
| C-C17 | `conversation.composer.dock` 无注册、无 props 实测 | 不能声称“四槽全实测” | 取 slot 声明 + 真机 props + 渲染 |

---

## 7. 契约变更流程

1. 任何席位发现契约不够用（字段缺失、类型不符、真实响应与本文冲突），**不得直接改别人的文件**，也不得在代码里私自加字段。
2. 在 `docs/CONTRACTS-V2.md` 提一条变更请求：契约 ID、现状、证据（文件:行号或可复跑命令/截图）、期望改动、影响面（路由/客户端/pool/测试）。
3. 由 A（契约 owner）裁决：接受则改本文并升版；拒绝则说明理由。跨席位争议交 lead，再交用户。
4. 变更必须同时更新：本文对应条目状态、受影响的测试断言、验收证据路径；三者缺一不得合并。
5. 任何 `[TBD-EVIDENCE]` 升级为 `[FROZEN]`，必须附可复跑证据；口头/记忆/“应该”不算。
6. 已 FROZEN 的字段名、路由路径、状态码、槽位 name 不得改名；只能追加可选字段（客户端必须容忍未知字段）。

---

## 8. 来源索引

- 路由与 schema：`lib/web-routes.js`、`lib/web-routes-views.js`、`lib/web-routes-console.js`、`lib/web-routes-actions.js`、`lib/web-routes-util.js`。
- 账号/pool：`lib/accounts.js`、`lib/pool.js`、`lib/adapter.js`、`lib/config.js`、`lib/errors.js`。
- 快照/用量：`lib/snapshots.js`、`lib/usage.js`、`lib/activity.js`。
- 客户端：`lib/client.js`、`package.json`、`evidence/FACTS-UI.md`（§L/§N 实测）。
- 基线：`H:/DeepSeek Harness/.study/marvis-v051`，`HEAD e69ec9d`，v0.5.1。

CONTRACTS_OK 54330

### C-P13 云端节流：先排队，再发请求（v1.24）

| 项 | 值 |
| --- | --- |
| 位置 | `src/cloud-pace.ts`，由 `src/index.ts` 注入 `CloudAdapter` 的 `pace` 选项 |
| 顺序 | 内存冷却门 → 预算 → 凭据 → **节流** → 换号循环 → HTTP |
| 默认 | 2000ms 间隔 / 600ms 抖动 / 每分钟 12 次 / 开启 |
| 可取消 | 等待期间 abort → `CODES.ABORTED`，代价为零字节 |
| 状态 | `cloud-pace.json`，跨重启保存 `nextAllowedAt`；损坏时隔离为 `.corrupt-<ts>` 后重建 |
| 不变量 | 预算拒绝的回合不消耗配额；同一进程内并发请求串行通过闸 |

### C-P14 风控窗口：记录发生过什么，不决定能不能发（v1.24）

| 项 | 值 |
| --- | --- |
| 位置 | `src/risk-log.ts`，由适配器的 `onRiskBlock` / `onRiskClear` 驱动 |
| 状态 | `risk-log.json`：`{startedAt, lastAt, endedAt, count}` 单窗口 |
| 写入 | 首次 4100404 开窗；窗口内重复只累加；首次成功后闭合 |
| 读取 | 诊断页 `cloud.riskHistory`（闭合 = ok / 开着 = warn），7 天后不再展示 |
| 不变量 | 健康回合不写盘（`noteRiskRecovered` 先读后判）；冷却本身仍然只在内存里 |
