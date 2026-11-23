W5-APPROVED

# W5 独立审核报告（reviewer/C）

- 审核对象：W5（adapter 汇聚点单文件迁移）
- 审核基线 HEAD：`4b93db0b51b84528dcddc2090fd58f705852f8fe`（分支 `v2-develop`，审核开始前 worktree clean）
- 审核人：reviewer-w5（独立复跑，不复用 lead 的任何数字）
- 项目根 P：`H:/DeepSeek Harness/.study/marvis-v051`
- 证据根 A：`H:/DeepSeek Harness/.plan-review/artifacts/v2`
- pnpm shim：`H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim` 已加入 PATH
- 提交后 HEAD：`1df6b04fb8a1ffa790142e59eff04b52a4550bab`（commit `review(w5): independent 12/12 criteria pass, W5-APPROVED`，仅提交 `docs/W5-REVIEW.md`；注意此哈希为写入本报告时的提交哈希，后续若有 amend 以证据文件为准）。权威 HEAD 证据：`A/w5-review-final-head.txt`。
- 审核结论：**12/12 判据全部通过，三个头号不变量全部满足，打回项 0。**

## 12 条判据实测表

| # | 判据 | 命令 / 方法 | 关键实测输出 | 期望 | 结果 |
|---|------|-------------|--------------|------|------|
| 1 | 交付边界 | `git show --stat 4b93db0`；开始前 `git status --porcelain` | 开始前 status 为空（clean）；commit 仅 3 文件：`docs/MIGRATION-MAP.json`(M)、`docs/W5-REPORT.md`(A)、`src/adapter.ts`(A, 586 行)；未碰 `lib/` 及其他已签文件 | 仅 3 文件，lib 未动 | PASS |
| 2 | 全项目 typecheck | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json` | `EXIT=0`，零诊断输出 | exit 0 | PASS |
| 3 | 禁用模式 grep | grep `src/adapter.ts`：`as any` / `@ts-ignore` / `@ts-expect-error` / 词 `any` | `as any`=0；`@ts-ignore`=0；`@ts-expect-error`=0；`\bany\b` 仅 L262 英文注释 "before any socket is opened" | 全 0（注释例外） | PASS |
| 4 | 导出名 | grep `^export` + 全文 `export` 于 `src/adapter.ts` | 仅 L159 `export class MarvisAdapter`、L584 `export function resetConversationCache`：恰好 2 个 | 仅 2 导出 | PASS |
| 5 | build:wave w5 | `MARVIS_BUILD_OUT=.v2-out/w5 MARVIS_WAVE=w5 pnpm build:wave` | `BUILD_EXIT=0`；`STAGED_LEGACY 6`、`WAVE w5 ENTRIES 30`、`NODE_MODULES_OK 30/30`、`RUNTIME_TOTAL 31/31`、`ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`；DTS 生成成功（含 `adapter.d.ts`，无 TS4053） | exit 0 + 全标记 | PASS |
| 6 | 单副本产物 | find/stat `.v2-out/w5` | 顶层 `.js`=31；子目录=0；`errors.js`=1；`adapter.js` 存在；无 `lib/` 目录 | 31/0/1/存在/无 | PASS |
| 7 | 全量测试 | `MARVIS_WAVE=w5 pnpm test` | `TEST_EXIT=0`；`# tests 222`、`# pass 221`、`# fail 0`、`# skipped 1`、`# todo 0`；无 `not ok` | 222/221/0/1 | PASS |
| 8 | target 检查 | `node scripts/check-test-targets.mjs --wave w5` | `TARGETS wave=w5 migrated=24 legacy=7 total=31`，`EXIT=0` | migrated=24 legacy=7 total=31 | PASS |
| 9 | 负向对照 | `node scripts/check-test-targets.mjs --self-test` | `NEGATIVE_CONTROL_FAIL_OK expected=1 got=1`，`EXIT=0`；复跑 c8 仍 PASS（manifest 已还原） | 真变红、expected=got=1 | PASS |
| 10 | lib 字节未变 | `sha256sum -c "$A/lib-before-b0.sha256"` | 31 行全部 `OK`，`FAILED` 计数=0，`SHA_EXIT=0` | FAILED=0 / 31 行 | PASS |
| 11 | 双类 instanceof 单副本 | `node "$A/check-instanceof-b0.mjs"` | `SAME_CTOR true`、`ERR_INSTANCEOF true`、`CODES_AUTH MARVIS_AUTH`、`ERR_INSTANCEOF_OK`，`EXIT=0` | 三项标记齐 | PASS |
| 12 | adapter 运行时等价对拍 | 独立脚本 `A/w5-review-equivalence.mjs`：tsc transpile `src/adapter.ts`→临时目录，cp `.v2-out/w4/*.js`+`package.json` 作依赖，测试 import 前缀 `../.v2-test/targets/`→`./`，`node --test` | `NODE_TEST_EXIT=0`；TAP `tests=10 pass=10 fail=0 skipped=0`；`PASSING_U_TESTS U46,U47,U48,U49,U50,U51,U52,U53,U54,U56`；临时 adapter.js sha256 `5fc8084c…` ≠ w4 `aff93d15…` ≠ w5 `2bcd6d3f…`（证明确为 TS 新产物） | U46–U56 10/10 | PASS |

## 三个头号不变量——源码级核验

### 不变量 1：调用顺序冻结（预算门必须在 gateway 之前）
`src/adapter.ts` 的 `stream()` 内实际顺序（含行号）：
- L259 `let credential = await this.resolveCredential()`
- L266 `await checkBudgetFile({ home, config })` —— fail-closed：`src/usage.ts:305-324` 的 `checkBudget()` 在 `used >= limit` 且非显式 opt-out 时 `throw new MarvisError(CODES.BUDGET_EXCEEDED)`（L321）；`checkBudgetFile` 在 `src/usage.ts:335-342` 经 state lock 读后调用之。
- L267 `lease = await this.limiter.acquire({ signal })`
- L281 `const health = await this.checkHealthFor(credential)`
- L284–293 `getWallet(...)` → L293 `assertQuota({ avail, minAvail })`
- L327 `await gateway.connect()`
- L351 `gateway.request('agent.run', ...)`

预算门（L266）比 `gateway.connect()`（L327）早 61 行；credential→budget→limiter→health→quota→connect→agent.run 顺序与 `lib/adapter.js`（L196/203/204/219/222/231/265/289）逐一对应。**结论：顺序冻结成立，I05 `socketsOpened=0` 不被破坏。** U47（`socketsOpened=0`）实测通过佐证。

### 不变量 2：单副本 instanceof
- `src/adapter.ts:15` `import { CODES, MarvisError, toFailure } from './errors.js'`（唯一运行时来源）；L16 为 `import type { DshFailure } from './errors.js'`（仅类型）。无第二来源、无 `@deepseek-ai/*` errors 重导入。
- `instanceof MarvisError` 共 5 处：L154（helper `asMarvisError`）、L232、L233、L352、L400，全部引用同一 L15 导入的 `MarvisError`。与 `lib/adapter.js`（L84/169/170/290/338，同样 5 处）逐一对齐。
- 判据 11 运行时佐证 `SAME_CTOR true`；判据 6 佐证 `.v2-out/w5/errors.js` 仅 1 份，且与 b0/w4 的 errors.js sha256 同为 `da574850…`。

**结论：单副本 class identity 成立。**

### 不变量 3：U49 finish 精确形状
`src/adapter.ts:226-237` 的 `finishError`：
- L229 `const detail = toFailure(err, locale) ...` —— failure 字段由 `toFailure` 派生。
- L232 `if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.providerCode = err.code` —— 非 ABORTED 才挂 `providerCode`。
- L233–235 `err instanceof MarvisError && err.code === CODES.ABORTED ? { kind: 'aborted', failure: detail } : { kind: 'error', failure: detail }` —— ABORTED 走 `kind='aborted'` 且不挂 providerCode；其余 `kind='error'` 挂 providerCode。
- L236 `yield { type: 'finish', reason: failure }` —— finish chunk 精确形状 `{type:'finish',reason:{kind,failure}}`。
- L238–240 预先 aborted signal 直接 `finishError(new MarvisError(CODES.ABORTED))` 后 return，不触达 gateway。

与 `lib/adapter.js:163-178` 逐字等价。**结论：U49 形状成立，U49 实测通过。**

## 非阻断观察

1. 判据任务书称「4 处 instanceof MarvisError」，源码实际为 **5 处**（1 个 helper + 4 个 inline）；`lib/adapter.js` 同为 5 处。单来源不变量不受影响，仅为任务书计数口径与源码的差异，非缺陷。
2. 判据 11 的 `check-instanceof-b0.mjs` 指向 `.v2-out/b0`（脚本名与硬编码路径均为 b0 基线）；其 `errors.js` 与 w5 产物 sha256 完全一致（`da574850…`），且 w5 自身 0 子目录/单 errors.js（判据 6），故该脚本对 w5 的单副本结论仍有效。可作为后续改进项：把该脚本参数化为 wave 变量。
3. 判据 12 中 tsc 单文件 transpile `--noResolve` 产生 25 条类型解析诊断（找不到 `./gateway.js` 等），属预期；emitted JS（22861 字节）是正确的运行时产物，10/10 测试通过证明行为等价。全项目 typecheck（判据 2）独立验证为 0 诊断。
4. `.v2-out/w5` 中 21 个 ported 模块的 .js 与 b0 逐字节有差异（仅 adapter 等 ported 模块，errors.js 等未变）；这是迁移的正常结果，不影响单副本/等价结论。

## 证据文件清单（均在 A/，前缀 w5-review-）

- `w5-review-environment.txt`：环境与基线（HEAD、branch、clean status）
- `w5-review-c1-boundary.txt`、`w5-review-c1-map-verify.txt`：判据 1 + MAP 计数独立重算（ported=24 pending=6 deferred=1 runtimeTotal=31）
- `w5-review-c2-typecheck.txt`：判据 2
- `w5-review-c34-grep.txt`：判据 3/4
- `w5-review-c5-build.log`：判据 5 完整 build 输出
- `w5-review-c6-artifacts.txt`：判据 6
- `w5-review-c7-test.tap`、`w5-review-c7-summary.txt`：判据 7
- `w5-review-c8-targets.txt`、`w5-review-c9-negcontrol.txt`：判据 8/9
- `w5-review-c10-libcheck.txt`：判据 10
- `w5-review-c11-instanceof.txt`：判据 11
- `w5-review-equivalence.mjs`、`w5-review-c12-equivalence.tap`、`w5-review-c12-summary.txt`、`w5-review-equiv-tmp/`：判据 12 独立脚本、TAP 与临时运行目录
- `w5-review-invariants.txt`：三个不变量源码级核验
- `w5-review-final-head.txt`：本报告提交后 HEAD

W5_REVIEW_DONE
