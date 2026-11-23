# W5 集成报告（adapter 汇聚点单文件迁移）

> 波次：W5 = 汇聚点 `src/adapter.ts`（源 `lib/adapter.js` 532 行，迁移后 586 行含类型）。
> 席位：lead 独占串行迁移（w5-prep 建议不拆席）。
> 证据：`$A/w5-evidence.txt`（$A = `H:/DeepSeek Harness/.plan-review/artifacts/v2`）。

## 交付内容

- `src/adapter.ts`（586 行）：机械迁移自 `lib/adapter.js` v0.5.1 原文（逐行翻译，运行逻辑逐字未改）。保留全部不变量：
  - **调用顺序冻结**：resolveCredential → checkBudgetFile(fail-closed) → limiter.acquire → checkHealth → getWallet+assertQuota → gateway.connect → agent.run（预算门在 gateway 之前，I05 socketsOpened=0 的根基）。
  - **单副本 instanceof**：`err instanceof MarvisError` 只从 `./errors.js` 导入，配合 hybrid 单副本产物目录（4 处 instanceof 全保留）。
  - **U49 finish 精确形状**：ABORTED 分支 `{kind:'aborted',failure}` 不挂 providerCode；其余 `{kind:'error',failure}` 挂 `providerCode`；failure 字段由 `toFailure` 派生（message/code/status/providerRetryAfterMs/requestId）。
  - EventChannel/finishError generator、failover（401 换号一次）、会话缓存（MAX_CACHE=200）、ensureConversation（payload?.conversation_id ?? payload?.data?.conversation_id）、collectAttachments（最多 4 张）、effectiveImageInput 全部保留。
- 仅 2 导出：`MarvisAdapter` / `resetConversationCache`。
- 类型策略：`typeof` 从真实模块派生依赖函数类型（resolveToken/getWallet/checkHealth/Gateway/flatten/createStreamMapper）；`Turn` 用 `Parameters<typeof flatten>` 派生；零 any/as any/@ts-ignore（"any" 仅出现在英文注释中）。
- `docs/MIGRATION-MAP.json`：adapter pending→ported（ported 23→24 / pending 7→6 / deferred 1 / runtimeTotal 31）。

## 验收判据（全部实测）

| # | 判据 | 结果 |
|---|---|---|
| 1 | 交付仅 adapter.ts + MAP，未碰禁区 | PASS（git status：M docs/MIGRATION-MAP.json、?? src/adapter.ts） |
| 2 | 全项目 typecheck | PASS（tsc -p tsconfig.node.json exit 0） |
| 3 | 禁用模式 grep | PASS（any/as any/@ts-ignore/@ts-expect-error 全 0，"any" 仅注释） |
| 4 | 导出名逐字一致 | PASS（MarvisAdapter / resetConversationCache，2 个） |
| 5 | build:wave w5 | PASS（exit 0，全标记，STAGED_LEGACY 6，TS4053 已修） |
| 6 | 单副本产物 | PASS（JS=31 / SUBDIRS=0 / errors.js=1 / adapter.js 存在） |
| 7 | 全量 pnpm test | PASS（# tests 222 / # pass 221 / # fail 0 / # skipped 1） |
| 8 | check-test-targets --wave w5 | PASS（migrated=24 legacy=7 total=31） |
| 9 | 负向对照 --self-test | PASS（NEGATIVE_CONTROL_FAIL_OK expected=1 got=1） |
| 10 | lib/ 字节未变 | PASS（sha256 -c 31 行全 OK） |
| 11 | 双类 instanceof | PASS（SAME_CTOR true / ERR_INSTANCEOF true / ERR_INSTANCEOF_OK） |
| 12 | adapter 运行时对拍（独立临时目录 U46–U56） | PASS（10/10，U46 chunk 序列 / U47 quota 0 socket / U48 AUTH / U49 aborted 精确对象 / U50 会话复用 / U51 prepareCall context / U52 截断 / U53 RUN_ERROR / U54 TIMEOUT / U56 图片开关） |

## 备注

- TS4053 修复经过：隔离 tsc 通过但 DTS 生成失败（public `stream()` 返回类型引用 stream-map.ts 未导出的具名类型）→ 改为 adapter 内自包含 chunk union（字段逐字镜像 stream-map 产出、编译期赋值兼容仍由 `yield chunk` 约束），未触碰 W2 已签的 stream-map.ts。与 W3 的 TS4058 属同类问题。
- 对拍为 lead 独立二手证据；C 需在最终 HEAD 独立复跑 12 条判据 + 自己的 adapter 等价对拍（尤其 3 个头号不变量）。
- 下一波 W6（Web/入口 6 文件，bin↔console 同批、router L6、index 依赖 W5 adapter）待 C 签 W5 后启动。

W5_READY
