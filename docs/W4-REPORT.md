# W4 集成报告（TS4 限流/预算/快照/模型 5 模块）

> 波次：W4 = TS4 限流与预算层，5 文件（limiter/budget/daily/snapshots/models），合计 1003 行。
> 席位：w4a-limiter（limiter.ts 491）、w4b-budget-snapshots（budget 113 + daily 140 + snapshots 175 = 428）、w4c-models（models.ts 84）。
> 证据：`$A/w4-evidence.txt`（$A = `H:/DeepSeek Harness/.plan-review/artifacts/v2`）。
> 附带提交：`docs/V3-CLIENT-ADJUDICATION.md`（HEAD 1fe4ba6，V3 client 三项前置裁决）。

## 交付内容

- `src/limiter.ts`（491 行）：jitter clamp（1500/1700/1900）、判定顺序 cooldown→rpm→minInterval+jitter→maxConcurrent、retryAfter 优先、3×429 梯度 60/300/900s、#private 保留、8 导出。
- `src/budget.ts`（113 行）：fail-closed、QUOTA 文案逐字、不补写记账逻辑（cost 仍在 usage.js）、4 导出。
- `src/daily.ts`（140 行）：快照 `YYYY-MM-DD.json`、二次 created:false、`checkin.supported=false`、全程无"签到"字样、5 导出。
- `src/snapshots.ts`（175 行）：只读迁移 daily/*.json、30 天窗口裁剪、首次写/二次 no-op、6 导出。
- `src/models.ts`（84 行）：目录合并、peekWalletCache 消费、7 导出。
- `docs/MIGRATION-MAP.json`：5 条 pending→ported（ported 18→23 / pending 13→8 / deferred 1）。

## 验收判据（全部实测）

| # | 判据 | 结果 |
|---|---|---|
| 1 | 交付文件恰 5 个，未碰禁区 | PASS（git status 仅 5 个 untracked .ts） |
| 2 | 隔离 tsc（三席各自） | PASS（w4a/w4b/w4c 均 0） |
| 3 | 席位点对点运行时等价对拍 | PASS（w4a 16/16 + w4b 49/49 + w4c 57/57 = 122/122） |
| 4 | 导出名逐字一致 | PASS（limiter 8 + budget 4 + daily 5 + snapshots 6 + models 7 = 30） |
| 5 | 禁用模式 grep | PASS（5 文件全 0） |
| 6 | build:wave w4 | PASS（exit 0，全标记，STAGED_LEGACY 7） |
| 7 | 单副本产物 | PASS（JS=31 / SUBDIRS=0 / errors.js=1） |
| 8 | 全量 pnpm test | PASS（# tests 222 / # pass 221 / # fail 0 / # skipped 1） |
| 9 | check-test-targets --wave w4 | PASS（migrated=23 legacy=8 total=31） |
| 10 | 负向对照 --self-test | PASS（NEGATIVE_CONTROL_FAIL_OK expected=1 got=1） |
| 11 | pnpm typecheck | PASS（exit 0） |
| 12 | lib/ 字节未变 | PASS（sha256 -c 全 OK） |
| 13 | 双类 instanceof | PASS（SAME_CTOR true / ERR_INSTANCEOF true / ERR_INSTANCEOF_OK） |

## 备注

- 三席的隔离对拍（122 项）是二手证据，C 需在最终 HEAD 独立复跑 13 条判据 + 自己的等价对拍。
- V3 client 拆分前置裁决已落 `docs/V3-CLIENT-ADJUDICATION.md`：R1 保持 host-fallback 禁止 null（简报措辞作废）；R3 机械迁移保 v0.5.1 行为（fresh=0/双 poller），C-C16 偏差显式记账；R10 MAP glob 由 lead 在 V3 集成时协调。
- W5（adapter 532 行汇聚点）是下一波，w5-prep 已完成（27 节分析、建议 lead 独占串行），最危险三不变量：单副本 instanceof（14 sentinel）/调用顺序冻结（预算门在 gateway 前）/U49 finish 精确对象形状。

W4_READY
