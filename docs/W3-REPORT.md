# W3 集成报告（TS3 凭据/用量 4 模块）

> 波次：W3 = TS3 凭据/用量层，4 文件（tokens/wallet/usage/accounts），合计 1450 行。
> 席位：w3a-credentials（tokens.ts 297 + wallet.ts 236）、w3b-usage-accounts（usage.ts 532 + accounts.ts 385）。
> lead：集成、MAP 更新、构建/测试/守卫复跑、TS4058 修复、证据落盘。
> 证据：`$A/w3-evidence.txt`（$A = `H:/DeepSeek Harness/.plan-review/artifacts/v2`）。

## 交付内容

- `src/tokens.ts`（lib/tokens.js 迁移，297 行）：maskToken 全分支、凭据优先级、CDP 发现、账号指纹、cache/identity 文件字段，零 any。
- `src/wallet.ts`（lib/wallet.js 迁移，236 行）：snake_case→camelCase、openid 丢弃、keyOf 前 8 位、status 兜底、六导出，零 any。
- `src/usage.ts`（lib/usage.js 迁移，532 行）：cost=input+cached+output、同锁、estimatedDaysLeft 边界、四组类型声明。
- `src/accounts.ts`（lib/accounts.js 迁移，385 行）：markError 不碰 lastOkAt、掩码链、8 字段 clamp、host 白名单、corrupt 回退，零 any。
- `docs/MIGRATION-MAP.json`：4 条 pending→ported，ported 14→18 / pending 17→13 / deferred 1。

## 验收判据（全部实测）

| # | 判据 | 结果 |
|---|---|---|
| 1 | 新建文件恰为 4 个，未碰禁区 | PASS（git status 仅 4 个 untracked .ts） |
| 2 | 隔离 tsc（两席各自） | PASS（w3a 0、w3b 0） |
| 3 | 运行时等价对拍 | PASS（w3a 39/39、w3b 15/15，共 54/54 deep-equal） |
| 4 | 导出名逐字一致 | PASS（tokens 10 / wallet 6 / usage 15 / accounts 4） |
| 5 | 禁用模式 grep（any/as any/@ts-ignore/@ts-expect-error） | PASS（4 文件全 0） |
| 6 | build:wave w3 | PASS（exit 0） |
| 7 | 单副本产物 | PASS（JS=31 / SUBDIRS=0） |
| 8 | 全量 pnpm test | PASS（# tests 222 / # pass 221 / # fail 0 / # skipped 1） |
| 9 | check-test-targets --wave w3 | PASS（migrated=18 legacy=13 total=31） |
| 10 | 负向对照 --self-test | PASS（NEGATIVE_CONTROL_FAIL_OK expected=1 got=1） |
| 11 | pnpm typecheck | PASS（exit 0） |
| 12 | lib/ 字节未变 | PASS（sha256 -c 全 OK） |
| 13 | 双类 instanceof | PASS（SAME_CTOR true / ERR_INSTANCEOF true / ERR_INSTANCEOF_OK） |

## 重要事件：TS4058 修复（lead）

首次 `build:wave w3` 报 `RolldownError: src/usage.ts(530,17): TS4058: Return type of exported function has or is using name 'WriteStateResult' from external module ".../src/state-store" but cannot be named.` —— `writeUsageFile` 的返回类型推断为 state-store.ts 中未导出的 `WriteStateResult` 接口，isolated tsc 能过，但 rolldown chunk 合并生成 d.ts 时无法命名该类型。

修复：在 `src/usage.ts` 增加局部 `interface UsageWriteResult { path: string; mode: number; modeBestEffort: boolean }`，并给 `writeUsageFile` 加显式返回类型 `: UsageWriteResult`。**纯类型声明，零运行时行为变更**（返回值仍是 writeState() 的原对象）。修复后 build 全绿。

此事件说明 W1/W2 的"隔离 tsc 通过"不等于"chunk 合并 d.ts 通过"——后续波次（尤其 W5 adapter 532 行汇聚点）需在 lead 集成时特别留意跨模块未导出类型名泄漏。

## 边界说明

- W3 两席的隔离对拍（39/39、15/15）是各自 transpile 后注入 fake 依赖做的，不等同于 C 独立复跑；C 需在最终 HEAD 上自行复跑 13 条判据。
- 证据 `$A/w3-evidence.txt` 头部 `HEAD_BEFORE_COMMIT` 是提交前哈希，仅作过程证据；canonical 证据须在最终提交后重跑。
- W4 prep（`$A/w4-prep.md`）已指出 W3 落盘是 W4 5 文件的启动条件，W3 提交后即可开 W4 编码。

W3_READY
