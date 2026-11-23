W6-APPROVED

# W6 独立审核报告（C 角色 / reviewer-w6）

> 审核对象：`docs/W6-REPORT.md` 的 14 条验收判据 + 委托方追加的独立运行时对拍/路由契约/类型层核验。
> 审核方式：只读复跑，**不复用 lead 数字**，全部命令亲自执行；证据留在 `$A`（`H:/DeepSeek Harness/.plan-review/artifacts/v2`），
> PATH shim：`export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"`。
> 工作目录 `P=H:/DeepSeek Harness/.study/marvis-v051`。所有判据结论：**全部 PASS，0 REWORK**。
>
> 判据编号说明：委托消息列了 13 个编号项（第 11 项含 index/bin/actions-views 三个子项），并称"14 条判据"；
> `docs/W6-REPORT.md` 的表格恰为 14 行。本文按 W6-REPORT 的 14 行逐条给出独立实测，
> 并把委托消息的"独立对拍 / router 契约 / 类型层"三个增强项单列为第 15–17 节（对应表格行 5/6/7 的深挖）。
> 未发现委托判据与源码冲突；仅规范化比对的字符数与 lead 记录不同（归一化器不同所致，双方各自 NORMALIZED_EQUAL=true），见第 16 节说明。

---

## 0. 前置状态（判据 1 的输入）

```
$ git rev-parse HEAD
a4f457848356a08fdd815296a11934081d159dad

$ git status --porcelain
（空）

$ git show --stat --oneline HEAD
a4f4578 feat(w6): port Web routes + CLI/entry to TS (V1 runtime migration complete 30/31)
 docs/MIGRATION-MAP.json   |  12 +-
 docs/W6-REPORT.md         |  43 +++
 src/bin.ts                | 698 +++++++++++++++++++++++++++++++++++++++++++++-
 src/index.ts              | 145 +++++++++-
 src/web-routes-actions.ts | 461 ++++++++++++++++++++++++++++++
 src/web-routes-console.ts | 427 ++++++++++++++++++++++++++++++
 src/web-routes-views.ts   | 220 +++++++++++++++
 src/web-routes.ts         | 629 ++++++++++++++++++++++++++++++
 8 files changed, 2608 insertions(+), 27 deletions(-)
```
结论：开始前 HEAD 正确、工作区干净；交付范围仅 6 个 src + MAP + 报告，未碰禁区（package.json / tests / lib / 其它 src）。

---

## 1. 判据 1 — 交付范围与禁区

HEAD 文件清单见第 0 节。仅 `docs/MIGRATION-MAP.json`、`docs/W6-REPORT.md` 与 6 个 W6 src 文件。
`lib/` 字节未变（见判据 13）。**PASS**。

## 2. 判据 2 — 全项目 typecheck

```
$ node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
（无输出）
TSC_EXIT=0
```
**PASS**。

## 3. 判据 3 — 禁用模式 grep

```
$ grep -rnE 'as any|@ts-ignore|@ts-expect-error' \
    src/bin.ts src/index.ts src/web-routes-console.ts \
    src/web-routes-actions.ts src/web-routes-views.ts src/web-routes.ts
0 matches
```
六个文件零命中（连注释也无）。**PASS**。

## 4. 判据 4 — 导出名逐字一致（运行时 Object.keys）

对 `.v2-out/w6`（本波 build 产物）逐模块取 `Object.keys`：

```
bin                 =7  VERSION|doctorReport|exitCodeFor|loadConfig|main|parseArgs|runAccounts
web-routes-console  =11 ABSENT_CAPABILITIES|SNAPSHOT_STALE_MS|WALLET_STALE_MS|buildChecks|canWrite|
                        capabilitiesPayload|diagnosticsPayload|modelsPayload|newestSnapshotAt|
                        poolPayload|summarizeChecks
web-routes-actions  =7  ACTION_PATHS|detectMachineAccount|maskAccount|policyPath|readBody|readPolicy|runAction
web-routes-views    =4  accountsView|budgetView|limiterView|walletView
web-routes          =5  ROUTE_PATHS|WEB_ROUTE_PREFIX|createWebRoutes|registerWebRoutes|resetSummaryInflight
index               =7  Config|PROVIDER_ID|SETTINGS_NAMESPACE|apply|describe|inject|name
```
与 lib 对应模块导出集逐字一致（bin 7 / console 11 / actions 7 / views 4 / router 5 / index 7）。
**PASS**。

## 5. 判据 5 — bin 独立运行时对拍

`node lib/bin.js <args>` 与 `node "$A/w6-review-parity/src/bin.js" <args>`（tsc 转译产物）逐项比对输出与退出码：

```
OK   version (exit 0)
OK   help (exit 0)
OK   models-json (exit 0)
OK   no-args (exit 2)
```
exitCodeFor 21 码一致（用 `file:///H:/...` URL 加载 src 模块；Windows 下 `H:` 裸路径不能作为 ESM 动态 import 说明符，属 harness 问题，修正路径后通过）：

```
OK exitCodeFor (21 codes)
   MARVIS_AUTH=1|MARVIS_UNREACHABLE=1|MARVIS_AGENT_NOT_READY=1|MARVIS_GATEWAY_ERROR=1|MARVIS_TIMEOUT=1|
   MARVIS_TRANSPORT=1|MARVIS_RUN_ERROR=1|MARVIS_CONFIG=2|MARVIS_NOT_IMPLEMENTED=1|QUOTA=1|
   CONTEXT_WINDOW_EXCEEDED=1|EMPTY_RESPONSE=1|ABORTED=1|MARVIS_INTERNAL=1|MARVIS_RATE_LIMITED=3|
   MARVIS_COOLDOWN=3|MARVIS_BUDGET_EXCEEDED=4|MARVIS_NO_ACCOUNT=5|MARVIS_STATE_LOCK_TIMEOUT=6|
   MARVIS_STATE_CORRUPT=6|MARVIS_USAGE_UNAVAILABLE=1
```
**PASS**。

## 6. 判据 6 — actions/views JS 规范化比对

用自建归一器 `$A/w6-review-parity/normalize4.mjs`（去注释/import/semicolon/尾逗号，折叠 TS emit 的 `({})`→`{}`）比对
`lib/web-routes-{actions,views}.js` 与 tsc 转译的 `src/web-routes-{actions,views}.js`：

```
actions LEN_A=9290 LEN_B=9290  NORMALIZED_EQUAL=true
views   LEN_A=3807 LEN_B=3807  NORMALIZED_EQUAL=true
```
**PASS**。

## 7. 判据 7 — index 运行时对拍

把 `src/index.ts` 经 `tsc` 转译到 `$A/w6-review-parity/src/`，`lib/*.js` 复制到 `$A/w6-review-parity/lib/`，
并复制 `package.json` 到该夹具根（`bin.js` 用 `createRequire('../package.json')`，缺此文件时 lib 与 src **两边**均报
`Cannot find module '../package.json'`——夹具搭建问题，非代码问题）。
用 `tests/index.test.mjs` 的 sed 版本分别指向 lib 与 src（import 目标须带 `./` 或 `file:///` 前缀；缺前缀报 `ERR_INVALID_MODULE_SPECIFIER`，亦为 harness 问题）：

```
lib 版：# tests 4 / # pass 4 / # fail 0 （U57 U58 U59 U65）
src 版：# tests 4 / # pass 4 / # fail 0 （U57 U58 U59 U65）
```
**PASS**。

## 8. 判据 8 — build:wave w6

```
$ MARVIS_BUILD_OUT=.v2-out/w6 MARVIS_WAVE=w6 pnpm build:wave
exit 0
STAGED_LEGACY 0
WAVE w6 ENTRIES 30
NODE_MODULES_OK 30/30
RUNTIME_TOTAL 31/31
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
SCANNED_NODE_FILES 30
```
日志：`$A/w6-review-build.log`。**PASS**。

## 9. 判据 9 — 单副本产物

```
$ 检查 .v2-out/w6
artifact: 31 js / 0 subdirs
errors.js: unique（唯一）
```
**PASS**。

## 10. 判据 10 — 全量 pnpm test

```
$ MARVIS_WAVE=w6 pnpm test
# tests 222
# pass 221
# fail 0
# skipped 1
```
日志：`$A/w6-review-test.tap`。**PASS**。

## 11. 判据 11 — check-test-targets --wave w6

```
$ node scripts/check-test-targets.mjs --wave w6
TARGETS wave=w6 migrated=30 legacy=1 total=31
```
**PASS**。

## 12. 判据 12 — 负向对照 --self-test + 还原

```
$ node scripts/check-test-targets.mjs --self-test
NEGATIVE_CONTROL_FAIL_OK expected=1 got=1
NEGCONTROL_EXIT=0
$ node scripts/check-test-targets.mjs --wave w6   # 还原后复跑
TARGETS wave=w6 migrated=30 legacy=1 total=31
$ git status --porcelain
（空）
```
脚本在 `finally` 中还原 manifest；正确调用是 `--self-test` 单独，不带 `--wave`。**PASS**。

## 13. 判据 13 — lib/ 字节未变

```
$ sha256sum -c "$A/lib-before-b0.sha256"
     31 OK
```
31 行全 OK。**PASS**。

## 14. 判据 14 — 双类 instanceof

```
$ node "$A/check-instanceof-b0.mjs"
SAME_CTOR true
ERR_INSTANCEOF true
CODES_AUTH MARVIS_AUTH
ERR_INSTANCEOF_OK
```
**PASS**。

---

## 15. 委托增强项 A — router 契约源码核验

运行时比较 src 构建产物 `.v2-out/w6/web-routes.js` 与冻结基线 `lib/web-routes.js` 的 `ROUTE_PATHS`：

```
ORDER_EQUAL=true
ROUTE_PATHS: 6 GET → 9 POST → activity/pool(GET) → pool-policy(POST) → routes(GET 末位)，共 18/18
```
守卫行为（自建探针 `$A/w6-router-probe.mjs` 对 `.v2-out/w6/web-routes.js`）：

```
REMOTE_WRONG_METHOD_STATUS=403        # 403 先于 method 判定
REMOTE_WRONG_METHOD_HAS_ALLOW=yes
LOOPBACK_WRONG_METHOD_STATUS=405
LOOPBACK_WRONG_METHOD_ALLOW=GET       # 405 + Allow
NOTFOUND_REMOTE_STATUS=403 NOTFOUND_LOOPBACK_STATUS=404
LIFO_THROW=boom
LIFO_DISPOSE_ORDER=dispose2,dispose1  # webServer 注入 LIFO 回滚
```
单飞 key：`src/web-routes.ts:321` = ``const key = `${host}:${port}:${String(token).slice(0, 8)}` ``，与 `lib/web-routes.js:286` 一致。
days 不 clamp：`src/web-routes-util.ts:113-123` 的 `parseDays` 严格校验 `DAYS_MIN..DAYS_MAX`（1..90），越界抛 `CODES.CONFIG`，不做 min/max 截断。
**PASS**。

## 16. 委托增强项 B — 类型层修正确属纯类型无行为变化

- `src/bin.ts:569` `export interface DoctorReport` 为纯类型声明：在 tsc 转译的 `src/bin.js` 与 `lib/bin.js` 中 `DoctorReport` 出现次数均为 0（type erased）。
  `doctorReport` 运行时输出对比（临时脚本 `$A/w6-review-parity/doctor-runtime.mjs`，动态 import lib 与 src 转译版，同一空 HOME）：
  `RUNTIME_EQUAL=true`，输出 1437 字节。
- `src/index.ts:33-35` 的 `AdapterCtorOptions`/`NormalizeInput`/`RegisterWebCtx`（由 `ConstructorParameters`/`Parameters` 派生）同样是纯类型，转译 JS 中不存在；index 的 4/4 运行时测试已通过（判据 7）。
- 全文件规范化比对 lib vs tsc-emit src 仅剩既有的纯语法差异：`config: config` 展开式（TS emit）vs `config` 简写（手写 lib）、bin 中 `codeOf` 函数位置移动、index 中 `err instanceof Error ? ... : String(err)` vs `err?.message ?? err`——均不改变行为，且已被上述运行时对拍覆盖。
- 说明：本审核的 actions/views 规范化字符数为 9290/3807，lead 记录为 10742/4342；差异仅因归一化器规则不同，双方各自 `NORMALIZED_EQUAL=true`，不构成冲突。
**PASS**。

---

## 结论

14 条判据 + 3 项增强核验全部通过，**0 REWORK**。W6 迁移（v0.6.0/v2）运行时波次质量合格，建议合入。

审核过程中在工作区外（`$A`）创建了临时夹具/日志/探针脚本，未写入 `P` 的产品代码；除本报告外未提交任何文件。

W6_REVIEW_DONE
