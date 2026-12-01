# Hardening ledger — dsh-connect-marvis

每一轮记录：主题、发现、证据、修复、测试、提交。找不到真缺陷的轮次只写一行「无新缺陷」，
不为了凑数改代码。起点 `7be4b18`（v1.24.0）。

## R1 限流 · 时钟契约

**发现**：`cloud-pace.json` 里存的是绝对时间戳（`nextAllowedAt`、`minuteStart`）。当墙上时钟
**向后跳**（休眠/唤醒后的 NTP 校正、恢复 VM 快照、同一台机器双系统对 UTC 有分歧、用户改时间），
`nextAllowedAt - now` 会变成几小时。

**证据**：`tests/cloud-pace-clock.test.mjs` 的 R1a/R1b 在修复前双红 —— R1a 返回
`{ok:false, waitMs:10_800_000}`，R1b 返回 `{ok:false, reason:'rpm', waitMs:18_060_000}`。
后果不是报错而是**静默卡住**：首 token 前无日志地等几小时；而超过 2^31-1 ms 时
`setTimeout` 会立刻触发，把等待循环变成「反复读改写状态文件」的空转。

**修复**（`src/cloud-pace.ts` `paceDecision`）：
- `minuteStart > now` 视为桶已过期（未来时间戳只可能是坏数据）。
- `nextAllowedAt` 的等待只在 `≤ paceMinIntervalMs + paceJitterMs` 时成立 —— 这是 `paceCommit`
  唯一可能写入的最大值，超出即说明写它时的时钟与现在不同，直接放行。

**测试**：`tests/cloud-pace-clock.test.mjs` R1a–R1d（新增文件，4 条）；连同 `tests/cloud-pace.test.mjs`
共 16/16 pass。

**提交**：`v1.24.1 hardening R1：时钟回拨时不再把首 token 卡几小时`

## R2 限流 · 状态锁不可用时的失败方向

**发现**：节流闸的账本放在 `cloud-pace.json`，写入要拿 `withStateLock`。这个锁默认
`timeoutMs = 5000`、`staleMs = 30000`。也就是说：只要**另一个 DSH 实例**正持有它，或者某个被
kill 的进程留下了未过期的锁文件，`acquire()` 就会在首 token 前干等 5 秒，然后**抛
`MARVIS_STATE_LOCK_TIMEOUT` 结束整轮对话**。

**证据**：`tests/cloud-pace-lock.test.mjs`
- R2c 修复前：`acquire()` 5005ms 后抛出 `MARVIS_STATE_LOCK_TIMEOUT`（不是降级，是失败）。
- 修 `timeoutMs` 后仍红：R2c 767ms 通过，但 **R2d 「两个调用者被错开」gap = 0ms** —— 降级路径
  用的是调用方传进来的旧 `now`，而那个 `now` 是在等锁**之前**取的，签进去的
  `nextAllowedAt` 早已过期，第二个调用者于是立刻放行。
- R2e（abort 在降级路径仍然生效）修复前也红。

**修复**（`src/cloud-pace.ts`）：
1. `acquire()` 捕获 `MarvisError` → 置 `#degraded` 并切到进程内镜像状态（`#localAt` /
   `#localNextAllowedAt` / `#localMinuteStart` / `#localMinuteCount`）。非 `MarvisError` 仍上抛
   —— 那是真 bug，不该被「变快了」掩盖。
2. 新增 `CLOUD_PACE_LOCK_TIMEOUT_MS = 750`，只给节流自己的状态文件用。
3. `snapshot()` 读失败时返回空状态，不让诊断页整页崩。
4. **`#admitLocally` 重新读时钟**，不沿用调用方的 `now` —— 这是 R2d 的根因。

**取舍**：节流是叠加在「本来会成功的请求」之上的优化，丢了最多多发一个请求；挡住则是每一轮
都失败。所以这个位置必须 fail-open，而不是像 `usage.json` 那样 fail-closed。

**测试**：`tests/cloud-pace-lock.test.mjs` R2c–R2f（4 条）；连同前两个 pace 文件共 20/20 pass。
全量 **1827 tests / 1826 pass / 0 fail / 1 skip / 84 文件**；导出面 56 × **425**。
地板 1798 → **1826**、81 → **84**。

**提交**：`v1.24.1 hardening R2：节流账本拿不到锁时降级，不再让整轮对话失败`

## R3 账号安全 · 凭据金库的并发写入

**发现**：`cloud-accounts.json` 是明文存 access token / refresh token 的文件。它的五个
mutator（`upsertAccount` / `selectAccount` / `removeAccount` / `renameAccount` /
`updateAccountTokens`）全都是**裸的 read-modify-write，没有任何锁**，而且临时文件名是
`${file}.tmp-${pid}` —— 同一进程内的两个写入者会用**同一个**临时路径。

**证据**：
- `tests/cloud-vault-race.test.mjs` 的 R3a（两个子进程各自读、barrier 同步、然后各自写）：
  **修复前稳定丢一个账号**，`assert.deepEqual(['openid-a','openid-b'])` 只拿到一个。
- 中途我试了「乐观并发」版本（读时记内容 sha256，写前再比一次）——**仍然丢**。原因很直接：
  两个进程可以同时通过 compare，再同时 rename。指纹比较**不是锁**。

**修复**（`src/cloud-accounts.ts`）：
1. 新增 `withVaultLock(file, run)`：`openSync(lockPath,'wx',0o600)` 是 NTFS 与 POSIX 上唯一
   跨进程原子的原语；拿不到就按 `VAULT_LOCK_POLL_MS = 15` 轮询，`VAULT_LOCK_TIMEOUT_MS = 4000`
   后报 `STATE_LOCK_TIMEOUT`。
2. 新增 `reclaimIfStale(lockPath)`：`VAULT_LOCK_STALE_MS = 20_000` 以上的锁才回收，且**先
   rename 到随机名字再删** —— 两个等待者同时判定过期时，只有其中一个能成功 rename，避免
   「第二个删掉第一个刚建的新锁、两个写者同时进临界区」。
3. `writeCloudAccounts` 的临时名改成 `${file}.tmp-${pid}-${randomBytes(4).toString('hex')}`，
   写失败时 `rmSync(staging)` 清理。
4. 五个 mutator 全部改走 `mutateVaultSync()`，读、改、写都在同一把锁内。

**为什么是同步锁**：所有调用方本来就是同步的（路由层、续期循环、适配器都不 await 它们）。
换成 `withStateLock` 会把 `await` 顺着路由层扩出去，收益为零。锁内只做一次 JSON 读写，实测
两个进程各写一次总耗时 197ms。

**验证**：R3a/R3b/R3c 全绿，**连续跑 5 次都是 3/3 pass**（丢更新是概率型缺陷，单次通过不算数）。
全量 **1830 tests / 1829 pass / 0 fail / 1 skip / 85 文件**；地板 1826 → **1829**、84 → **85**。

**提交**：`v1.24.1 hardening R3：凭据金库的并发写入不再丢账号`

## R4 账号安全 · 重新导入不该擦掉旧凭据

**发现**：`importLiveAccount()` 把活 cookie 读成一条记录后走 `upsertAccount()`，而它是
`{ ...existing, ...record }` 的浅覆盖。可是 `readCredentials()` 对 cookie 里没有的字段返回
空：`refreshToken` 可以是 `''`（`cloud-credentials.ts:51` 明确写了「May be empty — the refresh
endpoint accepts an empty refreshToken」），`expiresAt` 可能是 `0`。

于是**重新导入一个已经在库里的账号，会把可用的 refresh token 覆盖成空串**。当时不会报错：
账号还能用到 access token 过期，然后续期循环拿着空 refresh token 被拒，账号死掉 —— 而那次
导入已经过去几周，日志里没有任何一行把这两件事连起来。

同一条路径还毁掉另外两个只有金库才知道的字段：`expiresAt: 0`（cookie 没有过期时间）覆盖真实
过期时间；`savedAt: now` 重置租约起点，让 `shouldRefresh` 的 50% 窗口重新从"现在"量起 ——
这正是 v0.9 那个"续期太晚"的 bug 的形状。

**证据**：`tests/cloud-vault-merge.test.mjs` R4a/R4b 修复前双红（`refreshToken` 变成 `''`、
`expiresAt` 变成 `0`）；R4c（非空值仍要覆盖）与 R4d（全新账号保留空值）修复前就是绿的 ——
它们的作用是防止我把「合并」写成「冻结」。

**修复**（`src/cloud-accounts.ts`）：
- 新增 `VAULT_INHERIT_WHEN_BLANK = ['refreshToken','expiresAt','savedAt','guid','qimei36']`。
- 新增 `mergeAccount(stored, incoming)`：`{...stored, ...incoming}` 之后，凡是**捕获值为空**
  （`''`/`0`/`undefined`）而库里有非空值的字段，一律继承库里的值。非空捕获值仍然获胜。
- `upsertAccount` 改走 `mergeAccount`。

**边界**：这是一次"部分更新语义"的修正，不是"只读保护"—— R4c 钉死了这点。

**测试**：R4a–R4d（4 条）；连同 R3 的金库测试共 7/7。全量 **1834 tests / 1833 pass / 0 fail /
1 skip / 86 文件**；地板 1829 → **1833**、85 → **86**。

**提交**：`v1.24.1 hardening R4：重新导入账号不再擦掉可用的 refresh token`

## R5 限流 · 失败的续期不该每轮都重问一次

**发现**：`ensureFreshCredentials()` 在租约进入刷新窗口时会向端点要新 token。**它不记得上一次
刚刚被拒**：一个 refresh token 已死（401 / 被撤销 / 被风控拒绝这台机器）的账号，会在**每一轮
对话**上多打一次 HTTPS 请求，然后再带着旧 token 去发那条注定失败的 chat。

这正是最不该发生的地方——2026-12-01 那次拦截的判据就是请求密度。当时池里有八个账号，按每
分钟 7 轮算，就是每分钟白白多打 7 次续期，喂给刚刚把我们封掉的那台机器的计数器。

`cloud-renewer.ts` 在 v1.16 就学会了这件事（`retryAfter` map + `renewalCooldownMs`），但**每轮
真正会走的那条路（适配器）从来没有**。

**证据**：`tests/cloud-refresh-cooldown.test.mjs` 修复前 R5a（三次调用打了三次续期）、R5c、
R5d 三条红。

**修复**（`src/cloud-adapter.ts`）：
1. 新增 `REFRESH_COOLDOWN_MS = 30 * 60 * 1000` 与纯函数 `refreshCoolingDown(failedAt, nowMs)`
   （`failedAt` 非法或时钟回拨一律视为「已过期」，绝不把账号永久钉死）。
2. 实例字段 `#refreshFailedAt: Map<openid, number>` —— **按账号记**，一个死号不能连累健康账号。
3. `ensureFreshCredentials()` 在调 `#refresh` 之前先查冷却；成功时 `delete` 立刻解除。
4. **两个失败分支都记账**：`result.ok === false` 与 `catch`（连接重置和 401 一样会重复）。
5. 新增可注入的 `now`（适配器过去一直直接问 `Date.now`，测试没法造时间）。

**为什么是 30 分钟而不是永远**：refresh token 被撤销后，重新扫码登录就能立刻恢复；冷却写在
进程里不落盘，重启即清空，所以「检查登录状态」按钮永远能强制重试一次。

**测试**：R5a–R5d（4 条）。全量 **1838 tests / 1837 pass / 0 fail / 1 skip / 87 文件**；地板
1833 → **1837**、86 → **87**。

**提交**：`v1.24.1 hardening R5：失败的续期不再每轮重问一次`

## R6 账号安全 · 金库文件的真实暴露面，而不是一个绿色的勾

**发现**：`cloud-accounts.json` 明文存着八条 access token 和八条 refresh token。写入路径
（`writeCloudAccounts`）调用 `chmodSync(file, 0o600)` 并**把失败吞掉**，注释写的是 NTFS 上
best effort。这对**写**是对的——用户选的目录可能根本不支持这个位，为了安全位拒绝保存 token
更糟。但对**报告**是错的：控制台显示八行绿色，而那个文件可能是全本机可读的。

而且 Windows 上 Node 的 `stat.mode` **不是 ACL**，它是从只读属性合成出来的。实测我们刚用
`0o600` 创建的文件在 Windows 上 `mode` 报 **`666`**。这意味着任何"看 mode 判断是否安全"的
代码在这台机器上都会给出相反的结论——要么误报（每个安装都喊危险），要么漏报（假装是 600）。

**证据**：`tests/cloud-vault-exposure.test.mjs` 修复前 R6a/R6c/R6d 三条红（`vaultExposure` 不存在）。
写完后 R6a 又红了一次，因为我第一版把 Windows 的 `666` 当成"world readable"——测试直接把我这个
错误抓出来，才改成 `note: 'unmeasured'`。

**修复**（`src/cloud-accounts.ts`）：
- 新增 `VaultExposure { exists, mode, wider, ownerOnly, enforced, note }` 与 `vaultExposure()`。
- `mode` 是三位八进制**字符串**（JSON 稳定）；`wider`/`ownerOnly` **只在 `enforced` 为真时**
  才有意义，Windows 上一律 `false`。
- `note: 'ok' | 'wider-than-owner' | 'unmeasured'` —— 这才是界面该读的字段。Windows 上是
  `'unmeasured'`，含义是"这些位在本平台不代表任何东西"，不是"安全"。
- 投影**绝不含** token / openid / 路径（R6a 对整段 JSON 做包含断言）。

**未做（明确记录）**：没有尝试去改 ACL。`MARVIS_STATE_DIR` 是用户选的，插件无权假设自己能
管理它的权限。能做的是不再假装。

**测试**：R6a–R6d（4 条）。全量 **1842 tests / 1841 pass / 0 fail / 1 skip / 88 文件**；地板
1837 → **1841**、87 → **88**。

**提交**：`v1.24.1 hardening R6：金库文件的权限报告不再撒谎`

## R7 限流 · 间隔要在字节离开发送的那一刻量，而不是在排队的时候

**发现**：节流闸的间隔是从「拿到槽位」算起的。但拿槽位到真正发出去之间还有一段真实耗时——
beacon addon 现签 uskey、客户端读活 cookie、图片解码。这段时间在慢机上可以是秒级。于是台账
上写的是「每 2 秒一个」，端点上看到的却是「两个请求同时到」。风控看的是后者。

**为什么两个显而易见的修法都不对**：
- 在占用时就算好，发出去时再改 —— 那等于没闸：两个调用者可以同时占坑，然后同时发。
- 发完再释放 —— 那会把并发请求串成完全串行，一个 30 秒的长回答会挡住后面所有人。

**修复**（`src/cloud-pace.ts` + `src/cloud-adapter.ts`）：`acquire()` 返回一个槽位号，
`settle(id, sent)` 在**请求真正发出前的那一刻**把间隔重新起算。
- `sent: true` → `lastSentAt = now`、`nextAllowedAt = max(old, now + interval + jitter)`，
  **只推后不提前** —— 早退的槽位不能缩短别人已经挣到的等待。
- `sent: false` → 槽位直接丢弃，已公布的截止时间自然失效，不多推一秒。
- 未知 id → 返回 false。释放两次第二次返回 false，不会重复起算。
- `settle` **永不抛错**：它跑在请求已经 mint 完、还没发的那个位置，为一个计时用的写入
  丢掉一次已经付过钱的回答，是错误的权衡。写盘失败就退回进程内镜像。
- 适配器在 `this.#client.prepare()` 之后、`this.#client.post()` 之前调用它，只调用一次。

**测试**：R7a–R7g（7 条，纯闸）+ P137/P138（2 条，穿适配器）。
两处踩坑都值得记：R7e 第一版我断言「晚释放不额外等待」，但实现里 `max()` 会让它更晚——
这不是 bug，是我把「早退」和「晚退」两种情形写反了，测试改回它真正该断言的东西。
P138 第一版让 `pace` 解析后再 abort，那其实是「已发出但失败」，settle 是合法的；
改成在 `pace` 内部抛 `PaceAborted`，才是真正的「从未发出」。

全量 **1851 tests / 1850 pass / 0 fail / 1 skip / 89 文件**；地板 1841 → **1850**、88 → **89**。

**提交**：`v1.24.2 hardening R7：请求间隔从字节离开的那一刻算起`

## R8 限流 · 一次对话发出两个请求，两个都得过闸

**发现**：`CloudClient.#post` 内部有两处**自己**会重发请求的分支 —— 4100406 折叠系统提示、
3000100 输出上限减半。适配器的闸只包住第一次调用，于是重试那一次毫秒级跟着出去：
台账记 1 个请求，端点收到 2 个。在一条「被拒的理由就是密度」的路径上，这就是
"12 次/分钟" 与 "12 次/分钟外加一次瞬时双发" 的差别。

**证据**：`tests/cloud-pace-retry.test.mjs` 的 R8b 在修复前红 ——
`bodies.length === 2` 而 `gates === 1`。同一个文件里 R8a 反而一直绿，查下来是因为
适配器自己就把系统提示折进了首个 user turn（`#buildMessages` 的 `systems` →
`#foldSystemPrefix`），走适配器这条路 **永远不可能** 收到 4100406。也就是说这一轮能端到端
复现的内部重试只有 3000100 减半；4100406 那条只在直接使用 `CloudClient` 时才发生。

**修复**（`src/cloud-client.ts` + `src/cloud-adapter.ts`）：
- `CloudClientDeps` 增加 `beforeRetry?: (signal?: AbortSignal) => Promise<unknown>`。
  两处内部重试在 `this.#fetch(...)` **之前**各调一次 —— 位置不变，仍然晚于上一次响应。
- 适配器构造 `CloudClient` 时传入：过闸拿槽位、拿到就 `settle(id, true)`。
  没有闸时直接返回，不改变既有行为。

**测试**：R8a–R8f（6 条）。R8a 断言的是这条路径的真实形状（配置错误、只发一次、一个槽位），
不是「重试成功」；R8b/R8d/R8f 走 3000100；R8c 首试成功不加槽位；R8e 闸拒绝时一个字节都不发。

全量 **1852 tests / 1851 pass / 0 fail / 1 skip / 89 文件**；地板 1850 → **1851**。

**提交**：`v1.24.2 hardening R8：内部重试也要过一次闸`

