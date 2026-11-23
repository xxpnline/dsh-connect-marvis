B0-APPROVED

# B0 独立验收报告（hybrid single-copy wave build）

验收对象：`H:/DeepSeek Harness/.study/marvis-v051`

- HEAD：`85a3ce5`（`chore(b0): hybrid single-copy wave build toolchain + 222-test shadow harness`）
- 工作区：`git status --porcelain` 为空
- 依据：`docs/B0-REPORT.md`、`docs/V1-HYBRID-BUILD.md`
- 边界：只读验收；未改产品代码；未运行 `promote-lib.mjs`；未碰 desktop profile；临时脚本与日志写入 `H:/DeepSeek Harness/.plan-review/artifacts/v2/`
- 性质：B0 只是工具链；222 条通过是“混合目标回归”（3 个 pilot 真迁移，27 个 legacy 原样拷贝），**不是**“新产物全绿”。

## 1 独立复跑结果

环境：`ELECTRON_RUN_AS_NODE=1`，`P=H:/DeepSeek Harness/.study/marvis-v051`，`A=H:/DeepSeek Harness/.plan-review/artifacts/v2`，PATH 前置 `H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim`。

### 1.1 `build:wave`

```sh
MARVIS_BUILD_OUT=".v2-out/b0" MARVIS_WAVE="b0" pnpm build:wave
```

退出码 0；关键输出（完整见 `$A/review-b0-build.log`）：

```text
BUILD_OUT .v2-out/b0
STAGED_LEGACY 27
STAGED_PACKAGE_JSON .../.v2-out/package.json
WAVE b0 ENTRIES 30
NODE_MODULES_OK 30/30
RUNTIME_TOTAL 31/31
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
SCANNED_NODE_FILES 30
```

形状核验：

```sh
find .v2-out/b0 -name '*.js' -type f | wc -l   # 31
find .v2-out/b0 -mindepth 1 -type d | wc -l    # 0
test -f .v2-out/package.json && echo PACKAGE_JSON_OK
find .v2-out/b0 -name 'errors.js' -type f | wc -l  # 1
```

结果：`31 / 0 / PACKAGE_JSON_OK / 1`。产物平铺，无 `.v2-out/b0/lib/` 子目录，`errors.js` 只有一份。

### 1.2 全量 TAP 回归

```sh
MARVIS_WAVE=b0 MARVIS_BUILD_OUT=".v2-out/b0" pnpm test
```

退出码 0；实际计数（完整见 `$A/review-b0-test.tap`）：

```text
# tests 222
# pass 221
# fail 0
# skipped 1
```

与 B0 报告一致。

### 1.3 影子目标与负向对照

```sh
node scripts/check-test-targets.mjs --wave b0
# TARGETS wave=b0 migrated=3 legacy=28 total=31
# exit 0

node scripts/check-test-targets.mjs --self-test
# NEGATIVE_CONTROL_FAIL_OK expected=1 got=1
# exit 0
```

另外做了**独立的外部负向对照**，不使用 `--self-test` 内部的同一套 `checkManifest` 调用：

1. 备份 `.v2-test/manifest.json`；
2. 把 `modules.errors.target` 从 `.v2-out/b0/errors.js` 改为 `lib/errors.js`；
3. 执行 `node scripts/check-test-targets.mjs --wave b0`：

```text
TARGETS_FAIL
 - TARGET_STALE errors
TARGETS_INVALID
exit 1
```

4. 从备份恢复；确认 `RESTORED_TARGET=.v2-out/b0/errors.js`，且 `.v2-test/manifest.json` 无残留改动。

结论：负向对照确实能变红，不是只跑了一个恒绿的内部断言。

### 1.4 typecheck 与 lib 冻结

```sh
pnpm typecheck        # exit 0
sha256sum -c "$A/lib-before-b0.sha256"  # 31 行，全部 OK，exit 0
```

`$A/review-b0-libcheck.out` 共 31 行 `: OK`；lib 在 B0 期间只读未破。

### 1.5 工作区与测试迁移 diff

```sh
git status --porcelain
# 空

git diff HEAD -- tests/*.test.mjs
# 空（B0 已提交，工作区没有额外测试改动）

git diff HEAD^..HEAD -- tests
# 22 个测试文件变更，58 insertions / 58 deletions
```

提交内非 import 行共 24 行，逐行核对全部是**动态 import 的路径**或 `CLIENT_PATH` 的目录拼接（`../.v2-test/targets/...`），不是断言、不是测试名。补充：

```sh
git diff HEAD^..HEAD -- tests | grep -E '^[+-].*(test|Subtest|describe)\('
# 无输出
```

因此“测试从 `lib/` 迁移，只改 import 前缀，断言/测试名零改动”成立。`scripts-args.test.mjs` 在 `HEAD^` 已位于 `tests/`（未在本提交迁移），所以 B0 报告“23 文件”与“提交中 22 文件变更”不矛盾，但报告口径可更精确。

## 2 两个真 bug 的专项核验

### 2.1 双类对象

在 b0 产物上用独立脚本触发 adapter 内部错误：

```sh
node "$A/review-b0-dual-class.mjs"
```

脚本动态 `import` `.v2-out/b0/adapter.js` 与 `.v2-out/b0/errors.js`，构造一个 `accountStore`（有账号但 `pickNext()` 返回 `null`），调用 `adapter.resolveCredential()` 并捕获其抛出的 `MarvisError`，再与直接 import 的 `MarvisError` 做 `instanceof`。实际输出：

```text
ERR_NAME=MarvisError
ERR_CODE=MARVIS_NO_ACCOUNT
ERR_INSTANCEOF_OK=1
```

跨 adapter 的 `err instanceof MarvisError` 为 `true`，双类 bug 在当前单副本产物上确已修复。

### 2.2 单副本

```text
find .v2-out/b0 -name 'errors.js' -type f | wc -l   # 1
find .v2-out/b0 -mindepth 1 -type d | wc -l          # 0
```

没有 `.v2-out/b0/lib/errors.js` 重复副本，目录内只有一份 `errors.js`。

## 3 证据真实性备注（非阻塞）

- `$A/b0-evidence.txt` 头部 `HEAD=eb621df`，而本次验收的提交是 `85a3ce5`；该文件不能代表最终提交，B0 报告称其为 “canonical evidence” 不准确。本报告不采用其中的数字，全部结果由 C 在 `85a3ce5` 上重跑。
- `b0-evidence.txt` 与 `B0-REPORT.md` 的 222/221/0/1 等数字本身正确，但证据时间早于 B0 提交；后续波次应把 evidence 的 HEAD 与提交绑定，或在报告里明确“HEAD 后重跑”。
- 除上述证据时间戳外，未发现产品代码、断言、错误码或 JSON 字段被改动；B0 报告的“只交付工具链”边界与实测一致。

## 4 裁决

- B0 工具链的构建、单副本形状、TAP 回归、target 闸、负向对照、typecheck、lib 冻结、双类/单副本专项均通过。
- 222 通过是混合目标回归，不能表述为 2.0 产物全绿；B0 报告已作此声明。
- 无源码级 REWORK；仅建议 B 后续把证据 HEAD 与提交绑定，避免“canonical evidence”早于提交。

**B0-APPROVED**

B0_REVIEW_DONE
