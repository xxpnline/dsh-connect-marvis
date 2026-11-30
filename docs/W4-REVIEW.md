W4-APPROVED

# W4 独立审核报告（reviewer/C）

> 审核对象：W4 集成提交 `7615c43`（分支 `v2-develop`），TS4 限流/预算/快照/模型 5 文件共 1003 行。
> 审核方式：第三方独立复跑全部 13 条判据，不复用 lead/席位数字；运行等价对拍脚本由本人编写，置于证据目录 A/。
> 工作目录 P=`H:/DeepSeek Harness/.study/marvis-v051`；证据目录 A=`H:/DeepSeek Harness/.plan-review/artifacts/v2`。
> 所有命令均先 `export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"`。
> 结论：13/13 PASS，打回项数 0。

---

## 判据 1 — git 干净 / HEAD 正确 / 无残留

命令：
```
git rev-parse HEAD; git rev-parse --short HEAD; git branch --show-current
git status --porcelain
git status --porcelain -- src/limiter.ts src/budget.ts src/daily.ts src/snapshots.ts src/models.ts lib/ docs/MIGRATION-MAP.json package.json tests/ docs/
find src -type f \( -name '*.bak' -o -name '*.orig' -o -name '*.tmp' \)
```
真实输出摘录：
```
7615c43d81c82697cc59c9c79cbd5184f0a9c1b3
7615c43
v2-develop
(git status --porcelain 初次为空)
(W4 范围 status 为空)
(src 下无 .bak/.orig/.tmp)
```
环境：node v26.3.0 / pnpm 10.34.9。

说明：审核中途出现未跟踪文件 `?? src/adapter.ts`，经 lead 确认（m00154）为 W5 WIP，非 W4 产物，按 lead 指示将"干净"判据限定为 W4 文件无未提交改动；W4 范围 status 实测为空，不据此打回。全仓仅有一处 `.orig`：`evidence/artifacts/review-p2/plugin-mut/lib/accounts.js.orig`，系 e69ec9d 提交中的受跟踪夹具，非 W4 残留。

证据路径：无单独文件（终端真实输出）。

## 判据 2 — build:wave w4

命令：
```
MARVIS_BUILD_OUT=.v2-out/w4 MARVIS_WAVE=w4 pnpm build:wave
```
真实输出摘录（exit 0，A/w4-review-build.log）：
```
STAGED_LEGACY 7
WAVE w4 ENTRIES 30
NODE_MODULES_OK 30/30
RUNTIME_TOTAL 31/31
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
SCANNED_NODE_FILES 30
```
8 个必需标记全部出现，exit 0。证据路径：`A/w4-review-build.log`。

## 判据 3 — 产物形状

命令：
```
JS=$(find .v2-out/w4 -maxdepth 1 -type f -name '*.js' | wc -l)
SUB=$(find .v2-out/w4 -mindepth 1 -type d | wc -l)
ERR=$(find .v2-out/w4 -maxdepth 1 -type f -name 'errors.js' | wc -l)
test -d .v2-out/w4/lib && echo YES || echo NO
```
真实输出：
```
JS=31 SUBDIRS=0 ERRORS_JS=1 LIB_DIR=NO
```
恰 31 个顶层 .js、0 子目录、errors.js 恰 1 份、无 lib/ 子目录。PASS。

## 判据 4 — 全量 pnpm test

命令：
```
MARVIS_WAVE=w4 MARVIS_BUILD_OUT=.v2-out/w4 pnpm test
```
真实输出摘录（exit 0，A/w4-review-test.tap）：
```
# tests 222
# suites 0
# pass 221
# fail 0
# cancelled 0
# skipped 1
# todo 0
```
即 222/221/0/1，符合。证据路径：`A/w4-review-test.tap`。

## 判据 5 — check-test-targets --wave w4

命令：
```
node scripts/check-test-targets.mjs --wave w4
```
真实输出（exit 0，A/w4-review-targets.out）：
```
TARGETS wave=w4 migrated=23 legacy=8 total=31
```
证据路径：`A/w4-review-targets.out`。

## 判据 6 — 负向对照

(a) `--self-test`：
```
node scripts/check-test-targets.mjs --self-test
```
输出（exit 0，A/w4-review-selftest.out）：
```
NEGATIVE_CONTROL_FAIL_OK expected=1 got=1
```
自检后 manifest 自动还原，`git status --porcelain -- docs/MIGRATION-MAP.json .v2-test/` 为空。

(b) 外部注入 MAP status：
```
sha256sum docs/MIGRATION-MAP.json             # 初始
cp docs/MIGRATION-MAP.json A/w4-review-MIGRATION-MAP.json.bak
# 注入：lib/limiter.js 条目 status ported -> pending
node scripts/check-test-targets.mjs --wave w4  # 期望非 0 + STATUS_MISMATCH
cp A/w4-review-MIGRATION-MAP.json.bak docs/MIGRATION-MAP.json
sha256sum docs/MIGRATION-MAP.json             # 还原后
```
真实输出：
```
初始:   5404c1af4f79aa565951284b47f4acc3a2a6949d9394b58d1f033fb5f8a35ec5  docs/MIGRATION-MAP.json
注入后 checker exit=1:
TARGETS_FAIL
 - STATUS_MISMATCH limiter
TARGETS_INVALID
还原后: 5404c1af4f79aa565951284b47f4acc3a2a6949d9394b58d1f033fb5f8a35ec5  docs/MIGRATION-MAP.json
```
还原后 sha256 与初始一致，工作区 clean，checker 回到 `TARGETS wave=w4 migrated=23 legacy=8 total=31`。证据路径：`A/w4-review-MIGRATION-MAP.json.bak`、`A/w4-review-map-sha-before.txt`、`A/w4-review-map-sha-after.txt`、`A/w4-review-negcontrol-inject.out`、`A/w4-review-selftest.out`。

## 判据 7 — pnpm typecheck

命令：
```
pnpm typecheck
```
真实输出（exit 0，A/w4-review-typecheck.log）：
```
> dsh-connect-marvis@0.6.0 typecheck
> tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.client.json --noEmit
```
两段 tsc 均 0 错误。证据路径：`A/w4-review-typecheck.log`。

## 判据 8 — lib 字节未变

命令：
```
sha256sum -c A/lib-before-b0.sha256
```
真实输出（exit 0，A/w4-review-libcheck.out）：31 行 `lib/*.js: OK`，0 FAILED：
```
lib/...: OK   (×31)
```
证据路径：`A/w4-review-libcheck.out`。

## 判据 9 — 双类 instanceof

命令：
```
node A/check-instanceof-b0.mjs
```
真实输出（exit 0，A/w4-review-instanceof.out）：
```
SAME_CTOR true
ERR_INSTANCEOF true
CODES_AUTH MARVIS_AUTH
ERR_INSTANCEOF_OK
```
证据路径：`A/w4-review-instanceof.out`。

## 判据 10 — 禁用词 grep

命令：
```
grep -nE '\bany\b|as any|@ts-ignore|@ts-expect-error' \
  src/limiter.ts src/budget.ts src/daily.ts src/snapshots.ts src/models.ts
```
真实输出：无匹配（grep exit 1），A/w4-review-forbidden.out 为空。
`wc -l` 行数：`limiter 491 / budget 113 / daily 140 / snapshots 175 / models 84 = 1003`。证据路径：`A/w4-review-forbidden.out`。

## 判据 11 — 运行时等价对拍（重点，本人独立编写脚本）

脚本：`A/w4-review-equivalence.mjs`（本人编写，置于证据目录 A/，未入仓）。
方法：将 5 个 .ts 经 TypeScript transpile 为 JS，与本地 src 依赖（errors/state-store/usage/gateway/wallet/protocol/i18n/accounts/tokens/cdp/identity）一并装入 A/ 下的一次性 ESM 临时目录，对同一输入 deep-equal 比对 `src/` 转译版与 `lib/` 原版行为；不复用 `.v2-out`。

命令：
```
node A/w4-review-equivalence.mjs
```
真实输出（exit 0，A/w4-review-equivalence.out）：
```
W4_EQUIVALENCE_CHECKS=98
W4_EQUIVALENCE_FAILS=0
```
覆盖明细（98 项，含导出形状与各行为分支）：
- 导出名逐字一致：limiter 8 / budget 4 / daily 5 / snapshots 6 / models 7。
- limiter：L02 jitter 精确值（random=0→1500 / 0.5→1700 / 0.999→1900 / 1→clamp1900、jitterMs=0→1500）；L03 第 21 次 rpm 拒绝 retryAfter>0；L04 backoff [1000,2000,4000,8000,16000,60000]；L05 retryAfter=5000 覆盖 nextAllowedAt；L06/L07 冷却梯度 [60000,300000,900000] 封顶 900000；L08 冷却抛 MARVIS_COOLDOWN 且无预约（active=0）；snapshot 形状；accountEntry/admit-disabled/recordSuccess/commitAdmission。
- budget：fail-closed；QUOTA 文案（经 `errors.dshCodeFor(code)==='QUOTA'` 校验，err.detail='100/100'）；usagePath/todayKey；跨日/当日 floor/超限 BUDGET_EXCEEDED；fail-open/disabled/limit-floor/corrupt。
- daily：CHECKIN_REASON 逐字 `'Marvis has no sign-in API'`；checkin.supported=false；buildDailySnapshot；writeDailySnapshot 首次 created:true、二次 created:false 且 mtime 不变。
- snapshots：30 天裁剪；只读迁移 daily（source='daily-migration'、2 points、不创建 snapshots.json）；recordSnapshot 首次写/二次 no-op 且 mtime 不变；readSnapshots 守卫。
- models：3 常量（DEFAULT_MODEL_ID / 49152 / 8192）；defaultModel/listModels 的 en+zh-CN+fr locale 分支、自定义模型；describeProvider；resolveModel 已知/未知/空/locale；imageInput 不泄漏。

调试说明（均为脚本自身问题，非产品缺陷，修复后复跑通过）：假时钟须为可变 `{t}` 对象而非返回常量 t 的函数（常量导致 sleep 死循环 RangeError）；memStore 须暴露 `.value`；MarvisError 无 `.dshCode` 字段，QUOTA 映射须经 `dshCodeFor`。

证据路径：`A/w4-review-equivalence.mjs`、`A/w4-review-equivalence.out`。

## 判据 12 — 单副本类身份

命令：
```
grep -nE "^import|from '" src/{limiter,budget,daily,snapshots,models}.ts
grep -nE "^import|^const .*require|^export .*from" src/{...}.ts | grep -E 'lib/|@deepseek-ai'
grep -nE 'errors(\.js)?["'"'"']' src/{...}.ts
```
真实输出摘录：
```
src/limiter.ts:19:import { CODES, MarvisError } from './errors.js'
src/budget.ts:15:import { CODES, MarvisError } from './errors.js'
可执行 import 中 lib/ 或 @deepseek-ai：NONE (PASS)
built .v2-out/w4 的 import：仅 "./errors.js"
```
5 文件全部错误引用来自 `./errors.js`；`lib/` 字样仅出现在 4 处注释（"Migrated verbatim from lib/..."），非 import；无 lib 或 @deepseek-ai 第二来源。PASS。

## 判据 13 — git hygiene / 报告数字属实

命令：
```
git ls-files --error-unmatch docs/V3-CLIENT-ADJUDICATION.md
git log -1 --format='%H %s' -- docs/V3-CLIENT-ADJUDICATION.md
git log --oneline 1fe4ba6..HEAD -- docs/V3-CLIENT-ADJUDICATION.md
git rev-parse HEAD:docs/V3-CLIENT-ADJUDICATION.md 1fe4ba6:docs/V3-CLIENT-ADJUDICATION.md
```
真实输出：
```
docs/V3-CLIENT-ADJUDICATION.md  (已跟踪)
1fe4ba661e74ee7cf77eb51f6a1a704af0b7c57a docs(v3): adjudicate client R1/R3/R10 (host-fallback, mechanical parity, MAP glob)
(1fe4ba6..HEAD 无提交改动该文件)
fdc323c393d483aa8b22313081de5426b399c84f
fdc323c393d483aa8b22313081de5426b399c84f
```
V3 前置裁决文档在 HEAD 1fe4ba6 已提交，未被 W4 提交改动（blob 两次一致）。

W4 报告（`docs/W4-REPORT.md`）数字核对：报告所列 5 文件行数（491/113/140/175/84=1003）、MAP 18→23/13→8、build 全标记、产物 31/0/1、pnpm test 222/221/0/1、checker migrated=23 legacy=8 total=31、自检 NEGATIVE_CONTROL_FAIL_OK、typecheck 0、sha256 全 OK、instanceof 三项 OK，均与本人独立复跑一致，属实。报告亦自述三席对拍（122 项）为二手证据、需 C 独立复跑——本人已以 98 项独立对拍覆盖。

---

## 非阻断观察（不构成打回）

1. 未跟踪文件 `?? src/adapter.ts`：lead 确认为 W5 WIP（m00154），非 W4 产物，已按指示在"干净"判据中排出范围。
2. 全仓唯一 `.orig` 为 `evidence/artifacts/review-p2/plugin-mut/lib/accounts.js.orig`，系 e69ec9d 受跟踪夹具，非 W4 残留。
3. `--self-test` 负向对照会临时写入并还原 `.v2-test/manifest.json`；还原后工作区 clean，无残留。
4. cost=input+cached+output（usage.js）与 stream-map 内部减法属两套语义，本人未混用；Windows modeBestEffort 按 AMENDMENT-1（未虚构 mode=666）。

W4_REVIEW_DONE
