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
