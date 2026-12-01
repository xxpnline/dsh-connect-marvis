# CONSOLE · Marvis 设置页控制台（v0.4，v0.8 加云端账号，v0.9 加登录体检，v1.1 加扫码登录）

这份文档回答三件事：四个 tab 各展示什么、数据来自哪条路由；十八个写动作（账号池 8 + 池策略 1 + 云端账号 9）的语义、请求体与状态码；以及为什么这里没有签到和积分。

> **v1.0.0 起还有两个对话侧座位**（不在设置页）：`conversation.composer.dock` 的 `Marvis · N 个账号` 一行，
> 以及 `conversation.input.model.options` 的模型菜单账号入口。两者都只在 `marvis` / `marvis-cloud` provider
> 下渲染，读的是同一条 `/marvis/cloud-accounts`；切号走 `cloud-select`，体检走 `cloud-check`。
> 输入框胶囊点开后的面板底部也是同一张账号表（`MailboxBody`）。

给两种人看：照着用的人，和照着审的人。每条断言都能在下面几个文件里 grep 到。

| 事实来源 | 本文引用的部分 |
| --- | --- |
| `lib/web-routes.js` | `ROUTE_PATHS`、`guard()`、信封与状态码政策 |
| `lib/web-routes-actions.js` | HTTP shell：loopback/方法门、体上限、状态码策略、`ACTION_PATHS`、`readBody()` |
| `lib/account-actions.js` | 每个动作做什么：十个 handler + `ACTION_HANDLERS` 调度表、`maskAccount()`、失败信封 |
| `lib/web-routes-cloud.js` | 云端账号的九个写动作（含 `cloud-check` 与三条 `cloud-qr-*`）、`readJsonBody()`（16 KiB 上限） |
| `lib/web-routes-console.js` | models / capabilities / diagnostics payload、`ABSENT_CAPABILITIES` |
| `lib/capabilities.js` | 7 条 lane、31 + 2 条 action 的 tier 与 risk |
| `lib/client.js` | 四个 tab 的取数与渲染、活动记录 |

行号核对于 2026-11-23 19:05。`web-routes.js` 与 `web-routes-actions.js` 已稳定，`client.js` 仍在被并行改动，行号漂了就按函数名 grep。

## 1. 四个 tab：看到什么，来自哪里

tab 列表是 `client.js` 的 `TABS`（v1.15 起四个：总览 / 模型 / 云端账号 / 诊断），中文标题在 `COPY`。
取数**全局一次**：`readAll()` 用 `Promise.allSettled` 同时打九个 GET，任一条失败只让对应 tab 空着：

```
/marvis/summary?fresh=0   /marvis/snapshots?days=7   /marvis/usage-days?days=7
/marvis/models            /marvis/capabilities      /marvis/diagnostics
/marvis/activity?limit=20 /marvis/cloud-accounts    /marvis/cloud-wallets
```

轮询周期 `REFRESH_MS = 5 * 60 * 1000`（`src/client/types.ts`），失败时保留上一份数据
（`useMarvisData`），顶部刷新按钮立即重取。

| tab | 标题 | 展示 | 数据 |
| --- | --- | --- | --- |
| `overview` | 总览 | 5 张卡：`cloud`/`credits`/`today`/`health`/`model`，下方每日用量趋势 | summary、usage-days、cloud-accounts、cloud-wallets |
| `models` | 模型 | `marvis-cloud` 的 7 个 slot（上下文/输出上限/vision/routedTo/inputModalities）、默认标记、推理强度缺失说明。**v1.15 起本机 gateway 段不再渲染**，`/marvis/models` 仍是同一条读 | models |
| `cloud` | 云端账号 | 顶部「当前使用 <尾号>」+ 每账号一行（积分/到期/状态徽标/换号·重登·改名·删除）+ 加账号（导入/扫码）+ 活动记录（筛选/翻页/导出） | summary、cloud-accounts、cloud-wallets、cloud-pool、activity、9 个 cloud-* POST |
| `diagnostics` | 诊断 | `report` 段：连接、状态、限流（仅 gateway 模式）、预算、出票组件、错误；标题行「复制诊断信息」 | diagnostics |

> 账号池 / 能力这两个 tab 在 v1.15 从 UI 下线（模块与路由都还在，只是没有入口）。`TABS` 见
> `src/client/shell.tsx`，`DASHBOARD_READS` 见 `src/client/data.ts`。

- **overview**（`OverviewTab`，:957）：`balance` 显示 `wallet.avail` 与 `remainingPct` 进度条；`today` 是 `budget.usedTokens`，提示里给 `remainingTokens` 与 `over`；`days` 是 `estimatedDaysLeft`，`observedDays < 2` 时 hint 只显示"观测不足 (n/2)"；`rate` 是 `limiter.today429`；`model` 显示 `selection.model`。
- **accounts**（`AccountsTab`，:1088）分三段。账号池：每行 checkbox、label、active/benched 徽章、`lastOkAt` 相对时间、余额进度条、`tokenMasked`、`lastError.code`，按钮是切换（仅非 active）/测试/刷新额度/移除；顶部有全选、全不选、批量测试（`{refs}`）、重新探测。导入导出：导出按钮（`includeTokens:false`，永远只给掩码）、merge/replace 下拉、文件选择后 `FileReader` 读 JSON 并 POST。**含 token 的导出已从 UI 移除**（C-A09 裁决）：需要明文备份时走 CLI `dsh-connect-marvis accounts export --include-tokens --out <file>`，文件以 0600 写入。活动记录：`activity.items` 每条渲染 `kind`、时间、`label`/`passed/tested`/`+added`/`code`/`reason`。空池时只显示 `addViaCli` 的 CLI 命令与"重新探测"。
- **models**（`ModelsTab`，:1344）：`models[]` 的 name、默认徽章、id、最大上下文、最大输出，附"上限是保护值，不是实测窗口"，以及"推理强度：Marvis 未提供"。
- **capabilities**（`CapabilitiesTab`，:1371）：`gateway.lanes` 每条一个 Section，标题 `${lane.lane} · ${lane.actions.length}`；末尾 `absent` 只渲染 `id` 与 `note`。
- **cloud**（`CloudPanel`，v0.8）：调用 `GET /marvis/cloud-accounts` 拿 vault 的**掩码投影**（`label`/`tail`/`loginType`/`expiresAt`/`active`/`expired`），从不把 token 放进 React state；三条入口依次是「导入桌面端登录态」(`POST /marvis/cloud-import`)、「QQ/微信扫码」(`GET /marvis/cloud-authorize?type=QC|WX` 拿到授权页 URL 后 `window.open`)、「粘贴回调 URL」(`POST /marvis/cloud-login` 带 `{callback,loginType,state}`）。每行三个动作：设为当前 / 重命名 / 移除。
- **diagnostics**（`DiagnosticsTab`，:1403）：只读 `payload.report`：`gateway` 的 host/port/reachable/agentReady/authSource/maskedToken、`version`/`stateDir`/`models.length`、`limiter`、`budget`、`errors[]` 与 `checkedAt`。

## 2. 三十一条路由

前缀 `WEB_ROUTE_PREFIX = '/marvis'`（`web-routes.js:51`），路由表 `ROUTE_PATHS`（:60）。v0.4 收口时从 12 条扩到 16 条：新加的 4 个 `accounts-*` 与 `activity` 都是追加在表尾，表头注释说明"只能追加，T44 断言索引"。v0.5 追加 `pool` 与 `pool-policy`；v0.8 追加 7 条 `cloud-*`（2 GET + 5 POST）；v0.9 追加第 8 条 `cloud-check`（POST，登录体检 + 顺带续期）；v1.1 追加三条 `cloud-qr-*`（POST，控制台自己开一个一次性浏览器把二维码画出来并读回调）；v1.3 追加 `capability-lane`（POST，折叠一组能力表的显示）；v1.4 没加路由，只给 `capability-lane` 加了「整集写入」的请求形态。**v1.10 删掉了这条路由**（见下「v1.10 变更摘要」），路由回到 29 条。v1.15 追加第 30 条 `cloud-wallets`（GET，逐账号积分）；v1.16 追加第 31 条 `cloud-pool`（GET，换号 bench 表）。

| # | 方法 | 路径 | 用途 |
| --- | --- | --- | --- |
| 1 | GET | `/marvis/summary` | 身份、钱包、预算、限流、选型、连接 |
| 2 | GET | `/marvis/snapshots` | 历史额度点 |
| 3 | GET | `/marvis/usage-days` | 近 N 天用量 |
| 4 | GET | `/marvis/models` | 模型与上下文上限 |
| 5 | GET | `/marvis/capabilities` | lane、coverage、absent |
| 6 | GET | `/marvis/diagnostics` | report + checks（含 `hint`/`hintEn`）+ summary |
| 7 | POST | `/marvis/account-use` | 切换 active |
| 8 | POST | `/marvis/account-remove` | 移除条目 |
| 9 | POST | `/marvis/account-test` | 单账号健康检查 |
| 10 | POST | `/marvis/account-refresh` | 强制刷新额度 |
| 11 | POST | `/marvis/accounts-test-batch` | 批量健康检查 |
| 12 | POST | `/marvis/accounts-export` | 导出账号池 JSON |
| 13 | POST | `/marvis/accounts-import` | 导入账号池 JSON |
| 14 | POST | `/marvis/accounts-redetect` | 重新识别本机登录 |
| 15 | GET | `/marvis/activity` | 本地活动日志 |
| 16 | GET | `/marvis/pool` | 账号池策略与探测结果 |
| 17 | POST | `/marvis/pool-policy` | 写账号池策略 |
| 18 | GET | `/marvis/routes` | 路由自描述 |
| 19 | GET | `/marvis/cloud-accounts` | 云端账号 vault 的掩码投影 |
| 20 | GET | `/marvis/cloud-authorize?type=QC` 或 `type=WX` | 生成扫码授权页 URL 与 state |
| 21 | POST | `/marvis/cloud-import` | 导入桌面端登录态（需客户端已关闭） |
| 22 | POST | `/marvis/cloud-select` | 切换当前云端账号 |
| 23 | POST | `/marvis/cloud-remove` | 移除云端账号 |
| 24 | POST | `/marvis/cloud-rename` | 重命名云端账号 |
| 25 | POST | `/marvis/cloud-login` | 用回调 URL 兑换并写入 cookie |
| 26 | POST | `/marvis/cloud-check` | 逐账号问服务端"还活着吗"，租约将尽则顺带续期 |
| 27 | POST | `/marvis/cloud-qr-start` | 开一次扫码登录轮次，返回二维码（data URL）与 session id |
| 28 | POST | `/marvis/cloud-qr-poll` | 轮询轮次状态：`pending` / `scanned` / `done` / `failed` / `expired` |
| 29 | POST | `/marvis/cloud-qr-cancel` | 主动关掉轮次并回收临时浏览器目录 |
| 30 | GET | `/marvis/cloud-wallets` | 逐账号积分：`{openid,tail,ok,total,used,avail,frozen,percent,status,reason}`，60 秒缓存，永不含 token |
| 31 | GET | `/marvis/cloud-pool` | 换号 bench 表：`{ok,checkedAt,benched:[{openid,until,reason}]}`，`until` 为 unix 毫秒，过期行不返回 |

第 32 个 handler 是前缀兜底 `notFoundEndpoint()`（`web-routes.js:520`，在 :535 追加）：`/marvis` 下其余路径统一 404，**只看 loopback、不看 method**——`POST /marvis/nope` 也是 404 而不是 405。

只读路由都走 `readEndpoint`（:481），`?days` 统一经 `parseDays`（`web-routes-util.js:95`）校验为 1–90 的整数，默认 7，否则 400；`/summary` 的 `fresh=1` 绕过钱包 60 秒缓存，`fresh=0` 参与 single-flight（`walletOnce`，:102-113）：同一 token 的并发轮询只开一个网关连接。`/activity` 的 `limit` 默认 50、上限 200（`activityPayload`，:389）。`/routes` 只返回静态元数据，不读依赖、不碰网络。

## 3. 账号池的八个写动作与两个视图写动作

共同点（`runAction`，`web-routes-actions.js:148`）：body 必须是 JSON 对象，上限 `MAX_BODY = 256 * 1024`（:79）；`ref`/`refs` 经 `sanitizeParam` 只留 `[A-Za-z0-9._:-]` 且 ≤64 字符；成功一律 200 并带 `action`。所有返回的账号都过 `maskAccount()`。除 `account-refresh` 外，每个动作都会向 `<stateDir>/activity.jsonl` 追加一条活动（`appendActivity`）。

| 动作 | 请求体 | 返回 |
| --- | --- | --- |
| `account-use` | `{"ref"}` 必填 | `{ok,action,accounts[],activeId}` |
| `account-remove` | `{"ref","force"?}`，`ref` 必填 | 同上 |
| `account-test` | `{"ref"?}`，缺省 active | `{ok,action,account,agentReady,wallet{avail,total,used}}` |
| `account-refresh` | `{"ref"?}` | 同上（无 `agentReady`） |
| `accounts-test-batch` | `{"refs"?: string[]}`，空则测全部 | `{ok,action,tested,passed,failed,results[],accounts[]}` |
| `accounts-export` | `{"includeTokens"?: boolean}` | `{ok,action,includeTokens,payload}` |
| `accounts-import` | `{"payload": object, "mode"?: merge 或 replace}` | `{ok,action,mode,added,skipped,failed[],accounts[],activeId}` |
| `accounts-redetect` | `{}` | `{...detected, ok, action, accounts[], activeId}` |
| `pool-policy` | 任意 `PoolPolicy` 键（`autoSwitch`/`switchOnQuota`/…） | `{ok,action,policy,file}` |

细节：

- `account-use`/`account-remove` 的 `ref` 为空直接 `CODES.CONFIG`，所以是 400；ref 找不到是 200 `MARVIS_NO_ACCOUNT`。`force` 只原样传给 `store.remove(ref, { force: body.force === true })`。
- `account-test` 成功时 `store.markOk`、失败时 `store.markError`，然后仍返 200：失败形状是 `{ok:false,error,action,account,agentReady:false}`——失败是数据，不是 HTTP 错误。
- `accounts-test-batch` 的 `ok` 是 `passed > 0`：一条通过就 `ok:true`，全部失败才 `ok:false`，但 HTTP 仍是 200。
- `accounts-export` 的 `payload` 形如 `{format:"dsh-connect-marvis/accounts", version:1, exportedAt, activeLabel, accounts:[{label,host,port,tokenSource,lastOkAt,lastError,wallet, tokenMasked}]}`。**HTTP 上 `includeTokens:true` 一律 400 `MARVIS_CONFIG`**（C-A09）：明文 token 只经 CLI 的 `--out` 落到用户指定的文件。
- `accounts-import` 缺 `payload`，或 `payload.accounts` 为空，都是 400 `MARVIS_CONFIG`（`accounts.js` 的 `importAll` 会抛 CONFIG）；`mode` 非 merge/replace 也 400。
- `accounts-redetect` 不接收字段，直接调用 `detectMachineAccount`，返回 `found`/`created`/`label`/`accountId`/`identity`，`ok` 等于 `found === true`。
- `pool-policy` 只收 `normalizePolicy({})` 的键，body 里一个都没有是 400 `no policy field in body`；写入后账号轮换策略立即生效。
**状态码**（`web-routes-actions.js:322` 的 catch 与 `web-routes.js:403` 的 `sendFailure`）：

| 状态 | 条件 | 例子 |
| --- | --- | --- |
| 200 | 成功，**以及 domain 失败** | `MARVIS_NO_ACCOUNT`、`MARVIS_AGENT_NOT_READY`、`MARVIS_QUOTA` |
| 400 | 请求形状错（`CODES.CONFIG`） | 缺 `ref`/`payload`、坏 JSON、超过 256 KiB |
| 403 | 非 loopback，先于方法判断 | `MARVIS_FORBIDDEN` |
| 404 | `/marvis` 内不存在的路径 | `MARVIS_NOT_FOUND` |
| 405 | 方法不对，带 `Allow` 头 | `MARVIS_METHOD_NOT_ALLOWED` |
| 500 | 非 MarvisError 的异常 | 只可能是 bug |

动作模块发的是老式 `{ok:false,error:'forbidden'}`；`actionEndpoint`（`web-routes.js:506`）在 `runAction` 之前装 `withEnvelopeShim`（:441），它包住 `res.end`，把 `ok:false` 且 `error` 不是对象的 body 改写成 `{ok:false,error:{code,message}}` 并保留顶层 `message`。副作用是：`ok:false` 且**根本没有** `error` 字段的响应（批量测试全挂、`redetect` 未找到）会被补上 `LEGACY_TRANSPORT` 落到的 internal 码，读起来像 bug，实际是"没找到/全没通过"。

### 3b. 云端账号的九个写动作（v0.8，v0.9 加体检，v1.1 加扫码）

六个动作都在 `lib/web-routes-cloud.js`，body 上限是 **16 KiB**（`MAX_BODY`），不是账号池的 256 KiB；loopback 与 405 的守卫由同一个 `guard()` 在调用前完成。返回一律带 `active`/`accounts`/`count` 的掩码投影，**token 永不离开模块**。

| 动作 | 请求体 | 返回 |
| --- | --- | --- |
| `cloud-import` | 无（不读 body） | `{imported:{...掩码账号}, ...vault}` |
| `cloud-select` | `{"openid"}` 必填 | vault（`active` 已切换） |
| `cloud-remove` | `{"openid"}` 必填 | vault |
| `cloud-rename` | `{"openid","label"}` 都必填 | vault |
| `cloud-login` | `{"callback","loginType"?,"state"?,"guid"?}` 或 `{"sessionId"}`，二者必居其一 | vault + `account`（新账号的掩码） |
| `cloud-check` | `{"openid"?}`，缺省体检整库 | vault + `checked[]`（每账号 `state` / `reason` / `expiresInSeconds`） |
| `cloud-qr-start` | `{"loginType"?}`，缺省 `QC` | `{session:{id,loginType,phase,qr,reason,remainingMs}}`；浏览器起不来时 `phase:"failed"` 且 `reason` 说明原因，**不抛 500** |
| `cloud-qr-poll` | `{"sessionId"}` 必填 | `{session}`，未知 id 是 `session:null` |
| `cloud-qr-cancel` | `{"sessionId"}` 必填 | `{ok,cancelled:true}` |

- `cloud-qr-start` 在**找不到 Chromium 系浏览器**时不是崩溃：`findBrowser()` 抛 `MARVIS_CLOUD_UNAVAILABLE`，路由把它折成 `phase:"failed"` 的一次轮次，面板继续显示下方粘贴框。
- `cloud-import` 调 `importLiveAccount()`：读桌面端 cookie 库 → 生成记录 → `upsertAccount()`。客户端开着时 cookie 库被独占，读会失败（`MARVIS_AUTH`），所以 `loginHint` 明确要求先关客户端。
- `cloud-login` 先用 `exchangeCallback()` 把回调 URL 兑换成 8 条 Set-Cookie，再 `upsertAccount()` 并自动设为当前。登录 code 一次性，重复提交是 domain 失败（200 + `ok:false`），不是 500。
- **兑换必须带 `Ual-Access-Guid` 请求头**（2026-11-27 实测）：缺这个头时端点回 `-109 RC_PARAMS_INVALID`，带任意非空值才会进入真正的 code 校验（`-107 RC_NO_AUTH_ERR`）。扫码轮次自己生成一个随机 guid 并用它为授权和兑换，`cloud-login` 用 `sessionId` 时从轮次里取同一个值；直接粘贴回调 URL 时若没给 `guid`，模块会随机生成一个。
- 扫码轮次（v1.1）在插件进程里起一个一次性 headless Chromium，用 `--host-resolver-rules` 把回调域名打死：手机扫码后浏览器会跳向回调地址、连接失败，但**地址栏保留带 code 的 URL**，插件从 CDP 读出来自己兑换。二维码是从登录 iframe 的执行上下文里量出 `img` 的 rect、再按主帧 iframe 的偏移裁图，所以面板直接显示可扫的图，不需要用户复制任何地址。轮次 240 秒过期，`cloud-qr-cancel` 或成功兑换都会杀掉浏览器并删临时 profile。
- 未知 `openid`、空 `label` 都是 `CODES.CONFIG` → 400；形状对但业务不成立（找不到账号、code 已用）走 200。
- `cloud-check` 是只读的登录体检：`checkLogin()` 打 `/marvis_client_login/marvis_check_login`，**不延长租约**；只有体检发现「租约过半」时才对那一个账号调 `refreshToken()`，并把新的 `expiresAt` / `accessToken` / `savedAt` 写回 vault（`updateAccountTokens()`）。四态：`live`（活着，租约还够）、`renewed`（活着且刚续期）、`expired`（服务端没这个会话，`reason` 是服务端原话，如 `redis: nil`）、`unknown`（网络或传输失败，**不当作死号**）。体检一个死号不会影响别的账号：会话键是 `(openid, accessToken, guid)` 三元组，实测互不覆盖。

## 4. 守卫顺序：先 loopback，再 method，最后读体

`guard()`（`web-routes.js:418-430`）的原文：

```js
function guard(req, res, spec) {
  const allowed = spec.methods.join(', ')
  if (!isLoopback(req)) {
    sendJson(res, 403, failure(TRANSPORT_CODES.FORBIDDEN, 'Requests must come from loopback.'), { Allow: allowed })
    return false
  }
  const method = String(req?.method ?? 'GET').toUpperCase()
  if (!spec.methods.includes(method)) {
    sendJson(res, 405, failure(TRANSPORT_CODES.METHOD_NOT_ALLOWED, `This route only accepts ${allowed}.`), { Allow: allowed })
    return false
  }
  return true
}
```

`runAction()`（`web-routes-actions.js:150-154`）在自己这层**再查一遍**同样两件事，然后才 `await readBody(req)`；`actionEndpoint`（`web-routes.js:508-512`）也是先 `guard`、再装 shim、再 `runAction`，注释说明"即使动作模块变了，状态码政策归这个文件所有"。

为什么是这个顺序：

1. **loopback 是部署边界。** `web-routes.js` 的注释写得很直白：远端对端不该知道它的 method 是否被接受。非本机请求永远只看到 403，拿不到 405 和 `Allow` 透露的信息。
2. **读体有成本，而且会改判。** `readBody`（`web-routes-actions.js:82`）最多吃掉 256 KiB 并 `JSON.parse`，坏体直接 `CODES.CONFIG` → 400。若先读体，一个非 loopback 或方法错的请求能用坏 body 把 403/405 顶成 400，还逼服务端为它读满 256 KiB。

`isLoopback`（`web-routes-util.js:109`）查三处：socket 的 `remoteAddress`、去端口与方括号的 `host` 头、`Origin` 的 hostname；只认 `127.0.0.1`、`::1`、`::ffff:127.0.0.1`、`localhost`。已知路由的 403/405 都带 `Allow`；兜底 404 的 403 不带。

**掩码格式**（`web-routes-actions.js:118`）：`tokenMasked: token ? `${token.slice(0, 8)}****(${token.length})` : null`。`abcdef1234567890` → `abcdef12****(16)`：前 8 位供人工比对，括号里是原长度，中间四个星号。返回字段是 `id, label, host, port, tokenSource, tokenMasked`，明文 token 不出模块。错误文本走 `safeMessage`（`web-routes-util.js:139`）：UUID → `<uuid>`，`token=`/`openid=` → `=<redacted>`，截 200 字。活动日志另有 `scrubText` 与 `DENIED_KEYS`（`activity.js:28`）：`env`/`home`/`deps`/`config`/`store`/`token`/`gateway`/`process` 直接丢弃，字符串再按同样形状清洗。

## 5. 为什么没有签到、积分、账号池

一句话：**Marvis 网关侧的额度账目只有 `token.wallet` 这一本，插件不虚构它没有的动作。**

`ABSENT_CAPABILITIES`（`lib/web-routes-console.js:64-89`）把结论写成可核对的数据：

| id | 结论 | 证据 |
| --- | --- | --- |
| `checkin` | 网关与 REST 侧都没有签到/登录奖励 | 31 个 gateway action 无 signin/checkin；`/v3/get_pc_activity` 返回 400、`/v3/marvis_commerce_list_coupons` 返回 403 |
| `points` | 没有积分体系，额度只有 token 信用额度 | `token.wallet` 只返 avail/total/used/frozen/saved_tokens；gateway 无 `points.*` |
| `account-pool` | 一台机器一个 Marvis 登录，ACCOUNT 组是本地条目 | `user.login` 不接收账号参数；`accounts.json` 是本插件自己的文件 |
| `reasoning-effort` | `agent.run` 不携带推理强度 | 该请求体只接受 `conversation_id` 与 `message` |

原始证据在 `.dsh-tmp/marvis-plan/artifacts/v02/usage/gateway-actions.json`：`actionCount` 是 31，`actions` 正好 31 条（`user.get_credentials`、`user.login`、`user.logout` 收尾），`hasCheckin` 是 `false`，三条签到探针 `token.checkin`、`token.signin`、`user.checkin` 全部 `MARVIS_AUTH`。

31 与 33 不矛盾：31 是探针表逐条验过的 verified（`capabilities.js:87`），插件另把自己每轮都在用的 2 条标成 observed（`conversations.create`、`agent.run`，:92），`ACTION_COUNT` 是 33（:96）。`/marvis/capabilities` 的 `gateway.totalActions` 是 33，页面 intro 用的却是 `gateway.actions`，那是 lane 分组数 7。

## 6. 额度与预算

**`token.wallet` 是唯一"积分"来源。** `wallet.js` 归一化后只有 `avail`、`total`、`used`、`frozen`、`saved`、`status`；`walletView`（`web-routes-views.js:49`）再加 `remainingPct`、`estimatedDaysLeft`、`observedDays`、`lowQuota`、`source(cache|live)`、`updatedAt`、`stale`。缓存键 `${host}:${port}:${token.slice(0, 8)}`，ttl 默认 60000ms。

**预算默认值**（`lib/config.js:34-36`）：`budgetEnabled: true`、`budgetDailyTokens: 0`、`budgetFailClosed: true`。这是本地日闸门，不是 Marvis 的额度；改它只影响"哪一次调用被拒"。**v1.11 从 2,000,000 提到 20,000,000**（当时缓存按 1:1 计入），**v1.17.0 改为只计新增输入 + 输出**，**v1.18.0 把默认值改成 0 = 不设本地上限**（六个账号的积分各自独立，任何写死的 token 数字都会对不上账）；`budget.over` 的 DSH 码仍是 `INVALID_CONFIG`，因为 DSH 会把 `QUOTA`/`ACCOUNT_QUOTA` 的文案整个换成"当前请求的额度已用尽"并弹出 frame 级 toast。

**超预算发生在触达 Marvis 之前。** `adapter.js:196-201` 的顺序固定为：凭据 → `checkBudgetFile`（fail-closed）→ `limiter.acquire` → 健康检查 → `agentReady` → `quotaGuard.assertQuota` → 组 prompt → gateway；注释明确此时"零 `agent.run` 帧"。判定在 `usage.js:179-195`：当日 `used >= limit` 且 `budgetFailClosed !== false` 就抛 `MARVIS_BUDGET_EXCEEDED`。

**这个错误的 DSH 码是 `INVALID_CONFIG`，不是 QUOTA**（v1.11 起；`errors.js` 的 `DSH_CODES.MARVIS_BUDGET_EXCEEDED`）。中文文案："这是插件自己的每日 token 预算用完了，请求在触达 Marvis 之前就被拒绝 —— 不是 Marvis 的额度用尽。"余额不足走另一条：`wallet.js:125` 抛 `CODES.QUOTA`，在健康检查之后、`agent.run` 之前，那一条才是真的 Marvis 额度。`/summary` 的 `budget` 来自 `budgetView`（`web-routes-views.js:13`）：`enabled/dailyTokens/usedTokens/remainingTokens/over/failClosed/date/source`。

## 7. 手工验收

`dsh web` 监听 17801；token 每次启动重新生成，只出现在日志首行，重启后旧页面会 401。

```bash
cd "H:/DeepSeek Harness"
TOK=$(grep -o 'token=[A-Za-z0-9_-]*' .dsh-tmp/ui-web11.log | head -1 | cut -d= -f2)
echo "${#TOK}"   # 43；重启就换，旧值立刻失效
B=http://127.0.0.1:17801

curl -s -m 5 $B/marvis/summary | head -c 400; echo
curl -s -m 5 $B/marvis/routes | grep -o '"path":"[^"]*"' | wc -l        # 25
curl -s -m 5 "$B/marvis/activity?limit=3" | head -c 300; echo
curl -s -m 8 -X POST -H 'Content-Type: application/json' -d '{"includeTokens":false}' $B/marvis/accounts-export | head -c 300; echo
curl -s -m 10 -X POST -H 'Content-Type: application/json' -d '{"refs":[]}' $B/marvis/accounts-test-batch | head -c 300; echo
curl -s -m 5 -X POST -H 'Content-Type: application/json' -d '{}' $B/marvis/accounts-import; echo
curl -s -i -m 5 -X POST $B/marvis/summary | grep -E '^(HTTP|Allow)'
curl -s -i -m 5 -X GET $B/marvis/account-use | grep -E '^(HTTP|Allow)'
curl -s -m 5 -H 'Origin: https://evil.example' $B/marvis/summary; echo
curl -s -m 5 -X POST $B/marvis/nope; echo
curl -s -o /dev/null -w '%{http_code}\n' -m 5 "$B/?token=deadbeef"                # 401
# v0.8 云端账号：读是掩码投影，登录入口只给 URL
curl -s -m 5 $B/marvis/cloud-accounts | head -c 300; echo          # {"ok":true,"active":null,"accounts":[],"count":0,…}
curl -s -m 5 "$B/marvis/cloud-authorize?type=QC" | head -c 200; echo
curl -s -m 5 -X POST -H 'Content-Type: application/json' -d '{}' $B/marvis/cloud-select; echo   # 400：缺 openid
```

本机 2026-11-23 19:00 的实测结果：

- `summary` 以 `{"ok":true,"generatedAt":…` 开头，前 400 字节里能看到 `provider` 与 `budget` 的开头，`wallet` 在更后面。
- `routes` 计数 **25**（v0.8）；`activity` 返回 `{ok,total,limit,items[]}`。
- `export` 返回 `{"ok":true,"action":"accounts-export","includeTokens":false,"payload":{"format":"dsh-connect-marvis/accounts","version":1,…}}`。
- `batch` 返回 `{"ok":true,"action":"accounts-test-batch","tested":1,"passed":1,"failed":0,"results":[…],"accounts":[…]}`。
- `import {}` 是 400：`{"ok":false,"error":{"code":"MARVIS_CONFIG","message":"Marvis provider 配置无效。"},"message":…,"action":"accounts-import"}`。
- `POST /summary` 是 405 + `Allow: GET`；`GET /account-use` 是 405 + `Allow: POST`；`Origin: evil` 是 403 + `MARVIS_FORBIDDEN`；`POST /nope` 是 404；错 token 开界面是 401。
- **`/marvis/*` 自身不校验 token**，边界是 loopback 加随机端口；本机无 token 的 `curl` 照样 200。打开界面用日志里那行完整 URL。

## 8. 审的时候会看到的东西

1. `capabilities` 的 `coverage`（verified 31/observed 2/total 33/byRisk）与 `absent[].evidence` 只出现在 payload 里，`CapabilitiesTab` 不渲染；`diagnostics` 的 `checks`（10 条）与 `summary` 计数也不渲染（本次 `{ok:9,warn:1,fail:0}`，随状态变）。
   → v1.2/v1.6 已补：`checks` 全量渲染（含 `hint`/`hintEn` 折进每行的「建议」），`summary` 变成顶部徽标。
2. 能力页 intro 显示 7（分组数），不是 33（action 总数）。
3. `accounts-export` 在 HTTP 上恒为掩码（`includeTokens:true` 直接 400）。明文导出走 CLI 的 `--out`，由 `bin.js` 以 0600 写文件并只在 stdout 打印路径。
4. `maskAccount` 保留前 8 位；同一台机器上 8 位已经够区分账号，但足以和日志里的前缀对上号，不是可逆泄露。

## v1.6 变更摘要

- 路由仍 **30 条**、写动作仍 **19 个**：这一版没加接口。
- `GET /marvis/diagnostics` 的 `checks[]` 每项多两个字符串字段 `hint` / `hintEn`（「该怎么做」），
  来源 `src/check-hints.ts` 的 `CHECK_HINTS`；未知 id 返回空串，因此旧数据与新增检查都不会出现半句话。
  这是**加法**：旧客户端忽略这两个字段即可，`checks[]` 的条数、顺序、其余字段都没变。
- 运行时模块 44 → **46**（`account-detect`：`detectMachineAccount` 从 `web-routes-actions` 迁出并再导出；
  `check-hints`：检查建议表），导出面 43/316 → **45/319**。
- `src/web-routes-actions.ts` 490 → 405 行；`src/web-routes-console.ts` 516（已红）→ 466 行。


## v1.16 变更摘要

一条后台心跳、一次租约长度修正、一层设置页可见性、以及换号的落盘。界面只多一枚徽标。

- **后台续期**：新增 `src/cloud-renewer.ts`（第 53 个运行时模块）。`renewDueAccounts()` 扫一遍金库，
  对每个 `shouldRefresh()` 为真的账号调 refresh 并写回；`startRenewalLoop()` 是 15 秒首扫 +
  每 5 分钟一次的定时器，两次都 `unref()`。只在 `ctx.fiber` 存在时启动（真 Loader 实例），
  裸 CLI/测试上下文不会留下定时器。此前续期只在"发一条消息"或"点检查登录状态"时发生。
- **`renewedExpiry(current, expiresIn, now)`**（`src/cloud-refresh.ts`）取 `max(granted, current)`。
  refresh 端点对每次请求都回 `expires_in: 7200`，此前被当成租约本身写进金库，
  60 天的 QQ 账号一续期就显示"还剩 2 小时"。三处调用点（适配器 / 面板 / 心跳）统一。
- **设置页可见性**三层：`Config.toJSON()`（手写 schemastery 3 兼容 JSON，不引入依赖）、
  `VOLATILE_FIELDS` 五个字段带 `meta.volatile:true`、`settingsNamespaceOf(ctx)` 从
  `ctx.fiber.entry.options.id` 取真实 namespace（回落 `'marvis'`）。
  另有 `src/volatile.ts` 零依赖实现 cosmokit volatile 引用，表单写入下一次请求即生效。
  **两个 provider 共用 namespace 时 `registerModelDiscovery` 只能注册一次**（`DUPLICATE_DISCOVERY`），
  discovery 回调按 `request.provider` 分派。
- **第 31 条路由 `GET /marvis/cloud-pool`**：返回 `{ok, checkedAt, benched:[{openid,until,reason}]}`，
  `until` 是 unix 毫秒，过期行读取即丢。数据源是 `<stateDir>/cloud-pool.json`（`src/cloud-pool.ts`），
  不是账号金库——金库丢了是身份丢失，这张表丢了只是多失败一次调用。
- **换号**：`CloudAdapter` 在预检期（首字节之前）重试 AUTH / QUOTA / RATE_LIMITED / COOLDOWN
  四类错误，最多 `maxSwitchesPerCall`（默认 2）次，每次先 bench 再 `pickCloudAccount`（优先不同
  `loginType`），成功后 `selectAccount` 并写 `switch` 活动行。**一旦产出过任何 block 就绝不换**
  （CONTRACTS-V2 C-P07）。没有可用账号时抛**原始错误**。`classifyCloudError` 补 402 → `QUOTA`。
- **接口**：路由 30 → **31**、写动作仍 18 个、运行时模块 49 → **53**、导出面 48/341 → **52/367**、
  文案 263 → **266** 键、测试文件 69 → **74**、测试 1629 → **1703**（1703 pass / 1 skip）。
  存储新增一个文件 `cloud-pool.json`，其余格式未变。
- 详见 `docs/UI.md` §27。

## v1.15 变更摘要

一条大减法加一条大加法：界面上只留云端，云端账号页看得见"现在用谁、还剩多少"。

- **默认只注册云端 provider**：`src/cloud-config.ts` 的 `cloudOnly(config, env)`（显式 config →
  `MARVIS_CLOUD_ONLY` → 默认 true）。`src/index.ts` 把本机 gateway 的三处注册包进 `if (!only)`，
  所以默认安装的注册数是 **3**（adapter / providers / discovery 各一次，全部指向 `marvis-cloud`），
  而 `cloudOnly:false` 时是 6。代码没删，只是不挂。
- **第 30 条路由 `GET /marvis/cloud-wallets`**：读 `POST https://yybadaccess.3g.qq.com/v3/marvis_get_wallet`，
  签名 `md5(body + ts + ACCESS_KEY + nonce)`，15 个头带 `Ual-Access-MarvisExt`。返回逐账号
  `{openid,tail,ok,total,used,avail,frozen,percent,status,reason}`，进程级 60 秒缓存，
  `resetWalletCache()` 给测试用。**响应里没有任何 token 或 cookie**。
- **诊断分叉**：`src/cloud-checks.ts`（第 49 个运行时模块）提供 `cloudFacts()` 与
  `cloudVerdicts()`（`cloud.vault/usable/renewal/credits/active`）；
  `web-routes-console.ts` 拆出 `sharedChecks()` 收拢 `budget.over`/`state.dir`/`models.count`
  三项两条路径共用的 verdict。云端模式出 **9 项**（v1.20 加上 `cloud.addon`），本机模式仍是 10 项。
  v1.21 起云端还可能多出第 10 项 `cloud.risk`——它**只在风控退避生效期间出现**，用来解释「为什么这句
  话现在发不出去」；退避一过这一项就消失，所以常态下仍然是 9 项。
- **接口**：路由 29 → 30、写动作仍 18 个、运行时模块 47 → **49**、导出面 46/332 → 48/341、
  文案 256 → **261** 键、测试文件 67、测试 1595（1594 pass / 1 skip）。存储格式未变。
- 详见 `docs/UI.md` §25。

## v1.14 变更摘要

一条纯增量：插件在 DSH 设置 → 插件列表里有了真正的图标和标题。

- **清单**：`package.json` 顶层新增 `icon: "icons/dsh-connect-marvis.svg"`；`files` 从 5 项变 6 项，
  `icons` 插在 `locale` 之后。`scripts/release-check.mjs` 的 `EXPECTED_FILES` 同步到 6 项
  （那条常量逐项比对，漏改就是 `manifest-files` 红）。
- **图标**：`icons/dsh-connect-marvis.svg`，128×128，圆角方块 + `#1D4ED8 → #0EA5E9` 对角渐变 +
  圆肩白 `M`。Host 侧的 `iconOf()` 会把它读成字节内联成 data URL；约束是相对路径、留在包内、
  普通文件、≤256 KiB、扩展名在 `.svg/.png/.jpg/.jpeg/.webp` 之内。
- **列表文案**：`locale/zh.json`、`locale/en.json` 各多一个 `meta` 对象
  （`title` / `description`）。`dsh-app-boot` 的 `dictionariesOf()` 读这两项，缺了回退包名。
- **测试**：`C05` 改为只比 `Object.keys(file).filter((key) => key !== 'meta')`——`meta` 不是内联字典的键。
- **工具**：`dump-copy.cjs --write` 现在会把 `locale/*.json` 里已有的 `meta` 合并回去，
  否则下一次文案同步会把标题抹掉。
- **接口不变**（相对 v1.13）：路由 29 条、写动作 18 个、运行时模块 47 个、导出面 46 × 326、存储格式全未变。
  内联文案仍 256 键；`locale-parity` 闸因 `meta` 报 `keys=257`。

## v1.13 变更摘要

一句话：**「连接: gateway 不可达」不再是一句让人以为插件坏了的话**。

`marvis` 与 `marvis-cloud` 是两条独立通道。本机 gateway（`127.0.0.1:10123`）要 Marvis 客户端在跑，
云端通道只用金库里的 token、不需要客户端。以前状态行只报本机探针，用户明明在用云端却看到红色
「gateway 不可达」，以为插件坏了。

### 服务端：`GET /marvis/summary` 新增顶层键 `cloud`

```json
"cloud": { "accounts": 2, "usable": 1, "active": "<openid tail E617>" }
```

- `accounts` 金库账号总数，`usable` 是**未过期**的数量（`expiresAt * 1000 > now`）；
- `active` 是当前选中的 openid，没有账号时 `null`；
- 金库损坏时不 500：三个字段归零/null，往 `warnings` 推一条 `CLOUD_ACCOUNTS_CORRUPT`；
- **永不含凭证**：这是 `maskAccount()` 的投影（T03b 断言序列化后不含 `accessToken`/`refreshToken`/`guid`）。

契约记在 `docs/CONTRACTS-V2.md` 的 C-G01 顶层表与 C-G01f。

### 控制台：三个纯函数 + 两处渲染

| 导出 | 位置 | 规则 |
|---|---|---|
| `cloudUsable(summary)` | `src/client/format.ts` | 读 `summary.cloud.usable`；缺键/非有限/`<=0` → `0` |
| `errorIsStale(at, now)` | `src/client/format.ts` | 无 `at`/不可解析 → `false`；超过 `STALE_ERROR_MS = 1h` → `true` |
| `connectionText(summary, text)` | 改 | `unreachable` 且 `cloudUsable > 0` → `text.cloudFallback`（`本机 gateway 未运行 · 云端 {n} 个账号可用`）；`auth` 且 `cloudUsable > 0` → `text.cloudFallbackAuth`（`本机凭据被拒 · 云端 {n} 个账号可用`），两者都无云端账号时退回原文案 |

- `connectionState()` 的 `className`：`unreachable` 但云端可用时从 `dcm-conn-bad` 降为 **`dcm-conn-idle`**（黄），
  `state` 仍是 `unreachable` —— **状态与颜色分开表达两件事**，不撒谎也不报警。
- 账号池的错误行：`最近错误: MARVIS_UNREACHABLE · … · 1 天前`，超过 1 小时加 `.dcm-pool-error-stale`
  （`label-tertiary` 灰）并带 `data-stale="1"`；**没有 `at` 的旧记录保持原来的红字**，不猜时间。
- 选中的账号如果还带着错误，徽标从绿色「使用中」变成琥珀色 —— 绿 = 池里选中，不代表通路。

### 文案

新增 2 个键 `cloudFallback` / `cloudFallbackAuth`（254 → **256** 键）。

**为什么 `auth` 也要一起改**：真机复核时本机 gateway 恰好返回 401（而不是拒绝连接），状态行于是写着「连接: 鉴权失败」——
同一个谎的另一种拼法。两种本机失败都只说明「这条通道不能走」，都不能代表云端。所以 `connectionState()` 的判断从
`state === 'unreachable'` 扩成 `state === 'unreachable' || state === 'auth'`，文案也分成两句（「未运行」与「凭据被拒」必须分开，
不能共用一个），state 本身仍然如实返回。

### 测试

- `C61`：`cloudUsable` 五种形态；`connectionState` 在三态组合下的 class；`connectionText` 的两条分支。
- `C62`：`errorIsStale` 六种输入；渲染三行（新错/旧错/无 `at`）断言 `data-stale`、stale 类与相对时间文案。
- `T03b`：`/marvis/summary` 在「凭据能解析但健康探针失败」时给出 `connection.state === 'unreachable'`
  且 `cloud.usable === 1`，并断言投影里没有凭证材料。
  写这条测试踩了四个坑，值得记下来：① 让 `resolveToken` 抛错会走 `no-token` 早返回，根本到不了健康探针；
  ② 金库在 `<home>/marvis/cloud-accounts.json`，不是 `<home>/cloud-accounts.json`；
  ③ 过期判断用的是 `deps.now`（测试顶部 `NOW`），用自己的时钟会把"昨天过期"算成"可用"；
  ④ **`home` 必须显式传给 `createWebRoutes`**，否则 `stateDir({home: undefined})` 会去读开发机上真实的
  `~/.dsh/marvis` 金库 —— 这条最隐蔽，前三次失败都以为是别的。

## v1.12 变更摘要

**没有接口变更**：路由 29 条、写动作 18 个、运行时模块 47 个、文案 254 键、存储格式全都没变。
这一版只动 `src/client/**`，目标是把 workbuddy 5.31.8 的「行列表」观感搬过来。

### 页头

`header.dcm-head[data-dsh-ui=marvis-head]` 是三列 grid：标记块（`30px` 圆角方块，写着 `M`）、
标题文字、右侧刷新按钮。**刷新按钮从状态行挪到了页头**，状态行现在只剩连接点一个 span。
`grid-column` 三处都显式写了 —— Grid 自动放置会先安置跨两行的元素，把刷新按钮排到标题前面。

### 六个 tab 变成区域卡

`.dcm-tabs` 是 `grid-template-columns:repeat(3,minmax(0,1fr))` 的 3×2 网格，每张 `.dcm-tab` 自带
边框和圆角，选中态只改 `border-color` 与一档底色。**不用 `auto-fit`**：六张卡按 `minmax(116px,1fr)`
会排成 4+2 的碎行，两行宽度不齐。

### 账号池

`div.dcm-pool[data-dsh-ui=marvis-account-table]`：顶部一条 `dcm-pool-head`（三态复选框 + 「已选 n/m」），
下面每行 `div.dcm-pool-row[data-dsh-ui=marvis-account-<id>]`，栅格
`minmax(0,1fr) 148px` + `"who credits" "state ops" "error error"`。
- 第一轨 `minmax(0,1fr)`：裸 `1fr` 的最小内容宽度会把行撑宽，省略号永远不出现。
- 第二轨固定 148px：表头和行是两个 grid 容器，`auto` 各算一次宽度，实测会错位。
- 当前行 `data-active="1"` → `inset 3px 0 0` 绿色左条 + 6% 底色。
- 错误行占满两列（`grid-area:error`），不再是一个 `colSpan` 的表格行。

marker 没变：`marvis-account-<id>`、`marvis-pick-<id>`、`marvis-account-error-<id>`、
`marvis-bar-wallet-<id>`、`marvis-select-all`、`marvis-pool-count` 全在。
**`marvis-pool-count` 从工具栏搬进了 pool head**（只能有一个）。

### 模型 / 能力 / 云端

- 模型页：`.dcm-models` 一个带边框的块，里面 `.dcm-model` 行（名字 + mono id + 徽标 / meta 行 / 说明）。
- 能力页：`.dcm-caps` 块里 `.dcm-cap` 行（mono 名字 + tier + risk / 一句说明），取代四列表格。
- 云端页：复用 `.dcm-pool-row`，右上是到期日（`dcm-cloud-expiry`，等宽数字右对齐），
  账号名是 `button.dcm-cloud-switch`。`已过期` 用 `dcm-badge-warn`，`使用中` 用 `dcm-badge-on`。

### 活动日志

`.dcm-list` 自己变成带边框、`overflow:hidden` 的容器；`.dcm-list>.dcm-item` 去掉边框/圆角/阴影，
`.dcm-item + .dcm-item` 画发丝线；`.dcm-list>.dcm-activity{padding:6px 12px}` 把行高压到 32px。
区块根节点加 `data-dsh-ui="marvis-actsection"`（**不能用 `marvis-activity-section`**：C26 数的是所有
`marvis-activity-` 前缀的 marker）。

### 诊断

「复制诊断信息」从独立 `.dcm-actions` 行挪进体检结果的标题行（`.dcm-section-head` 两端对齐）；
没有 checks 时用同一个 head 包标题，按钮不孤立。

### 测试

C43 从断言 `<tr>` + 4 个 `<td>` 改成断言 `div.dcm-pool-row` + 四个具名子元素，并显式断言
`dcm-table` 与 `dcm-mail` 都不再出现。其余 55 条客户端测试原样通过。

## v1.10 变更摘要

**接口是减法：删掉一条路由、一个写动作、一个模块，其余一律没动。**

- 删 `POST /marvis/capability-lane`（原第 30 条）与其写动作（原第 19 个）——路由回到 **29 条**、写动作回到 **18 个**。
- 删 `src/capability-policy.ts` 整个模块（`capability-policy.json` 不再是插件写的文件；旧文件留在盘上不影响读出，
  因为已经没有代码读它）。运行时模块 47 → **46**，导出面 46×326。
- 删 `ACTIVITY_KINDS` 里的 `capability-lane`（10 → **9** 项）。历史活动行里已有的 `capability-lane` 记录**不会消失**，
  它们仍然渲染成徽标 + `key=value`（活动行按白名单渲染字段，kind 本身只当文本画）。
- 为什么删：折叠只是控制台画什么，网关那 33 个 action 一个都没被禁用；`README` 从 v1.3 起就写着「这是视图偏好」。
  它带来 7 个折叠按钮 + 一条保存条 + 两种写入形态 + 一整个模块 + 一套独立测试，而唯一的收益是在 559px 宽的面板里
  少滚两屏。v1.10 让七组表恒展开。
- 其余 28 条路由、17 个写动作、所有请求体与响应体字段**一字未改**。`account-refresh` 保留（`docs/CONTRACTS-V2.md` 标 FROZEN）。

**客户端这一版加的东西全部走现成路由**（没有新增接口）：

| 面板 | 之前 | 现在 |
| --- | --- | --- |
| 账号池 | 表头是空占位，工具栏有「全选」「全不选」两个按钮 | 表头是真复选框（`indeterminate` 半选态），点一下全选/全不选；两个按钮删掉 |
| 账号池 | 每行 4 个按钮，其中「刷新额度」与「测试」产出几乎相同 | 删「刷新额度」（`account-test` 是它的超集：多返回 `agentReady` 并回写 wallet） |
| 账号池 | 导入靠一个不可见的 `<input type=file>` | 加可见的「选择文件…」按钮，input 保留但 `hidden`（marker 不变） |
| 诊断 | 一个按钮都没有 | 「复制诊断信息」：版本首行 + 完整 JSON，走 `navigator.clipboard` 并带 `execCommand` 兜底 |
| 活动记录 | 只能看 | 「导出日志」：把当前行导出成 `marvis-activity-<YYYY-MM-DD>.json` |
| 总览趋势 | 两天数据只有两根柱，X 轴只标首尾 | `trendTicks(n)` 在 SVG 里画中间刻度，永远包含末日 |

**文案 258 → 254 键**（删 7 个 lane 键 + `selectAll`/`selectNone`/`refreshOne`，加 6 个新键）。

## v1.9 变更摘要

**没有新增路由**，但 `GET /marvis/activity` 多了两个查询参数——这是本版唯一的对外形状变化：

| 参数 | 语义 | 越界处理 |
|---|---|---|
| `?kind=account-use` | 按活动类型过滤，**可重复** | 去重、空白值丢弃；全部非法等同于不筛 |
| `?offset=40` | 从过滤后的第 N 行开始 | 负数、非数字回落到 0 |

响应从 `{ok, total, limit, items}` 扩成 `{ok, total, matched, offset, limit, next, kinds, items}`
（`cacheStamp` 不变）。全为加法：老客户端读 `items`/`total` 的行为一字未变。
`limit` 仍是 1..200、非法回落 50，这项没动。

服务端实现落在 `src/activity.ts` 的 `readActivity()`：**先在整本日志上过滤，再按 offset 切页**，
`matched` 是过滤后的总行数、`next` 是下一页的 offset（末页 `null`）、`kinds` 是整本日志的类型计数
（不受本次过滤影响，所以 chip 上的数字不会跳动）。

**结构**：`src/web-routes-console.ts` 465 → 404 行，三个文件系统探针
（`canWrite` / `newestSnapshotAt` / `WriteProbe`）抽到新的 `src/fs-probe.ts`，行为逐字不变，
console 仍然 re-export 它们作为唯一导入面。运行时模块 47 → **48**，导出面 46/332 → **47/334**，
结构闸最大文件变成 `src/web-routes.ts` 464 行。

文案 255 → **258** 键（`activityAll` / `activityMore` / `activityKinds`）。
写动作仍 **19 个**、存储格式未变。
详见 `docs/UI.md` §20。

## v1.8 变更摘要

无接口变更。路由仍 30 条、写动作仍 19 个、运行时模块 47 个、文案 255 键、存储格式一字未改。
本版只改客户端样式与两个呈现组件（`src/client/styles.ts` 的变量与形状、`src/client/panels/policy-row.tsx` 的 Toggle 行），
外加 `shell.tsx` 导出的纯函数 `connectionState()`（把连接态映射成三色，供 C55 直接断言）。
详见 `docs/UI.md` §19。

## v1.7 变更摘要

- 路由仍 **30 条**、写动作仍 **19 个**、请求体与响应体**一个字段都没改**：这一版是纯结构重构。
- `web-routes-actions.js` 里的十五分支 `switch` 拆成 `account-actions.js` 的十个 handler + 一张
  `ACTION_HANDLERS` 调度表。**状态码规则仍只有一处**（route 模块）：域失败 200、请求形状 400、其它 500。
  Handler 只返回 JSON payload，因此不可能自己把一个"账号不存在"回成 500。
- 运行时模块 46 → **47**（`account-actions`），导出面 45/319 → **46/332**；
  `src/web-routes-actions.ts` 405 → **154** 行，新模块 342 行。
- **真缺陷修复**：`ACTIVITY_KINDS` 白名单原来只有 9 项，缺 `pool-policy` 与 `capability-lane`（`capability-lane` 已于 v1.10 删除），
  而 `appendActivity` 的第一行就是「不在白名单 → `return false`」。所以 v1.3 的分组折叠与 v0.5 的换号策略
  从上线起**从未写进活动流，且不报错**。现在补到 11 项；活动行还会把变动的值渲染成 `key=value`
  （`autoSwitch=false`、`lane=token hidden=true`、`lanes=2`），没有可显示字段时不画空 span。
- `GET /marvis/activity` 的响应形状不变，只是这两类操作开始真的出现在 `items[]` 里了；
  老版本的 `items[]` 里当然没有它们，读到的是同一个结构。

