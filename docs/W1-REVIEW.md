# W1 独立验收报告（TS1 三叶子迁移）

审核：C（独立）
审核对象：`flatten` / `i18n` / `capabilities` 三叶子 pending → ported
产品 HEAD：`04d5dc4`（`docs/W2-PATH-ADJUDICATION.md` only）
分支：`v2-develop`
gitClean：`true`（`git status --porcelain` 空）
证据：`H:/DeepSeek Harness/.plan-review/artifacts/v2/w1-review-evidence.txt`

## 结论

W1-APPROVED

## 逐条复跑

1. HEAD/工作区
   `git rev-parse --short HEAD` → `04d5dc4`；`git status --porcelain` → 空；`git log -1 --oneline` → `04d5dc4 docs(w2): lead signs off flat path ruling for pool/web-routes-util`；该提交仅含 `docs/W2-PATH-ADJUDICATION.md`，无产品/测试/构建改动。

2. MIGRATION-MAP
   `ported=6 pending=24 deferred=1`；`lib/flatten.js→src/flatten.ts`、`lib/i18n.js→src/i18n.ts`、`lib/capabilities.js→src/capabilities.ts` 均 `status=ported`；MAP diff 中只有这三条状态变化（其余为 JSON 重排），未偷改其他模块。

3. 源文件
   `src/flatten.ts` 117 行、`src/i18n.ts` 149 行、`src/capabilities.ts` 419 行；`grep -nE '\bany\b|as any|@ts-ignore|@ts-expect-error'` → `NO_MATCH`；导出名与 `lib` 基线一一对应。

4. 构建
   `MARVIS_BUILD_OUT=.v2-out/w1 MARVIS_WAVE=w1 pnpm build:wave` → exit 0；
   `STAGED_LEGACY 24`、`WAVE w1 ENTRIES 30`、`NODE_MODULES_OK 30/30`、`RUNTIME_TOTAL 31/31`、`ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`。
   产物 `.v2-out/w1`：31 个 js、0 子目录、`package.json` 存在、`errors.js` 仅 1 份、无 `.v2-out/w1/lib/`。

5. 全量测试
   `MARVIS_WAVE=w1 MARVIS_BUILD_OUT=.v2-out/w1 pnpm test` → exit 0，`# tests 222 / # pass 221 / # fail 0 / # skipped 1`。
   叶子子集 `node --test --test-reporter=tap tests/{flatten,i18n,capabilities}.test.mjs` → exit 0，`# tests 24 / # pass 23 / # fail 0 / # skipped 1`。

6. 测试目标
   `node scripts/check-test-targets.mjs --wave w1` → exit 0，`TARGETS wave=w1 migrated=6 legacy=25 total=31`。
   `node scripts/check-test-targets.mjs --self-test` → exit 0，`NEGATIVE_CONTROL_FAIL_OK expected=1 got=1`。

7. 类型与 lib 字节
   `pnpm typecheck`（node+client 两份 tsconfig）→ exit 0。
   `sha256sum -c "$A/lib-before-b0.sha256"` → exit 0，31 行全部 OK。

8. 运行时等价（核心）
   先 `tsc` 到临时目录 `$A/w1-ts-final`（exit 0），再对 `lib/*.js` 做 417 例深度对拍：
   - `.v2-out/w1` → `checks=417 fails=0 exit=0`
   - `$A/w1-ts-final` → `checks=417 fails=0 exit=0`
   覆盖 flatten 全部 block 类型与变体、image zh/en、reasoning、tool-call/tool-result、truncate 的 surrogate pair/UTF-8/0/default；i18n 全部键×locale、`t()` fallback、settings 变体、`resolveLocale` 优先级与 Intl；capabilities 全部导出、`assertCoverage` 四类错误文案、`riskBreakdown`、`lanes`。中文标记 `[历史已截断]`、`[图片]`、`(图片输入开启)` 均保留。

9. 字面量/导出
   对象级深度相等：`DICT` zh/en 各 32 键、`LANE_ACTIONS` 7 lane/33 action、`ACTION_META` 33 行/165 自有属性；`LANE_ACTIONS`/`ACTION_META`/`DICT` 的源对象与 lib 完全一致。
   `W1-REPORT` 的 `65/65`、`54/54`、`198/198` 不是上述条目数；若它指叶子值/序列化计数，请 B 在报告里写明口径（见非阻断观察 2）。

10. 迁移规则
    `git diff` 显示 W1 未改 `tests/*.test.mjs`（空 diff），未改任何测试断言/名字/skip 数；`lib` 原文件未删、字节未变；未改错误码/JSON 字段/日志。

11. 证据卫生
    B 的 `$A/w1-evidence.txt` 头部 `HEAD_BEFORE_COMMIT=7341f5b` 是提交前过程证据；本报告与复跑全部以产品 HEAD `04d5dc4` 为准，并已另写 `$A/w1-review-evidence.txt`。工作区在复跑后仍为 clean。

## 非阻断观察（降级/观察，不计入 REWORK）

1. `W1-REPORT.md:20` 的 `65/65、54/54、198/198` 在对象条目口径下不可复现（实际 `32+32`、`7 lane/33 action`、`33 行/165 属性`）。对象等价已由 417/417 深度对拍证明；请 B 明确该数字是“叶子值/序列化计数”而非“键/行数”，否则属于报告表述问题，不影响迁移正确性。
2. `$A/w1-evidence.txt` 的 `HEAD_BEFORE_COMMIT=7341f5b` 只可作为过程记录；最终验收已用 `04d5dc4` 复跑，未复用该文件数字。
3. `W1-REPORT` 的 “约 60 例” 是 B 自述；本次独立对拍为 417 例，覆盖更广，故不采信其数字作为结论依据。

## 判定

三叶子迁移在 `04d5dc4` 上构建、测试、目标校验、类型检查、lib 字节与行为对拍均通过；无 REWORK 项。批准 W1，可进入下一波。

W1_REVIEW_DONE
