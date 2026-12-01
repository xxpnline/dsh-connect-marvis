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
