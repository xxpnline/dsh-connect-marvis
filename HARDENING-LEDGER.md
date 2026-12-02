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

## R9 限流 · 一个账号的冷却不该被另一个账号的冷却吃掉

**发现**：`benchCloudAccount` / `clearCloudBench` 都是 `readCloudPool()` → 改 → `writeCloudPool()`，
中间没有锁、也没有合并。单进程内看不出问题（两次调用是同步的，不会交错），但这张表天然是
**跨进程共享**的：一个 DSH 在跑对话、另一个 DSH 窗口开着、续期循环也在写同一个
`cloud-pool.json`。两个进程各冷却一个账号时，后写的那个把整张 `benched` 表覆盖掉，
另一个账号的冷却凭空消失 —— 它被立刻重试，而在一条「是否有资格被服务是看密度」的服务上，
这对一个刚被拒的账号是最坏的结果，也正是冷却本身要防的事。

**证据**：`tests/cloud-pool-race.test.mjs` 的 R9a/R9b 在修复前红（`benched` 只剩一个键），
而且只用真实子进程跑 —— 进程内测试对着坏代码也会绿，什么也证明不了。
写这两个测试时我自己踩了一次：第一版把 vault 写在 `home` 根上，而 `stateDir()` 解析到
`home/marvis`，于是读写都对着一张**别的**文件，表现为「多出一条无关的冷却行」。
测试要先确认自己写的路径就是产品读的路径。

**修复**（`src/state-store.ts` + `src/cloud-pool.ts`）：
- `state-store.ts` 新增 `withStateLockSync(lockPath, run, {timeoutMs})` —— 与异步版同一套
  原语：`open(path,'wx')` 原子建锁、rename-aside 回收过期锁（保证回收者只有一个）、
  释放前比对 token（不删别人的锁）。同步版是必要的：这两处调用方本来就是同步的
  （轮换决策在一次 stream 里、控制台一次读），为它们把 `await` 顺着路由层铺出去换不到任何行为收益。
- 改写的三个写入点：`writeCloudPool`（整表替换，控制台显式 set 与既有单测走这条）、
  `benchCloudAccount`（**增量**：只动自己那一个 openid）、`clearCloudBench`（**增量**：只删一个）。
  合并发生在锁内，对着刚读到的内容做。
- 合并规则里最容易写错的一条：**过期的行不搬过来**。否则每次写入都把旧行重新发布一遍，
  一条本该 5 分钟就消失的冷却会变成永不过期。
- 锁超时（`STATE_LOCK_TIMEOUT`）照常抛出，让路由按已知方式解释；其他文件系统错误一律吞掉 ——
  冷却记不上是少一次优化，不是丢一轮对话。

**测试**：R9a–R9e（5 条，全部真实子进程）。R9c 断言过期行不会被合并复活，R9d 断言清一个冷却不动另一个，
R9e 断言写冷却不碰 vault。

全量 **1862 tests / 1861 pass / 0 fail / 1 skip / 91 文件**；地板 1851 → **1861**、90 → **91**。

**提交**：`v1.24.2 hardening R9：一个账号的冷却不该被另一个账号的冷却吃掉`

## R10 — 一个进程里只有一个适配器，也只有一个 `#override`

**问题**：`CloudAdapter` 在整个 DSH 进程里只 `new` 一次（`src/index.ts`），
而换号结果存在实例字段 `#override`、账本归属存在 `#lastCredentials`。两个并发会话
（两次工具调用、两个窗口、一次自动续期）共享这两个字段，于是：

- 会话 A 撞额度换到账号 X 之后，会话 B 的下一发请求**用 X 发出去** —— 用户从没给 B 选过这个号；
- 谁先结束谁就把 `#override` 清空，另一个还在 fallback 上的调用被打回失败账号；
- A 的 token 用量会被记到 B 的账号名下，钱包与账本对不上。

**修法**：把「这次调用用哪个账号」从适配器挪到调用自己身上。

- 新增 `CallContext { override, last }` 与 `newCallContext()`；`stream()` 每次开一个，
  通过 `#streamImpl(options, ctx)` 往下传。
- `#effectiveCredentials(ctx)` = `ctx.override ?? this.#credentials()`。
- `CloudClient` 不再作为共享字段存在，改由 `#makeClient(ctx)` 现做 —— 它只有四个字段赋值，
  便宜；把带上下文的 client 复用才是贵的那一半。
- `ensureFreshCredentials(ctx)` / `recordUsage(usage, ctx)` 都显式要上下文；两者都有默认参数，
  老的单参数调用（测试、诊断）行为不变。

**为什么不是加锁**：这不是并发写冲突，是**身份串线**。加锁只会让串线变得确定，
依然会把 A 的号发给 B。

**测试**：`tests/cloud-adapter-concurrency.test.mjs`
- R10a 用确定性的交错：A 被 402 拒 → rotate 到 B → 停在 fallback 的重试里 → 此时 C 才开新的一次
  `stream()`，断言 C 的第一发请求头仍是 vault 里的账号。回滚到旧实现实跑确认此条为红（另两条绿）。
- R10b 断言两个 `CallContext` 互不可见；R10c 断言弃掉的生成器不会把 fallback 留给下一次调用。

全量 **1865 tests / 1864 pass / 0 fail / 1 skip / 92 文件**；地板 1861 → **1864**、91 → **92**。

**提交**：`v1.24.3 hardening R10：一次对话用哪个账号，不该由另一次对话决定`

## R11 — 同一个账号，同一时刻只问一次续期

**问题**：`ensureFreshCredentials()` 是每轮对话都要过的预检。两个会话（两次工具调用、两个窗口、
一次启动扫描加一次真实对话）同时读到同一份租约、同时判定「该续了」，于是各自向
`/marvis_client_login/marvis_refresh_token` 发一次请求。三件事同时变坏：

1. **多一次请求**，而这条路径的拒绝（403/4100404）正是由请求密度触发的；
2. **两个答案可能不一致** —— 后写回的那个把新 token 覆盖成旧 token，账号反而退化；
3. 续期失败时，两次失败各自进入冷却表，账面上像两个账号在坏。

**修法**：按 openid 记一个**在飞行中的 promise**（`#refreshInFlight`）。

- 第一个调用者创建 promise 并登记，后来的调用者直接 `await` 同一个 promise —— 拿到的是同一次
  交换的**同一个答案**，包括「拒绝」；
- 在 `finally`（`void pending.catch(() => {}).then(...)`）里删除登记项，所以**抛错不会把账号永久
  标成「续期中」**；
- 冷却表（R5）与它正交：单飞解决「同一时刻」，冷却解决「刚被拒过」。

**为什么不加锁**：锁能防重复发送，但防不住「第二个调用者以为还要再问一次」；这里要复用的是
**答案本身**，promise 就是答案的句柄。

**测试**：`tests/cloud-refresh-singleflight.test.mjs`
- R11a 两个并发 `ensureFreshCredentials()` 只产生 **1 次** refresh，且两者都拿到新 token；
- R11b 拒绝也是共享的 —— 同样 1 次调用，两个调用者都保留旧凭据（续期是 advisory）；
- R11c 单飞槽位会被释放，下一轮照常再问（`calls === 2`）；
- R11d 抛错同样只发生一次，并照常开启冷却（第三次调用 `calls` 仍是 1）。

**踩坑**：第一版测试把租约钉死在 2027 年（`NOW_MS = 1_800_000_000_000`），而 `shouldRefresh`
用的是真实时钟 → 租约读作「还没到期」，四条全红且与实现无关。改成以 `Date.now()` 为锚点
（30 天前签、1 天后到期）后，R11a/R11b/R11d 先红后绿，R11c 从一开始就绿（它测的是释放，不是共享）。

全量 **1869 tests / 1868 pass / 0 fail / 1 skip / 93 文件**；地板 1864 → **1868**、92 → **93**。

**提交**：`v1.24.4 hardening R11：同一个账号的续期，同一时刻只问一次`

## R12 — 换号重试是第二个请求，就要第二个槽位

**问题**：节流闸在换号循环**之前**领一次槽位，在 `client.post()` 之前结算。换号重试是同一个循环里的
第二发请求，却复用了那个已经结算掉的槽位 —— 闸根本不知道它存在。后果：一次被拒、连换三个账号，
就是**三个请求贴着发出**，闸只记了其中一个间隔。这正是闸要拦的形态，而且它拦的正是密度触发的
那条路径。

**修法**：把槽位从「每轮对话」改成「每个请求」。

- `switches > 0` 的迭代（也就是重试）在 `client.prepare()` 之前**重新领一次槽位**；
- 第一轮不重复领 —— 上面已经领过了；
- 领槽位时抛 `PaceAborted` 映射成 `MARVIS_ABORTED`，**不会**掉进「发送失败」分支去换号（否则取消
  会被理解成账号问题，换一个账号再发一次，是最糟的解读）；
- 结算仍发生在 `post` 之前：mint 的耗时不进间隔，和第一发保持同一口径。

**为什么不让 pacer 自己按请求计数**：pacer 不知道一次「请求」什么时候真的发生 —— 只有适配器知道
字节何时离开。把计数放进 pacer 会让它开始猜，而 R7 已经证明「猜时机」正是这个闸最初写错的地方。

**测试**：`tests/cloud-pace-rotate.test.mjs`
- R12a 断言调用序列严格是 `pace:1 → settle:1:true → pace:2 → settle:2:true`；
- R12b 烧掉三个账号时领了 **3 次**槽位（不是 1 次）；
- R12c 重试领槽位被取消 → `kind:'aborted'`、`fetches === 1`（重试绝不上网）、且确实问过闸（`claims === 2`）；
- R12d 重试也被拒时两个槽位都结算了，没有残留（`endsWith(':true')` 计 2）。

**踩坑**：R12c 第一版在 fetch 回调里 `controller.abort()`，但那时「正在等重试槽位」这个前提是假的 ——
`pace` 是被 mock 的，同步返回，取消发生得太晚，于是拿到 `'error'` 而不是 `'aborted'`。改成让
`pace` 自己在第二次调用时抛 `PaceAborted`（真实场景就是 `signal.aborted` 时它这么抛），测试才
测的是适配器而不是 mock 的时序。

全量 **1873 tests / 1872 pass / 0 fail / 1 skip / 94 文件**；地板 1868 → **1872**、93 → **94**。

**提交**：`v1.24.4 hardening R12：换号重试是第二个请求，就要第二个槽位`

## R13 — 续期扫描不该变成一阵急雨

**问题**：`renewDueAccounts` 遍历整个金库，把每个「租约进入刷新窗口」的账号续一遍，中间没有任何间隔。
一台睡了一夜的机器醒来，八个微信账号（两小时租约）同时到期，就是**一秒内八个请求** —— 来自那台
请求密度决定是否被拦的机器，而且发生在**用户什么都没做的时刻**，所以被拦后第一句真实提问就撞上墙。

**修法**：在两次交换之间插入 `RENEW_SPACING_MS = 3000`。

- 间隔**按交换次数**算，不按账号数：一个健康的账号不消耗间隔（R13b），否则一个六十个账号的金库
  光等就超过一个 tick；
- 放在「这个账号要不要续」的判定**之后** —— 金库全健康时整个扫描一秒都不等；
- 失败照样留间隔（R13c）：一次连接重置不改变「刚刚已经发过一个请求」这个事实；
- `spacingMs: 0` 可关（测试、以及将来若有人想手动全量续）；
- `sleep` 可注入，否则四条测试要真睡 9 秒。

**为什么不用 `cloud-pace` 那把闸**：那把闸守的是「一次对话的一个请求」，跨进程共享一个文件，
拿一次要写一次盘；续期扫描是后台循环，一串续期中间夹着一次磁盘锁竞争反而是新风险。这里的
需求只是**同一台机器上别把八个请求挤在一秒里**，一个进程内的 sleep 就够，也更便宜。

**测试**：`tests/cloud-renewer-spacing.test.mjs`
- R13a 三个到期账号 → 调用序列严格是 `1 → wait → 2 → wait → 3`（末尾无等待）；
- R13b 中间那个账号不需要续 → 只有两次交换、一次等待；
- R13c 第一个账号抛错 → 仍然等一次再续第二个；
- R13d `spacingMs: 0` 时完全不等待，且 `RENEW_SPACING_MS > 0`。

全量 **1877 tests / 1876 pass / 0 fail / 1 skip / 95 文件**；地板 1872 → **1876**、94 → **95**。

**提交**：`v1.24.5 hardening R13：续期扫描不该变成一阵急雨`

## R14 — 「检查登录状态」也是一阵急雨

**问题**：云端账号页那个「检查登录状态」按钮会走遍整个金库：每个账号一次 `marvis_check_login` 探测，
窗口内的还要再续一次。八个账号 = 最多十六次交换背靠背发出，而且是**用户按出来的** —— 按完通常
紧接着就问第一句真实问题，风控看到的正好是「一串机器流量，然后一个人」。

**修法**：账号之间插 `CLOUD_CHECK_SPACING_MS = 1500`。

- 间隔按**账号**算，不按交换算（R14c）：一个账号的「探测 + 续期」是一件事，从中间切开会让金库
  停在一个半完成的状态；
- 八个账号的全量扫描因此不超过十五秒 —— 一个用户愿意等的「检查」；
- 「一个账号」不等待（R14b），单账号用户完全感觉不到这一版；
- 次数少、时长可控，所以用 1.5 秒而不是 `cloud-pace` 那把 2 秒的闸：那把闸跨进程共享文件，
  不适合一次同步的用户点击。

**为什么不做成后台任务**：按钮的语义是「现在就告诉我结果」。改成后台要么返回一个还没结果的
payload（界面要重写轮询），要么让用户点完看不到任何东西。这个版本只让等待变长，不让语义变形。

**测试**：`tests/cloud-check-spacing.test.mjs`
- R14a 三个账号 → `probe → wait → probe → wait → probe`；
- R14b 单账号零等待；
- R14c 中间账号需要续期 → 等待只出现在账号之间，`probe·renew` 成对出现；
- R14d 默认值非零且不超过 5 秒。

全量 **1881 tests / 1880 pass / 0 fail / 1 skip / 96 文件**；地板 1876 → **1880**、95 → **96**。

**提交**：`v1.24.6 hardening R14：「检查登录状态」也是一阵急雨`

## R15 — 半年前那个被拦的下午，不该一直叫「上次风控」

**问题**：v1.24 把风控窗口的起止写进了磁盘，好让控制台解释一个坏掉的下午。但没有任何东西会让
这条记录变旧 —— `riskWindowFresh` 就是为这件事写的，**然后从没被调用**。控制台渲染的是文件里
有什么就显示什么。一个去年春天的窗口会永远报「上次被风控持续 5 小时 35 分」，而真正有用的信息
（这台机器会被拦、拦了多久）就和上古历史混在一起，看不出来了。

**修法**：把两个问题合成一个答案。

- 新增 `freshRiskWindow(state, now): RiskWindowView | null` —— 先问新不新，新才给视图；
- `web-routes-console.ts` 改用它（import 从 `readRiskLog, riskWindowView` 改成 `freshRiskWindow, readRiskLog`）；
- 开着的窗口**永远**报（R15b）：它正在发生，一台被拦三周的机器最不该显示「没什么可报的」；
- 保留 `riskWindowFresh` 与 `riskWindowView` 两个原语 —— 它们各自都对，错的是没人把两句话连起来。

**为什么不是「读到旧的就删掉」**：删掉等于把「这台机器曾经被拦过」这个事实抹了，而它正是用户
问「到底为什么」时唯一的证据。过期只是不再当作**当前发现**，历史仍然留着。

**测试**：`tests/risk-log-fresh.test.mjs`
- R15a 新鲜的报、过期一毫秒起不报；
- R15b 开着的窗口无论多久都报，且 `open === true`；
- R15c 没有窗口 / 坏输入 → null；
- R15d 新鲜视图与普通视图同形（不是近似）。

全量 **1885 tests / 1884 pass / 0 fail / 1 skip / 97 文件**；地板 1880 → **1884**、96 → **97**。

**提交**：`v1.24.7 hardening R15：过期的风控记录不该一直叫「上次风控」`

## R16 — 换号换到一个明知答不了的账号，等于白送一个请求

**问题**：`pickCloudAccount` 会跳过冷却中的、和没有 access token 的账号，也会**故意保留**过期但可
续期的账号（租约是建议性的，`ensureFreshCredentials` 会在调用前续）。但一个**租约已经过期、又没
有 refresh token** 的账号没有任何回到有效 token 的路径：那一发是注定 401，适配器接着会发第二个
请求、给这个账号加 30 分钟 auth 冷却，再给那台「按请求密度判定」的机器记上一笔。

**规则因此不是「过期就不能用」，而是「没有回到有效 token 的路就不能用」**：过期只说明我们需要那
条路，refresh token 说明那条路在不在。

**修法**（`src/cloud-pool.ts`）：新增私有 `canStillAnswer(account, nowMs)`，`pickCloudAccount` 的
candidates 过滤里从 `return Boolean(account.accessToken)` 换成 `if (!account.accessToken) return false; return canStillAnswer(account, now)`。

三条刻意不做的判断（都写进了注释）：
- 过期本身不淘汰（R16b）—— 有过期但有 refresh token 的账号正是换号存在的理由；
- `expiresAt: 0` 是「租约未知」不是「已死」（R16e）—— 当成死会把所有早期记录默默踢出池子；
- 健康但没有 refresh token 的账号照用（R16c）—— 现在不需要续，就不需要路。

**测试踩坑**：第一版 R16a/R16d 把「死账号」放在 vault 列表**第一位**（它是 `active`），而
`pickCloudAccount` 只在 `exclude` 里才跳过 active；于是 R16a 通过是因为根本没选到它（假绿），
R16d 失败是因为它被当成候选返回。改成「active 是健康的，死账号排在它后面」才真正测到过滤逻辑 ——
**测试的通过/失败都得是可解释的，而不是「恰好没走到那一行」**。

**测试**：`tests/cloud-pool-dead.test.mjs` R16a–R16e 5/5；`tests/cloud-pool.test.mjs` 全部原有断言
不受影响（显式构造的记录都带 refresh token 或未过期）。

全量 **1890 tests / 1889 pass / 0 fail / 1 skip / 98 文件**；地板 1884 → **1889**、97 → **98**。

**提交**：`v1.24.8 hardening R16：换号换到一个明知答不了的账号，等于白送一个请求`

## R20 — 换号不该改变「下一轮从哪个账号开始」

**问题**：`rotate()` 在冷却掉被拒账号之后调 `selectAccount(next.openid)`，把
`cloud-accounts.json` 的 `active` 改写成「这一发碰巧排在后面的那个账号」。两处后果都是静默的：

1. 换号只是为了让**这一轮**跑完。写成默认值等于用一次 429 覆盖掉用户亲手选的账号。
2. 冷却的本意是让被拒的账号休息，可选择落到了替补身上，于是下一轮从替补开始、再下一轮谁都不
   知道自己在哪个账号上——而「按机器算密度」的风控最不想要的就是账号在会话中途漂移。

**修法**：把决策从 `index.ts` 的内联闭包里抽成 `src/cloud-rotate.ts` 的纯函数
`planRotation({ credentials, code, tried, options, enabled })`，返回
`{ ok, next, reason: 'disabled' | 'not-switchable' | 'exhausted' | 'picked', benched }`：

- 仍然**写冷却**（`benchCloudAccount`，这是账号得以休息的机制）；
- 仍然**返回本轮的替补凭据**（适配器通过 `CallContext.override` 只在本次调用内使用）；
- **不再调 `selectAccount`**。`index.ts` 的闭包因此从 17 行缩到 3 行，`selectAccount` 与
  `pickCloudAccount` / `benchCloudAccount` / `cloudBenchMsFor` 三处导入一并移除。

`enabled: live.autoSwitch !== false` 作为**硬上限**单独传入，因为 config 的 `autoSwitch` 与面板
里的 `pool-policy.autoSwitch` 是两个不同的问题：前者是「插件允许你换号吗」，后者是「用户此刻要
不要换」。两者都关时 `reason === 'disabled'`；只有后者关、或这个错误码不可换时
`reason === 'not-switchable'`。面板要能说清是哪一种，所以状态不能合并成一个 `null`。

**测试踩坑**（两处，都是我自己写错）：
- 测试里用了 `MARVIS_QUOTA`，而 `CODES.QUOTA` 的实际值是 **`'QUOTA'`** —— 于是 `cloudSwitchableOn`
  一律返回 false，四条用例全红在「不可换号」上。错误码是字符串常量，写错不会编译报错。
- R20c 断言 `reason === 'disabled'`，实现却先判 `cloudSwitchableOn` 再判 `autoSwitch`，返回
  `'not-switchable'`。这不是测试错：**面板想让用户区分「我关了总开关」和「这类错误不换号」**，
  所以实现里把 `policy.autoSwitch === false` 提到前面单独判。

**测试**：`tests/cloud-rotate-select.test.mjs` R20a–R20f 6/6。其中 R20f 是源码守卫——行为测试
全绿也拦不住将来有人在闭包里重新加回 `selectAccount`，所以直接断言那段闭包文本里没有这个词。

全量 **1896 tests / 1895 pass / 0 fail / 1 skip / 99 文件**；地板 1889 → **1895**、98 → **99**；
新运行时模块 `src/cloud-rotate.ts`（MIGRATION-MAP 57 → 58、approved-modules、approved-exports 的
`planRotation`），导出面 56 模块 → **57 模块**。

**提交**：`v1.24.9 hardening R20：换号不该改变「下一轮从哪个账号开始」`

## R21 — 读八份积分，不该同时开八个连接

**问题**：`cloudWalletReport` 对整张金库用 `Promise.all`。八个账号 = 八个带鉴权的 HTTPS 请求
在同一个毫秒内打开，来源是同一台机器——而「密度」正是服务端风控记账的维度。控制台会轮询这个
端点，面板的刷新按钮还会 `force: true` 绕过 TTL 缓存，所以一次不耐烦的双击就是十六个并发请求。

**为什么它比 R1–R12 那些轻**：钱包读不是聊天端点，它从没被 4100404 拦过（每轮实测都是 200）。
这条的价值不在「躲风控」，而在于**没有上界的扇出本身是个缺陷**，无论打向哪里；而它恰好打向的
正是那台已经在被计数的机器。

**修法**：`src/cloud-wallet.ts` 新增导出 `WALLET_CONCURRENCY = 2` 与
`mapWithLimit<T, R>(items, limit, run): Promise<R[]>`，`cloudWalletReport` 改用它。
- **顺序必须保留**：面板按金库顺序渲染；乱序会让两个账号在两次刷新之间换行，用户会以为账号变了。
- **上限是 2 不是 1**：八个账号四轮完成；串行要八个来回，总览首屏会明显变慢，而这只是读余额。
- `ttl`/`life` 的计算提到 map 外面——原来每个账号都重算一次同样的值。

**踩坑（三处）**：
- `pnpm typecheck` 报 `TS2345: Argument of type 'T | undefined' is not assignable to parameter of type 'T'`
  —— `noUncheckedIndexedAccess` 让 `items[index]` 变 `T | undefined`。修法不是放宽签名，而是在
  边界检查之后**读一次并收窄**（`const item = items[index]; if (item === undefined) return`）。
- 第一版测试的 `trackedFetch` 从 **URL** 里解析账号序号，但钱包请求的 URL 对八个账号完全相同，
  账号在 `Ual-Access-Openid` 头里 → 解析全成 0，R21b 的 `used` 断言会红。改成读 `init.headers`。
- 第一版测试用了 `total`/`used`/`avail` 作端点字段名，而 `parseWalletResponse` 读的是
  **`total_tokens`/`used_tokens`/`avail_tokens`/`frozen_tokens`** → 全部解析成 0。端点字段名与
  解析后的字段名是两套，测试里必须用前者。

**测试**：`tests/cloud-wallet-concurrency.test.mjs` R21a–R21e 5/5（并发峰值 ≤ 2 且 ≥ 2、顺序与
逐账号余额、单个失败不取消其余、热缓存零连接、上限常量）。
全量 **1901 tests / 1900 pass / 0 fail / 1 skip / 100 文件**；地板 1895 → **1900**、99 → **100**；
导出面 `cloud-wallet` 加 `WALLET_CONCURRENCY`、`mapWithLimit`。

## R22 — 预留的槽位，请求没出去就必须还回去

**问题**：`CloudPacer.settle` 是重新武装全机间隔的唯一动作，`#slots` 是未结算的认领。适配器在
发送时刻结算，但有两条路会把槽位留在手上：

1. `client.prepare` 抛错（beacon addon 缺失、uskey 太短、活 cookie 被独占）。此时槽位已预留，
   错误直接冒泡，槽位永远留在 `#slots` 里——**每次失败的签票泄漏一个**，长跑进程会一直涨。
2. `client.post` 抛错（死 socket、DNS 失败、取消）。槽位在抛错前已结算，所以没泄漏认领，但
   **没有任何东西从「放弃」这一刻重新武装间隔**，闸继续遵守一个不属于任何在途请求的截止时间。

两种都静默：本轮报的是真错误，闸则悄悄和机器实际发出的东西脱节。

**修法**（`src/cloud-adapter.ts`）：每个预留的槽位，在尝试的每条出口上都只有两种归宿——
- 签票成功后**作为已发送结算**，随后立刻把局部变量置 null，保证不会被结算第二次；
- 签票抛错时**作为放弃释放**（`settle(id, false)`），让间隔从此刻重新起算。

**测试踩坑**：R22d 第一版让 `pace` 恒返回同一个 id 80，于是「两个槽位」与「同一个槽位被复用」
在断言里无法区分，`new Set(...).size` 恒为 1 → 假红。真实 pacer 每次认领都给新 id，测试的桩
也必须递增收号，否则测的就不是它声称的东西。

**测试**：`tests/cloud-pace-slot-leak.test.mjs` R22a–R22d 4/4（签票失败释放为 abandoned；失败后
下一轮只claim一次；每个请求恰好结算一次；传输失败后重试拿到**新的**槽位）。
全量 **1905 tests / 1904 pass / 0 fail / 1 skip / 101 文件**；地板 1904、101。

## R23 — 连点两下「检查登录状态」，不该扫两遍金库

**问题**：R14 给了一轮扫描内部账号之间的间隔，但**没有限制同时存在几轮扫描**。按钮在请求在途
时不禁用，路由也不限制并发 POST，于是两次点击交错出两轮八账号探测；每一轮各自按自己的计数器
暂停 1.5 秒，端点看到的密度接近两倍——而且打的正是登录/探测端点，与风控记账的同一个 host。

**修法**（`src/web-routes-cloud.ts`）：`cloudCheckPayload` 拆成薄壳 + `runCloudCheck`，薄壳做
single-flight（与 `/summary` 背后的钱包读同一形状）：同 key 的并发调用共享一个 promise，settle
后立刻删除条目。
- **key 里必须带 scope**（`all` / `one:<openid>`）：单账号检查问的是另一个问题，用全量结果回答
  它等于报告了用户没问的账号。
- **刻意不缓存已完成的结果**：按钮的语义是「现在活着吗」，五秒前的答案回答的是别的问题。

**测试**：`tests/cloud-check-inflight.test.mjs` R23a–R23d 4/4（并发两轮只扫一遍、settle 后再点
真的重扫、scope 不串味、失败不被当成缓存）。
全量 **1909 tests / 1908 pass / 0 fail / 1 skip / 102 文件**；地板 1908、102；导出面加
`resetCloudCheckInflight`。

## R24 — 活动日志不能成为 token 唯一活下来的地方

**问题**：`appendActivity` 只允许标量字段，并对**文本**做三种脱敏（UUID、`tok_` 前缀、
`token=…` 赋值）。它从没检查过「被要求记录的这串东西，形状本身是不是秘密」。两个字段是
调用方给的：`account-use` 的 `ref`、`pool-policy` 的整个请求体。两者当前都经过
`sanitizeParam`/`normalizePolicy`，所以**今天**不带 token —— 但这份日志是只追加的，永远
躺在状态目录里，还会被用户贴进问题报告。将来有调用方多加一个字段，这里就变成一份名字友善的
明文凭据文件。脱敏器自己的规则恰恰证明作者预期这里会出现秘密，只是只认得 `token=` 这一种拼法。

**修法**（`src/activity.ts`）：`scrubText` 末尾加一条**形状规则** `OPAQUE_SECRET`，写在
原有三条之后、`.slice(0, 400)` 之前：
- 任何不含分隔符的 200+ 连续字符；
- 32+ 位十六进制（旧 token / 哈希）；
- 48+ 位 base64url 且同时含大写、小写、数字（JWT 段）。
换成一律 `<secret>`。短值（`quota`、`main-auto`、四位尾号、`MARVIS_RISK_BLOCKED`）与含空格
的句子/路径都不受影响——这正是这条规则可以无脑套用的原因。

**踩坑（两处既有测试是好的，说明我的改动改变了它们的语义）**：
- A06「日志有上限」用 `'x'.repeat(400)` 当填充物 → 现在被脱敏成 8 字符，每行都变小，
  裁剪永不触发 → 测试不再测它声称的东西。改成 `'filler text '.repeat(40)`（真实 label 形状）。
- A08 与 V108 断言 `scrubText('x'.repeat(N)).length === 400`，同理变成 8。**边界与脱敏是两条
  不同的规则**：长句子截断到 400，长 token 替换成 `<secret>`。两处都改成两条断言，把两条规则
  分开证明。

**测试**：`tests/activity-secret-shape.test.mjs` R24a–R24d 4/4（400 字符 opaque 不落盘；uskey/
hex32/base64/uuid 四种真实形状都被替换；短合法值全部存活；`scrubText` 三条老规则与边界不变）。
全量 **1913 tests / 1912 pass / 0 fail / 1 skip / 103 文件**；地板 1912、103。

## R25 — 同步锁会抢走还活着的持有者（异步锁早就修过这条）

**问题**：`withStateLock`（异步路径）在早前一轮学到：mtime 超过 `staleMs` 是**必要不充分**条件。
临界区可以合法地比 deadline 更长（忙的 Windows 上 fsync、大的 usage 文件、被调试器暂停的进程），
回收这样的锁等于让第二个写者进入，而第一个还在里面 —— 当时实测 20 次自增丢 19 次，修法是回收前要求
`holderIsGone(pid) === true`。

**同步锁（`withStateLockSync` 里的 `reclaimSync`）从来没有拿到这个修复**，它只按
`Date.now() - stat.mtimeMs > staleMs` 判断。走这条路的是最要紧的两样东西：凭据金库（存 token）与
冷却表（存「这个账号先别重试」）。同一个缺陷，出现在握着秘密的那条路径上。

**修法**（`src/state-store.ts` 的 `reclaimSync`）：读锁里的 pid，只有 `holderIsGone(pid) === true`
（ESRCH）才回收；pid 读不出、读不了、或者是自己 → 一律不回收。注释把「mtime 只是必要条件」与
「为什么这条路径尤其不能猜」写清楚。rename-aside 的原子性保持不变。

**测试**：`tests/state-lock-sync-stale.test.mjs` R25a–R25d（活着的慢持有者不被抢、
可证明已死的持有者仍被回收、新鲜的锁不回收、读不出 pid 的锁当活的处理）。
修复前 R25a/R25d 红、修复后 4/4。全量 **1917 tests / 1916 pass / 0 fail / 1 skip / 104 文件**；
地板 1916、104。

## R26 — 扫码登录的会话没有上限

**缺陷**：`startQrSession` 每调一次就起一个 headless Chromium（实测 profile ~11 MB）加一个调试端口，
活满四分钟。`sessions` 是一张只增不减的表：没有任何地方数过「现在开着几个」，已结束的会话也不会
让出位置。控制台一次只开一个，所以能撞到上限的只有「启动后不管」的客户端——卡住的重试循环、
被双击的按钮、第二个标签页。从服务端看，这就是一台机器在四分钟里开了一串浏览器。

**为什么这条属于「账号安全」而不是「资源清理」**：这条路径上正在发生的是扫码登录，四分钟内那串
Chromium 里的任何一个都持有登录上下文。没有上限意味着插件对一个还没验证的账号没有资源上的边界。

**修法**：新增 `QR_MAX_SESSIONS = 2` 与纯函数 `overCapVictims(open, max)`——按 `deadline` 早的
先淘汰（越早开的越早过期，代价最小），一次把积压裁到上限内；`startQrSession` 在 spawn 之前调用它。
`stop()` 里也加了一条：已经结束的轮次不再算「开着」，否则一个扫完没关标签页的会话会永远占位。

**为什么决策必须抽成纯函数**：第一版测试用不存在的浏览器路径去调 `startQrSession`，指望拿到一个
「登记后失败」的会话，结果 `findBrowser` 在创建任何东西之前就抛了——这是正确行为。一个只能靠
启动浏览器才能验证的规则，最后就是一条不再被验证的规则。

**测试**：`tests/qr-session-cap.test.mjs` R26a–R26e（上限是小的正整数、有余量时不淘汰、满员时淘汰
最早到期的且只淘汰一个、积压九条一次裁到上限、非法上限退回真实上限）。全量 **1922 tests /
1921 pass / 0 fail / 1 skip / 105 文件**；地板 1921、105。

## R27 — `?force=1` 不该连并发限制一起跳过

**缺陷**：钱包路由有两层省功的机制——60 秒缓存，以及 R21 加的「一次最多读两个账号」。两层都
挡不住两次重叠的扫描。面板既定时轮询这个路由，又有一个刷新按钮会追加 `?force=1`；网络慢的时候
双击一下，或者一次点击正好落在轮询上，就会同时跑两趟整库扫描——每趟 `WALLET_CONCURRENCY` 个连接，
同一台机器、同一个端点。

**`force` 说的是缓存，不是并发**。同一个作用域的两个请求，如果其中一个已经在跑，它们加起来是一份
工作量。

**修法**：`src/web-routes-cloud.ts` 新增 `cloudWalletOnce(key, run)`（与 `runCloudCheck` 同形的
single-flight），按作用域分键；`src/web-routes.ts` 的钱包分支改为走它。**刻意不缓存已完成的结果**：
`?force=1` 的语义就是「再问一次」，用请求到达之前算出来的回答去应付它，正是这条要修的毛病。

**测试**：`tests/cloud-wallet-inflight.test.mjs` R27a–R27d（并发两次共用同一 promise 且只跑一趟、
落地后下一次真的重跑、不同作用域不串味、失败的扫描不会把作用域卡死）。全量 **1926 tests /
1925 pass / 0 fail / 1 skip / 106 文件**；地板 1925、106。

## R28 — 续期也是一次请求，而且它抢在闸前面

**缺陷**：`ensureFreshCredentials` 跑在节流闸**之前**——它签出来的 token 就是聊天请求要带的东西。
于是当租约落在续期窗口里，一轮用户对话会在网络上留下两个背靠背的请求：先是一次续期交换，紧接着
是聊天调用，中间没有任何间隔。聊天调用有闸，续期没有；而续期是**用户从没要求过**的那一次。

**为什么不能简单加闸**：续期是 advisory（`shouldRefresh` 只是根据租约算出来的建议）。它拿不到槽位
就跳过本次续期，让请求带着旧 token 出去——用户可能看到一次 401，但整轮对话不会因为一个状态文件
被锁住而失败。这个不对称（可以跳过槽位，绝不跳过续期）正是这几条用例要钉住的。

**修法**：`ensureFreshCredentials` 里在发起 `this.#refresh` 之前先 `await this.#pace(undefined)`，
拿到槽位立刻 `settle(id, true)`；**pacer 抛错一律吞掉**，继续续期。它只在「确实要续期」的分支里
取槽位，不需要续期的调用不会多占一个。

**测试**：`tests/cloud-renew-pace.test.mjs` R28a–R28e（续期先过闸再发出、pacer 拒绝也照常续期、
不需续期时不额外占槽、失败的续期不会被闸路径重试、错误分类不变）。
**测试踩坑（写测试时自己踩的）**：`shouldRefresh` 内部读的是真实 `Date.now()`，给适配器注入假时钟
只影响冷却记账，不影响租约判断；另外 `savedAt` 是**毫秒**、`expiresAt` 是**秒**，混用会让租约看起来
长达几十年，从而把后面每一条续期断言都变成空转。夹具改为锚在真实时钟上、两个单位分开写。
全量 **1931 tests / 1930 pass / 0 fail / 1 skip / 107 文件**；地板 1930、107。

## R29 — 后台续期循环会和自己撞车

**缺陷**：`startRenewalLoop` 用 `setInterval` 直接调 `renewDueAccounts`，没有任何重入保护。
一次 sweep 是「最多八个账号 × 3 秒间隔 + 每个一次网络往返」，足够长：端点卡顿、或机器睡眠后
恢复带着一整批到期 tick 醒来时，下一拍就在上一趟还没走完金库时开始，两趟会去续期同一批账号。
**用户没有触发这件事**，但登录端点看到的密度翻倍——正是风控在意的那一维。

**修法**：新增 `createSweepRunner(sweep)` 单飞包装（`running` 标志在任何用户代码执行之前就置位，
`Promise.resolve().then(sweep)` 调度、`finally` 解锁；抛错也解锁）。`startRenewalLoop` 改用它。
丢一拍是这里正确的失败模式：下一次只隔五分钟，而它本来要加入的那趟正在做同样的事。

**测试**：`tests/cloud-renewer-overlap.test.mjs` R29a–R29d（密集三拍只跑一次、落地后下一拍照跑、
抛错不卡死、stop 幂等且首拍前停住）。
**测试踩坑**：R29a 最初在 `run()` 之后立刻断言 `calls === 1`，但 body 是**调度**执行不是同步调用——
这恰恰是「先置位再跑用户代码」这条要求的可见证据，断言改到 `setTimeout(0)` 之后。
另一处：测试文件写成了 `.mjs` 却带着 `new Promise<void>(...)` 的 TypeScript 泛型，Node 直接
`SyntaxError: Unexpected token '>'`——`.mjs` 里没有类型。
全量 **1935 tests / 1934 pass / 0 fail / 1 skip / 108 文件**；地板 1934、108。

## R30 — 两扇窗同时保存策略，其中一次编辑会消失

**缺陷**：`writePolicy` 是读文件 → 合并补丁 → 整份写回，**没有锁**。同进程内两半都是同步的，
所以进程内看起来没问题；但控制台不止一个进程：桌面 app、第二个窗口、CLI、以及任何共用状态目录
的东西，各自读到旧文档、各自写自己的合并结果，后写的那次把前一次**悄无声息地回滚**，而两次都
报了「已保存」。而读侧是**故意宽容**的（坏文件降级成默认值），于是这个丢失连异常都不会有：
面板上只是某个开关自己弹回去了。

**修法**：`writePolicy` 整段读-合并-写包进 `withStateLock(`${file}.lock`, ..., { timeoutMs: POLICY_LOCK_TIMEOUT_MS })`
（4 秒——这是用户按保存键，可以比重试路径等更久，但不能被一个死进程留下的锁挂住）。
**锁要包住整个读-合并-写，不能只包写**：用锁外读到的文档算出来的合并，是同一个丢失更新换了个写法。

**测试**：`tests/pool-policy-race.test.mjs` + `tests/fixtures/policy-writer.mjs`——真实两个子进程，
各自「先读」→ 写 ready 文件 → 等 barrier 文件 → 再写补丁，父进程等两个 ready 都出现才放行。
**修复前连跑 5 次 5 次红**（每次都是先写的那次消失），修复后连跑 5 次全绿。
**测试踩坑**：第一版写成同进程 `Promise.all([writePolicy(...), writePolicy(...)])`，3/3 全绿——
因为两半都是同步的，根本没并发窗口。**同进程测试证明不了跨进程竞态**，必须真开子进程。
另外 `.mjs` 里不能写 `new Promise<void>`（TypeScript 泛型），Node 直接 `SyntaxError`。
全量 **1937 tests / 1936 pass / 0 fail / 1 skip / 109 文件**；地板 1936、109。

## R31 — 活动日志的上限写在字节里，执行在字符上

**缺陷**：`appendActivity` 用 `statSync(file).size`（字节）判断该不该裁剪，然后用
`text.slice(text.length - MAX_BYTES / 2)` 在**字符串**上裁剪。UTF-8 下一个汉字三字节，「保留一半」
实际保留的字节数可以到三倍。实测（用这个金库里真实的中文标签 `万啸徽昌会秘书处`）：文件停在
**262,812 B**，比文档承诺的 256 KB 上限**多 668 字节**，而这是控制台每次打开活动页都要整份读的文件。

**修法**：改成在 Buffer 上切（`raw.subarray(raw.length - keep)`），再从切出的片段里找第一个
`0x0a` 从整行处开始。换行符在 UTF-8 里是一字节，所以从一个换行之后开始永远不会劈开多字节字符。

**测试**：`tests/activity-byte-bound.test.mjs` R31a–R31c。修复前 R31a/R31c 红（262,812 / 262,818 字节）。
**测试踩坑**：① 第一版在 `.mjs` 里写了 `const { readFileSync } = require('node:fs')` —— ESM 没有 `require`；
② 第一版只追加 400 条，文件压根没到上限（238,090 B），测试会假绿，改成 4000 条才真正走到裁剪分支；
③ 中途怀疑「每次 append 都整份重读 = O(file)」，实测 30,000 次追加后尺寸稳定在 215 KB 左右，说明裁剪
确实生效，**真正的问题只是字节/字符单位错位**，别把结论说大。
全量 **1940 tests / 1939 pass / 0 fail / 1 skip / 110 文件**；地板 1939、110。

## R32 — 导入活账号时会话读的是「这台机器」的金库，不是调用方指定的那个

**缺陷**：`importLiveAccount(options)` 和其它金库 mutator 一样接受 `{ home, env }`，HTTP 路由也确实把请求
上下文传进来了。但它内部调的是 `readCredentials()`——**不带参数**，于是 `defaultCookieDb()` 去读
`process.env`，而不是 `options.env`。在便携 profile、第二个 Windows 账户、或任何把 APPDATA 指到别处的
测试里，导入会静默去读这台机器**真实**的 cookie jar —— 正是调用方想避开的那一个。

更麻烦的是它让这条路径**根本没法测**：要走到它就必须碰真实 profile，所以一直没人发现。

**修法**：`readCredentials(options.env ? defaultCookieDb(options.env) : undefined)`——有 `env` 就按它解析
路径，没有就保持原来的无参默认，所有既有调用方行为不变。

**测试**：`tests/import-env.test.mjs` R32a–R32c（路径按 APPDATA 走、导入真的读到指定 jar、空 env 时
fail-closed 抛 `MARVIS_AUTH` 而不是回落到真实 profile）。修复前 R32b 红（`code: 'MARVIS_AUTH'`——
它去读了真实机器上的 jar 而那里没有这个夹具账号）。
**测试踩坑**：`.v2-test/targets/cloud-credentials.js` 里没有 `writeCookieDbForTest` 这种测试缝，我最初
在测试里 import 了一个不存在的东西；改成在测试文件内直接用 `node:sqlite` 的 `DatabaseSync` 建一张
Chromium 形状的 `cookies` 表（参照 `tests/cloud-credentials.test.mjs:54-57` 的写法）。
全量 **1943 tests / 1942 pass / 0 fail / 1 skip / 111 文件**；地板 1942、111。

## R33 — 降级过的闸门要能重新升回来（v1.24.22）

**缺陷。** v1.24.2 教会了 `CloudPacer` 在 `cloud-pace.json` 拿不到锁时退回进程内时钟。方向是对的：节流是叠在「本来会成功的请求」之上的优化，它自己的账本不能成为整轮对话失败的理由。但它没学会怎么回来 —— `#degraded` 一旦置位就再不复位，任何一次 750 ms 的锁超时都会把这个进程**永久**逐出共享时钟。

**后果正是闸门本来要防的事。** 两个 DSH 窗口各自按「2 秒一个请求」自我节流，合起来就是 1 秒一个；而且这份漂移会跟着进程活到底。降级是安全阀，永不关闭的安全阀就是泄漏。

**修法。** `CLOUD_PACE_RECOVER_MS = 30_000`：降级期间每过一次这个窗口试一次 `#recover`，成功就把私有账并进共享文件并复位，失败就把下一次尝试再推后一整个窗口。

两个数必须在合并时活下来：

- `nextAllowedAt` 取两边最大。否则刚回到共享时钟就把自己已经承诺过的间隔塌成「现在就能发」。
- 分钟桶取并集。一个在降级期间已经发满 10 次的进程，回到一份写着 0 的文件上，会被允许在同一分钟再发 12 次 —— 这正是天花板要挡的那一波。这里宁可多算：桶自己会滚过去。

**为什么不每轮都试。** 一次 `#recover` 就是一次最长 750 ms 的锁尝试，方在每个请求前面比它想强制的节流还慢。R33c/R33d 就是钉这两条的：窗口内一次都不许试；试失败要重新计满一整个窗口，而不是清空。

**测试。** `tests/cloud-pace-recover.test.mjs` R33a–R33e（5 条）。R33a 证明窗口过后确实回到文件；R33b 证明间隔 40 秒时恢复不是「立刻发」；R33c 证明窗口内零锁尝试；R33d 证明失败要重计窗口；R33e 证明分钟额度不会被恢复重置。五条在修复前全红（`FILE_AFTER_RECOVERY ABSENT`），修复后 5/5。

基线：1948 tests / 1947 pass / 1 skip / 112 文件。

## R34 — 金库的锁还没学会 R25 那一课（v1.24.23）

**缺陷。** R25 给共享状态锁（`withStateLockSync`）补上了一条规则：**mtime 老只是必要条件，不是充分条件** —— 必须再证明持有者真的不在了，才能回收。金库有自己的一套锁（v1.24.1 R3 的 `withVaultLock`），写在 R25 之前，`reclaimIfStale` 仍然只看年龄：超过 20 秒就抢。

**为什么这个顺序很糟。** 抢锁的代价和文件里装的东西成正比。`cloud-accounts.json` 装着每一条 access token 和 refresh token，是这套插件里唯一「弄坏了没法从别处恢复」的文件。一个只是慢的写入者（被挂起、被 checkpoint、笔记本睡眠醒来后时钟跳了一大截）会眼看着自己的锁被拿走，然后两个写入者交错写同一份金库。

**修法。** 把 `state-store.ts` 已经验证过的那套判据搬过来，三个条件全部满足才回收：

1. mtime 超过 `VAULT_LOCK_STALE_MS`（20 秒）；
2. 锁文件里读得出 `pid`；
3. `holderIsGone(pid) === true` —— 只有 `process.kill(pid, 0)` 抛 `ESRCH` 才算「证明已死」。

读不出 pid、读不出文件、pid 就是自己、或者 `kill` 抛的是 `EPERM`（存在但属于别的用户）一律**不回收**。往「还活着」错，代价是一个轮询周期；往「已经死了」错，代价是两个写入者同时改金库。

**为什么不复用 `state-store` 的 `reclaimSync`。** 那个函数是私有的、和 `fsDefault` 绑定、并且带着 `withStateLockSync` 的 `staleMs` 默认值。金库这边有自己的 `VAULT_LOCK_STALE_MS`（20 秒）和 `VAULT_LOCK_POLL_MS`（15 ms），把两者强行合并只会让其中一个的调参变成另一个的意外。复制一份 18 行的判据，比耦合两个生命周期不同的锁便宜。

**测试。** `tests/vault-lock-liveness.test.mjs` R34a–R34d（4 条）。R34a 用本进程 pid 造一把「两分钟前」的锁，证明它不会被抢、文件也没被动过；R34b 用 `0x7ffffff0`（不可能存在的 pid）证明真死的锁仍能回收；R34c 用空锁文件证明「读不出 pid」按活的处理；R34d 用「死 pid + 新鲜 mtime」证明年龄与存活缺一不可。修复前 R34a/R34c 红（2 pass / 2 fail），修复后 4/4。

基线：1952 tests / 1951 pass / 1 skip / 113 文件。

## R35 — 崩溃的写入把整份金库留在了旁边（v1.24.24）

**缺陷。** `writeCloudAccounts` 先写 `.tmp-<pid>-<hex>`，再 rename 就位。进程若在两步之间死掉，那个文件留在原地 —— 而它是**整份金库的逐字节副本，含每一条 access token 与 refresh token**，躺在用户自己选的状态目录里。

`discardStaging()` 本来就是为这件事写的，但两个原因让它一直是摆设：

1. **它找错了名字。** v1.24.1 R3 把临时名从 `.tmp-<pid>` 改成 `.tmp-<pid>-<hex>`（同一个进程里两个写入者会撞同一个临时路径），函数里还写着旧形状，从此一条都匹配不上。
2. **它从来没被调用过。** 全仓库除了定义处零引用，所以连它「本来能扫到」的那批旧残留也一直在。

**修法。** 重写扫描规则并按正确位置接上：

- 只认 `.tmp-` 形状，其他同目录文件（`cloud-pool.json`、用户自己的 `.bak`）一概不碰；
- **本进程的暂存文件跳过** —— 那不是垃圾，是此刻正在进行的写入（续期循环存一个账号、控制台改名另一个，两条都在本进程内）；
- 在 `apply()` 里、`dshHome()` 之后调一次，外面包 try/catch：状态目录读不出来是控制台要报的事，不是拒绝加载插件的理由。

**为什么必须由「下一个进程」来做。** 崩溃的那个进程没有机会清理自己。这件事在时间上的唯一正确位置就是启动那一刻 —— 早了没有目录，晚了文件已经陪着用户过了几个星期。

**测试。** `tests/vault-staging-sweep.test.mjs` R35a–R35d。R35a 造一个「死 pid + 当前命名」的残留证明它被扫掉（修复前红）；R35b 证明本进程的 in-flight 暂存不会被误删；R35c 证明同目录的其他文件不受影响；R35d 证明正常写入不留残余。

基线：1956 tests / 1955 pass / 1 skip / 114 文件。

## R36 — 一个换行符就能让一个账号永久坏掉，而且报错说不出是谁（v1.24.25）

**缺陷。** 每条记录里的 `openid` / `accessToken` / `refreshToken` / `guid` 最终都会变成 HTTP 头
的值，而金库对它们**不做任何检查**。实测三种情形：

| 值 | `new Request(...)` 的结果 |
|---|---|
| `'tok-abc\n'` | 静默通过，undici 把换行吃掉（请求发出去了，但金库里的值和实际发出的值不是一个东西） |
| `'tok-abc\r\nX-Injected: 1'` | **抛 `Headers.append: ... is an invalid header value`** |
| `' \r\n\t '` | 抛同样的错，而且这条记录被当成「有这个账号」列进控制台 |

第二、三行的后果比「发不出去」更糟：抛的是 TypeError，`toFailure` 把它折成
`MARVIS_INTERNAL`，而 `EMPTY_RESPONSE`/`RATE_LIMIT`/`SERVER`/… 那份可重试清单里**没有它**、
`cloudSwitchableOn('MARVIS_INTERNAL')` 也是 false。于是一个坏掉的记录**让每一轮对话都失败，
既不能重试、也不能换号，而池子里另外七个账号一直空转**，控制台还把这条记录显示为「可用」。

现实里拿到这种值的方式很普通：token 从文件读出来忘了 `.trim()`，或者从终端复制时带上了
行尾。而被剥掉行尾的那串，通常恰好就是正确的 token。

**修法。** 在金库这一个边界上清洗（`src/cloud-accounts.ts` 新增导出 `headerSafe`）：

- 去掉 C0（`\u0000-\u001f`）、DEL 与 C1（`\u007f-\u009f`）控制字符，再 `trim()`；
- `normalizeRecord` 用它清洗 `openid`/`accessToken`/`refreshToken`/`guid`/`qimei36`，
  **并且清洗之后再判断「空」** —— 一个只剩空白的东西不再是凭据，记录因此被丢弃（与既有
  「空 token 不算账号」的规则一致）；
- `updateAccountTokens` 用它清洗续期写回的 token，`credentialsFromAccount` 也用它，
  这样无论记录从哪来（金库、导入、测试桩），交给 HTTP 层的值都是同一个保证。

选「清洗」而不是「拒绝记录」：拒绝会悄悄吞掉一个用户刚登录成功的账号，而清洗几乎总是
把值恢复成可用的形态；只有清洗后什么都不剩时才丢弃，那才是真的没有凭据。

**测试。** `tests/vault-header-safe.test.mjs` R36a–R36e：行尾换行被剥掉且凭据构造一致；
内嵌 `\r\n` 与 `\u0000` 被清掉且不再可能出现换行；纯空白 token 使记录被丢弃而另一条保留；
续期写回的值落盘前已清洗并能原样读回；普通值（含前后空格）行为不变。
修复前该文件红（`headerSafe` 不存在，且探针实测 `TOKEN_JSON "tok-abc\n"`）。

基线：1961 tests / 1960 pass / 1 skip / 115 文件；导出面 `modules=57 bindings=445`。

## R37 — 结构闸先红了：路由文件撞到 500 行（v1.24.26）

**这不是猜出来的缺陷，是闸拦下来的。** v1.24 的几轮（R14 的检查间隔、R23 的 single-flight、
R27 的钱包 single-flight）把 `src/web-routes-cloud.ts` 推到了 **513 行**，超过结构闸的 500 行
预算。闸本身是对的：这个文件的职责是「把云端能力投影成 HTTP 载荷」，它不该同时承担 JSON
报文解析。

**修法。** 把三样东西搬到 `src/web-routes-util.ts`，那里已经住着 `failure`/`sendJson`/
`parseDays`/`isLoopback` 这些同层级的路由管道：

| 搬家内容 | 新名字 / 新签名 |
|---|---|
| `const MAX_BODY = 16 * 1024` | `export const CLOUD_BODY_MAX_BYTES` |
| `interface ReqLike` | `export interface JsonBodyRequest`（结构类型，测试可传桩） |
| `readJsonBody(req)` | `export function readJsonBody(req, maxBody = CLOUD_BODY_MAX_BYTES)` |
| `requireString(body, key)` | `export function requireString(body, key)` |

`maxBody` 现在是参数而不是模块常量：搬出去之后它第一次有了第二个调用者的可能，而把它写死
就等于让「换个上限」变成改 util。旧的动作读取器（`web-routes-actions.js` 的 256 KB）保持不动
——那是另一个用途，合并会让一边的调参成为另一边的意外。

`CloudRouteContext` 留在原处：它是云端路由的输入契约，不是管道。

**第一次搬家失败了，值得记下来。** 第一版用两段标记切片，把 `MAX_BODY` 与 `ReqLike` 之间
**整段**（包括 `CloudRouteContext` 接口）一起搬走，并且把 `MAX_BODY` 全量替换成 `maxBody`
导致函数签名里没有这个参数。`pnpm typecheck` 立刻报出来，我从备份还原后改用「按标记精确删除
+ 手写目标实现」，而不是「移动文本再改名」。**跨模块搬家要重写目标，不要搬字符串。**

结果：`src/web-routes-cloud.ts` 513 → **457 行**，`STRUCT_GATE files=33 max=499 limit=500`；
导出面 `modules=57 bindings=448`（新增三个值导出，`JsonBodyRequest` 是类型不进绑定计数）。

基线：1961 tests / 1960 pass / 1 skip / 115 文件（行为零变化 —— 这一轮没有新增测试，闸和既有
的 1960 条就是验收）。

## R38：上限是「六十秒」，不是一个桶

**症状。** 节流闸的每分钟上限记在两个字面量分钟桶里：`minuteStart` 是这一桶第一次放行的时间，
`minuteCount` 是桶里放行了几个。桶从**第一次使用**起算，所以它既不对齐墙钟，也不滑动。后果是
天花板会漂：桶在 `S+60s` 过期，而最后几次放行可能就发生在过期前一秒 —— `S+60s` 那一刻闸认为
「新的一分钟，全新的十二个名额」，但距离上一次放行只过去了一秒。

实测（本轮的 R38a）：闸按 2 秒的间隔连续放行，任意一段**闭区间** 60 秒内最多出现 **13** 次
放行，而上限写的是 12。差一个不算灾难，但它是「上限」这个词的第一次破例，而且这个网关被拦
过一次 5 个半小时，破例的方向恰好是危险的那一边。

**修法。** 状态里多一个 `recent: number[]`：窗口内每一次放行的真实时间戳，升序。判定改成
「最近 60 秒内已放行 ≥ 上限就等，等到最早那次离开窗口为止」；`minuteStart`/`minuteCount` 保留，
但只用来读**旧版本写下的文件**（升级的瞬间不能凭空多给一桶）。写入时按窗口裁剪，数组不会长大
到一天；读取时把负数、NaN、非数字、未来时间戳一律丢掉 —— 未来时间戳如果被信任，一次时钟回拨
就能把闸永久冻住。

**教训。** 固定窗口和滑动窗口在「平均速率」上等价，在「任意时刻的密度」上不等价；对方数的是
后者，所以我们必须数后者。

**红在哪。** R38e（垃圾时间戳）与 R38f（写入时裁剪）在 v1.24.26 上失败；R38a–R38d 是回归
护栏，两边都通过 —— 它们守的是修好之后仍然成立的性质，不是这一次的 bug。

## R39：没发出去的请求不该花掉额度

**症状。** `settle(id, false)` 是 v1.24.11 加的：`prepare()` 会在任何字节离开之前抛错（beacon
addon 缺失、uskey 太短、活 cookie 被客户端锁住），所以预留的槽位必须还回去。它还回去了
**间隔**，但没有还**额度** —— 那次放行已经在 `minuteCount` / `recent` 里记了一笔。

于是：十二次「签票失败」就把上限用光了，而端点一个请求都没收到。之后整整一分钟闸显示「已限流」，
真相是「什么都没发」。这个组合不罕见：客户端升级后旧 addon 目录被删的那一刻，正是用户会连点
重试的时刻，而那正是最容易触发它的场景。

**修法。** 每个槽位记住自己占用的时间戳（`#slotAt`），`settle(id, false)` 里把那一笔从
`recent` 里删掉一次（`removeOnce`，删最后一个匹配，因为间隔配成 0 时两次放行可以同毫秒）、
`minuteCount` 减一，降级路径同样从 `#localRecent` 里还。归还失败只降级不抛错 —— 它跑在一个
已经在报告自己错误的失败路径上。

**教训。** 「预留」和「使用」是两个事件，账本必须能区分；只要有一个路径只撤回了其中一个，
另一个就会慢慢攒成「闸以为很忙，实际很闲」。

**红在哪。** R39a（十六次归还之后额度仍是满的）与 R39c（同一个槽位归还两次不会多退）在
v1.24.26 上失败。

基线：1971 tests / 1970 pass / 1 skip / 117 文件。

## R40：未来时间的桶不会自愈，只会越陷越深

**症状。** 一台真机上 `~/.dsh/marvis/cloud-pace.json` 长这样：

```json
{ "minuteStart": 1800000060000, "minuteCount": 276, "recent": [], "lastSentAt": 1796178690288 }
```

`1800000060000` 是 2027-01-15 —— 一次测试跑把自己写状态时的时钟带进了真实状态目录。`recent`
是空的（那一分钟早已过去），于是每个新请求都走「旧文件」那条分支。

`paceDecision` 已经不信任它了：桶的时间戳在**未来**不可能是诚实的桶，一律当过期，机器照常发
请求 —— 所以用户不会察觉。但 `paceCommit` 只测 `now - start >= MINUTE_MS`，对未来的时间戳
这个差是**负数**，永远不满足，于是判定「桶还活着」，`minuteCount` 从 276 一路 277、278 涨上
去，`minuteStart` 永远停在 2027。

**为什么不能算「只是难看」。** 两件事：

1. 回滚到任何信任旧桶的版本，它会照着 `1800000060000 + 60000 - now` 睡下去 —— 换算过来是
   三十多天。一个字段把整台机器锁死一个月，而这台机器上没有任何东西能提示为什么。
2. 出事时人会去读这个文件。一个写着「本分钟已用 276 次、开始于 2027 年」的文件，比没有文件
   更坏 —— 它会让人去查一个不存在的问题。

**修法。** 一行：`paceCommit` 用与 `paceDecision` 完全相同的三判据（没有起点 / 起点在未
来 / 起点已过期）。未来的桶按过期处理，于是第一次提交就把 `minuteStart` 拨回现在、计数从 1
重新开始 —— 文件在正常使用中自愈，不需要谁去手动删它。

**代价。** 时钟真的往回调过的那台机器，会提前放行一次请求。一次，不是一分钟。

**教训。** 同一个判据写在两个函数里，就一定会有一边先改。两处对「过期」的定义一旦分叉，
症状不是报错，而是某个计数器悄悄失去复位能力 —— 这种缺陷在测试里表现为「两边都通过」，在
现场表现为「这个数字一直在涨」。

**红在哪。** R40a（提交后桶要拨到现在、计数为 1）、R40b（自愈之后上限重新可用：十二次仍被
拦）、R40c（五种时间戳形态下两个函数的判断必须一致）在 v1.24.27 上失败；R40d（正常过期仍
从 1 重开）与 R40e（活着的桶不动起点）是回归护栏，两边都通过。

## 接下来不再凑轮数

50 轮的清单是「我说要 50 轮」，不是「现场有 50 个问题」。做到第 40 轮，剩下的候选已经明显
弱于前 40 条：多数是「可以更严」，不是「已经出错」。继续按编号往下做，产出会变成给我自己
找活干。

改成**按信号触发**：

- **什么算信号。** 真实出现过一次 429 / 冷却；一次账号切换（`activity.jsonl` 的 `switch`）；
  一次金库或节流锁冲突；一份状态文件出现自相矛盾的值（像 R40 这样）；一次真实的请求失败且
  用户能看见。都要能在磁盘上找到证据，不是推演出来的。
- **一轮做什么。** 把那次现场变成一条会红的测试（用当时的状态文件内容或同等形状的夹具），
  再修，再证明它红了又绿了。
- **没有信号时。** 不新增轮次。宁可这个文件停在这里，也不写没有现场支撑的改动。

R40 就是这条规则的第一例：它不是从清单里挑的，是从 `cloud-pace.json` 里那两行数字读出来的。

基线：1976 tests / 1975 pass / 1 skip / 118 文件。

## R41 — 「今日」是 UTC 的今日，不是你日历上的今天（v1.24.29）

**症状（用户可见）**：总览页「今日已用」在本地 00:00–08:00 之间显示的是**昨天**的数字；08:00 一到又突然掉到接近 0，而人从昨晚九点就一直在用。

**根因**：`src/usage.ts:138` 的 `dayKey()` 是 `new Date(now).toISOString().slice(0, 10)`，纯 UTC。在 UTC+8 的机器上：

- `2026-12-02 07:30` 本地 → `dayKey` = `2026-12-01`（卡片说「今日」，其实是昨天那一格）；
- 一整天里，本地的一天被切成两段，落在两个不同的 UTC 日里。

实测（同一台机器）：`AT_0730_LOCAL utc_key=2026-12-01 local_date=2026-12-02`。`src/budget.ts:70` 里还有第二份独立复制的 UTC 实现，`readBudget` 又从 `state.days?.[date]` 取当日明细，所以读数、闸门、明细三处一起错位。

**为什么不直接把 `dayKey` 改成本地**：`usage.json` 里已经有几周的 UTC 键历史。改写键等于把过去每一天悄悄挪了位置，而且同一格会同时装进两个不同的窗口。历史不该被重新解释。

**修法（双日历并存）**：

1. `src/usage.ts` 新增 `localDayKey(now, offsetMinutes?)` —— 偏移可注入，测试不必依赖 runner 的 `TZ`。
2. `UsageState` 新增 `localDays`（本地日桶）。`recordTurnUsage` 一次写入两处：`days[utcDate]` 保历史，`localDays[localDate]` 给「今天」和预算用。
3. 预算增加标记 `BUDGET_BASIS = 'local-day'`；`migrateBudget` 重建时优先 `localDays[today]`，缺失才回退同日期字符串的 UTC 桶（它覆盖的也是 08:00 之后那一段，是同一段时间的近似，而不是另一天）。
4. `summarizeUsage` 用 `{ ...days, ...localDays }` 合并：同一天本地桶胜出，只有 UTC 桶的历史日照样留在趋势里。
5. `budget.ts` 的 `todayKey()` 改为 `localDayKey(now)`，`readBudget` 的当日明细改为 `localDays[date] ?? days[date]`；`web-routes-views.ts` 的 `budgetView` 也改用本地日比较 —— 否则它会在凌晨把本地日与 UTC 日相比，直接报 0。

**顺带堵上的一个洞**：`localDays` 此前不在任何形状校验里。现在 `daysShapeError` 会检查它，`checkBudgetFile` 在严格模式下按 `STATE_CORRUPT` 拒绝（它承载预算数字，读不出来就等于「今天没花过钱」）；`budgetFailClosed: false` 的宽松模式则先丢掉坏桶再重建，逃生阀仍然有效。

**刻意不改**：`limiter` 的 429 日计数、`snapshots`、`daily` 仍用 UTC 日 —— 它们是内部计数器，重置时刻用户看不见，改它只会移动语义而不修任何可见问题。

**测试** `tests/usage-local-day.test.mjs` R41a–R41g（7 条，全部与 runner 的时区无关：期望值一律由 `localDayKey` 现算或显式偏移）。红-绿：把 `src/usage.ts`、`src/budget.ts`、`src/web-routes-views.ts` 换回 `v1.24.28` 的字节（只为保留新名字加了两行同义 shim）→ **6 条全红**（R41g 是后加的，在旧字节上同样红）；修复后 7/7。

**踩坑**：
- 第一次把「回退到 UTC 桶」写成「仅当文件完全没有 `localDays` 字段」，结果 `writeUsageFile` 会补上 `localDays: {}`，回退永不触发，`BM09` 里那条 10000 的旧计数被原样保留、直接超额拒绝。改成「本地桶缺失就回退同日期的 UTC 桶」。
- `BM02` 与 `U206` 两个既有 fixture 把「已经写好的计数」当成无标记状态，迁移后按设计被重建一次。给 fixture 补上 `basis` 才符合当前格式 —— 迁移的行为是对的，是 fixture 描述的是旧文件。
- `summarizeUsage` 的返回值键叫 `days`，不是 `rows`。
- R41g（播种）：只把 UTC 桶搬到本地桶还不够。第一次实现是「本地桶缺失就从空开始记」，结果真机 `usage.json` 上 `localDays["2026-12-02"]` 只有 12,288，而同一时刻 UTC 桶是 1,642,493 —— 卡片上的「今日已用」从一百多万掉到两万，一个设了日上限的用户会凭空多出一整天的额度。改成：本地桶首次创建时，如果**日期字符串相同**（本地与 UTC 同一天，也就是本地 08:00 之后），先用 UTC 桶的拷贝播种再累加本次 turn。这个近似只会少算本地午夜到八点那一段，不可能把别的日子算进来；跨日期（本地 00:00–08:00）时两个桶本来就属于不同的日子，不播种。

## v1.24.30：锁的主人证明了不在，就不该再等二十秒

**信号**（不是推演）：`C:/Users/WX247/.dsh/marvis/` 里 `limiter.json.corrupt-1796119761714` 与 `cloud-pace.json` 的教训已经说明状态文件会留下残骸；这次是同一个问题在锁上 —— 三把锁都要「旧 + 死」两个条件，而每个等待方的预算都比「旧」短。

| 锁 | 等待方放弃 | 回收所需年龄 |
| --- | --- | --- |
| 金库 `withVaultLock` | 4 s | 20 s |
| 状态 `withStateLockSync` / `withStateLock` | 5 s | 30 s |

**症状**：进程在临界区里被杀（强制退出、更新器换版本、调试器暂停）之后，锁文件里的 pid 立刻就是死的，但接下来 20–30 秒里，**幸存进程的每一次写都会失败**：需要预算检查的那一轮被 `STATE_LOCK_TIMEOUT` 拒绝，刚刚续期成功的凭据不会被写回金库（那条路径故意吞掉错误）。实测：播一个「新鲜 mtime + 死 pid」的金库锁，`renameAccount` 在 4.0 s 后失败；同样的状态锁让 `checkBudgetFile` 在 5.0 s 后失败。

**根因**：年龄被当成了充分条件的一半，但它在死 pid 这个方向上不提供任何证明。R34 的理由是「防止 pid 被外来进程复用」——可 pid 被复用时 `process.kill(pid, 0)` 返回的是 **活着**，锁无论多旧都不会被抢，年龄在这儿是多余的；而 ESRCH 只可能来自「这个进程真的不在了」。真正需要年龄兜底的是**读不出 body** 的锁（没有 pid 就没有证据），这条规则原样保留。

**修法**（三处，规则统一为「可证明已死即可回收」）：

1. `src/cloud-accounts.ts` 的 `reclaimIfStale`：先读 body 拿 pid，`holderIsGone(pid) === true` 就 rename-aside 回收；`VAULT_LOCK_STALE_MS` 常量随之删除（不再有第二个判据）。读不出 body 或文件不存在的老行为不变（不存在 → 立刻重试 open）。
2. `src/state-store.ts` 的 `withStateLock`（异步）：`observed.stat && holderGone === true` 就回收，保留 inode + mtime 的身份复核（防止删掉别人刚建的新锁）。
3. 同文件的 `reclaimSync`（同步，金库以外的状态锁都走它）：去掉年龄前置，只认 liveness；`withStateLockSync` 的 `staleMs` 选项保留但不再参与判定（注释说明）。

**测试** `tests/lock-liveness-budget.test.mjs` R42a–R42e（5 条）：

- R42a / R42b：死 pid 的新鲜锁 → 金库写与预算检查都要在 3 s 内完成（红：4.0 s / 5.0 s 超时）；
- R42c / R42e：活进程（真起一个子进程）持有新鲜锁 → 仍然 `STATE_LOCK_TIMEOUT`，不许抢；
- R42d：读不出 body 且 mtime 很旧 → 仍然不回收（R34c 的回归）。

红-绿：新文件在旧字节上 **2 红 3 绿**（两条护栏本来就该绿），修复后 5/5。

**被改写的旧断言**（都是编码了旧规则，不是回归）：

- `tests/vault-lock-liveness.test.mjs` 的 R34d 从「新鲜 + 死 pid 不回收」改为「回收」，标题标注 superseded by R42a，并说明年龄为何是多余的那个条件；
- `tests/v2-core-state-store.test.mjs` D130 与 `tests/limiter.test.mjs` L10 播的是 `pid: 1`（Windows 上不存在）用来制造「活锁」——现在会被立刻回收。改成 `process.pid`（按定义活着），它们测的「等满预算再超时」才重新成立。

**顺带记下的实测**（不是这一版修的）：4 个进程 × 25 次金库变更，共 100 次写入，0 失败、3 个账号一个不少，p50 4.1 ms / p95 51 ms / max 222 ms、吞吐 172 ops/s —— 金库锁在真实并发下的排队是健康的，问题只在「持有者已死」这一条路上。
## v1.24.31：同一把锁，只留一份实现

**信号**：这是 R42 的余波，不是新发现的缺陷。R42 修好后我核对代码，发现「可证明已死即可回收」这条规则当时存在于三处，而 R42 只改到两处；金库那份是逐行复制品，只是因为它的文件名和常量不同，没被一起改。这类重复的成本不是行数，是「下一次修改会不会漏」。

**改了什么**（净删 56 行）：

| 位置 | 之前 | 之后 |
| --- | --- | --- |
| `src/state-store.ts` | 私有的 `reclaimSync` | 导出的 `reclaimLock`（唯一实现） |
| `src/cloud-accounts.ts` | `reclaimIfStale` + 本地 `holderIsGone` 副本 | `import { reclaimLock } from './state-store.js'` |

`reclaimLock` 的 doc 写清了判据与代价：活 pid 无论文件多旧都不回收（pid 被复用时 `kill` 回答「活着」，年龄在这个方向不提供证明）；读不出 body 的锁不猜（没有 pid 就没有证据）；ESRCH 是唯一的「不在」证明。

**行为**：零变化。改的是「规则写在哪」，不是「规则是什么」。

**验收**：

| 项 | 结果 |
| --- | --- |
| 新测试 | R42f（1 条，直接钉住共享原语：死 pid 回收 / 活 pid 不动 / 坏 body 不猜 / 缺文件视为已释放） |
| 锁相关三文件 | 14/14（R25a–d、R34a–d、R42a–f） |
| 全量 | 1989 tests / 1988 pass / 0 fail / 1 skip / 120 文件 |
| 导出面 | 57 模块 / 451 绑定（新增 `reclaimLock`） |
| 回滚 | 一个提交、一个 revert；1.24.30 的 tgz 仍在 `.study/marvis-pkgs/` |

## v1.24.32：额度是额度，「可用」是可用

**信号**（真实发生，不是推演）：2026-12-02 用户截图里，当前账号 `kMt8` 显示 `0 / 10,000,000`，同一行挂着绿色「使用中」和灰字「未检查」，总览卡写着「**8 / 8 个可用**」，而所有对话都返回 `402 / 3000001 用户名下token不足`。另外七个账号各有 10,000,000 额度，一个都没用上，界面上也没有任何一处说「你可以切过去」。

当时逐项核实过的四件事：

1. 钱包端点确实回报 `used 10,000,000 / avail 0`（不是插件算错）；
2. 用该账号发真实请求得到 `402 / 3000001`（服务端自己说没额度）；
3. 用另一个账号发同样请求得到 `stop`，钱包随即 `used 133` —— 计费约 1 token ≈ 1 额度单位，结算有延迟；
4. `pool-policy.json` 里 `autoSwitch:false`（v1.22 起默认关），所以 `switchOnQuota:true` 没有生效。

结论：**检测没有问题，是「可用」这个词被用错了**。`cloud.usable` 只算「未过期且未被 bench」，与额度无关；行上的绿色 pill 只说「它是当前账号」；而换号的入口是账号名本身那个按钮 —— 一个看不见的可点区域，用户当然会当成「没有这个功能」。

### 改了什么

| 位置 | 之前 | 现在 |
| --- | --- | --- |
| 账号行徽标 | 额度为 0 仍只有绿色「使用中」 | 追加红色「已用尽」（`dcm-badge-danger`），行左侧红边（`dcm-cloud-row-out`），`data-exhausted="1"` |
| 总览云卡片 | `usable / total`，`usable` 与额度无关 | 有钱包回答时用 `funded / total`，hint 追加「· N 个已用尽」；钱包没回答才回退旧口径 |
| 当前账号耗尽 | 没有任何提示 | 红色横幅「当前账号额度已用尽 · 切到 X（剩 N）就能继续对话」+ 一键切换按钮 |
| 换号入口 | 只有账号名那个按钮 | 整行可点（`dcm-cloud-row-pick`）+ 每行一个显式「换到这个」按钮；点行内的按钮不会误触发换号 |
| 402 文案 | 只说余额不足 | 追加「自动换号已关闭：在「云端账号」页点任意一行即可切换，或把自动换号打开。」（只在策略确实关着时加） |

### 三个判断

1. **「读取失败」不等于「没有额度」**。`exhaustedCredits()` 只在 `ok === true && avail <= 0` 时为真；钱包拒绝回答时行上继续显示「未检查」，否则会把一个没被问过的账号判成空的。`fundedCount()` 同理，未回答的行既不进 funded 也不进 exhausted。
2. **徽标必须由回答它的人拥有**。绿色 `dcm-badge-on` 表示「在用」，红色 `dcm-badge-danger` 表示「用了会失败」，两者可以同时出现（当前账号 + 已用尽），因为它们回答的不是同一个问题。这也解释了为什么不能把「使用中」直接染红：那会让 inactive 的行也看起来像坏的。
3. **提示要落在用户能动手的地方**。适配器读不到 `pool-policy.json`（那是插件外壳的职责），所以 `quotaHint` 是一个回调而不是常量：外壳知道策略、也知道有没有退路，适配器只负责把它接在 `402` 后面，且**只接在 QUOTA 上**——风控 403 后面挂一句「切账号」会把人引向错误的动作。

### 测试

- `C69`（client）：`exhaustedCredits` 四分支；空钱包行出红徽标与红边；当前行不可点、不给切换按钮；非当前行 `onClick` 切换、点行内按钮不切换、显式按钮也切换。
- `C70`（client）：`fundedCount` 的 5 行混合输入（含 `ok:false` 与缺字段）→ `{funded:2, exhausted:1, answered:3, total:3}`；全拒绝时 `answered:0`；`total` 不小于库的大小。
- `C71`（client）：当前账号耗尽且有满额度备选 → 出横幅、文案含问题与备选额度、带切换按钮；钱包拒绝回答 → 无横幅；当前账号还有额度 → 无横幅。
- `C-ADP54`（adapter）：`quotaHint` 的句子接到 402 文案后且 provider code 保留；回调返回 null 时不加；风控 403 上不出现这句话。

红-绿：把 `cloud-adapter.ts` / `index.ts` / `cloud-parts.tsx` / `cloud.tsx` / `overview.tsx` / `styles.ts` 换回 `HEAD` 字节（两个新函数补空壳以保证可编译），**4/4 全红**；恢复后 4/4 绿。

### 数值

- 全量：`1989 → 1993 tests`，pass `1992`，skip `1`，文件 `120`；
- 钱包实测：`kMt8 used 10,000,000 / avail 0`，`7786 avail 10,000,000`；一次真实请求入账 `133`（input 31 + output 73 + reasoning 55）；
- 今日（本地日）累计：`input 13,094,384 + output 3,373,819 = 16,468,203`，`cached 387,566,464`（缓存不计入预算）；
- 现场处置：`POST /marvis/cloud-select` 把当前账号切成 `9FEB`（`avail 10,000,000`），用户立刻可用。

### 顺带：面板文件撞到 500 行预算

加横幅时 `src/client/panels/cloud.tsx` 长到 **556 行**，第一次跑九闸就被结构闸拦下（`STRUCT_GATE_FAIL … has 556 lines`）。按「跨模块搬家要重写目标，不要搬字符串」的教训，把两块各自带着完整语义的渲染搬成独立组件：

- `src/client/panels/cloud-stranded.tsx`：`pickFunded()` / `strandedState()` / `StrandedBanner`——这一屏唯一有判断逻辑的地方，独立后可单测；
- `src/client/panels/cloud-qr.tsx`：`QrCard`——唯一渲染图片的那块，`data:` URL 不需要自己取网。

`cloud.tsx` 556 → **463** 行，`STRUCT_GATE files=35 max=499 limit=500`。客户端是 glob 模块（`scripts/approved-modules.mjs` 的注释写明），新增文件不进导出面。
