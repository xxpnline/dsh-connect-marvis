W3-APPROVED
# W3 独立审核报告（reviewer/C）

- 审核对象：分支 `v2-develop`，产品 HEAD `837db0cc9e2ded18f8ace0bf17282a57a652ae54`（`feat(w3): TS3 credentials/usage modules (tokens/wallet/usage/accounts)`，committer date 2026-11-24 00:02:00 +0800）。
- 审核范围：TS3 凭据/用量 4 模块 `src/tokens.ts`(297) / `src/wallet.ts`(236) / `src/usage.ts`(538) / `src/accounts.ts`(385)；MAP ported 14→18 / pending 17→13。
- 第三方原则：全部判据独立复跑，未复用 lead/席位数字；未修改任何产品代码/测试/MAP/package.json/脚本；仅新增本报告 `docs/W3-REVIEW.md`，诊断产物仅写入证据目录 `A=H:/DeepSeek Harness/.plan-review/artifacts/v2`。
- 所有命令均使用 MSYS bash，并前置 `export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"`（pnpm shim）。
- 结论：**11/11 判据 PASS，0 打回项**。下方逐条列真实命令、真实输出摘录与证据路径。

## 判据 1 — 工作区 clean / HEAD 正确 / 无残留 bak·orig·tmp
- 命令：`git status --porcelain`、`git log -1 --format=%H`、`git log -1 --format='%s | %ci'`、`git ls-files | grep -E '\.(bak|orig|tmp)$'`、`find . -path ./.git -prune -o -type f \( -name '*.bak' -o -name '*.orig' -o -name '*.tmp' \) -print`。
- 输出：
  - `git status --porcelain` → **空**（工作区/暂存区均 clean）。
  - `git log -1 --format=%H` → `837db0cc9e2ded18f8ace0bf17282a57a652ae54`（与指定产品 HEAD 完全一致）。
  - `git log -1 --format='%s | %ci'` → `feat(w3): TS3 credentials/usage modules (tokens/wallet/usage/accounts) | 2026-11-24 00:02:00 +0800`。
  - 残留扫描：仓库内确有 1 个 `*.orig`：`evidence/artifacts/review-p2/plugin-mut/lib/accounts.js.orig`，但它 **TRACKED（git 已跟踪）**，最后一次修改为 `e69ec9d33e94363f606d70be2b31b42dac76a997 2026-11-23 20:18:19 +0800 release: v0.5.1 automatic account switching, archived`——即 W3 之前既有的审计固定装置，非本次集成引入，且工作区 clean。判据要求的“无 .bak/.orig/.tmp 残留”针对未跟踪残留，本项满足；该既有文件作为**非阻断观察**记录于文末。
- 证据：`git status` / `git log` 实时输出；MAP 初始基线 `sha256sum docs/MIGRATION-MAP.json` = `efe786ff434332b28fa38ca4dc12f06cf6d16374b46b71bc2b95974ac4873ee0`。
- 结果：**PASS**。

## 判据 2 — build:wave 构建标记
- 命令：`MARVIS_BUILD_OUT=.v2-out/w3 MARVIS_WAVE=w3 pnpm build:wave`（exit 0）。
- 真实输出摘录（完整日志 `A/w3-review-build.log`）：
  ```
  STAGED_LEGACY 12
  WAVE w3 ENTRIES 30
  NODE_MODULES_OK 30/30
  RUNTIME_TOTAL 31/31
  ENTRIES_OK 3/3
  PILOT_MODULES 3/3
  CLIENT_WRAPPER_OK
  NO_STATIC_HOST_IMPORTS
  SCANNED_NODE_FILES 30
  BUILD_OUT .v2-out/w3
  ```
- 8 项要求标记全部命中，exit 0。
- 证据：`A/w3-review-build.log`。
- 结果：**PASS**。

## 判据 3 — 产物形状
- 命令：`find .v2-out/w3 -maxdepth 1 -type f -name '*.js' | wc -l`、`find .v2-out/w3 -mindepth 1 -type d | wc -l`、`find .v2-out/w3 -name 'errors.js' | wc -l`、`test -d .v2-out/w3/lib`、`test -f .v2-out/package.json`。
- 输出：
  - 顶层 `.js` 文件数 = **31**。
  - 子目录数 = **0**。
  - `errors.js` 份数 = **1**。
  - `.v2-out/w3/lib/` 存在？→ **NO**。
  - `.v2-out/package.json` 存在？→ **YES**。
  - 31 个 js：accounts, activity, adapter, bin, budget, capabilities, cdp, client, config, daily, errors, flatten, gateway, i18n, identity, index, limiter, models, pool, protocol, snapshots, state-store, stream-map, tokens, usage, wallet, web-routes-actions, web-routes-console, web-routes-util, web-routes-views, web-routes。
- 结果：**PASS**。

## 判据 4 — 测试套件
- 命令：`MARVIS_WAVE=w3 MARVIS_BUILD_OUT=.v2-out/w3 pnpm test`（exit 0）。
- 真实输出摘录（完整 TAP `A/w3-review-test.tap`）：
  ```
  # tests 222
  # pass 221
  # fail 0
  # cancelled 0
  # skipped 1
  # todo 0
  # duration_ms 15011.948
  ```
- 与要求 `tests 222 / pass 221 / fail 0 / skipped 1` 完全一致。
- 证据：`A/w3-review-test.tap`。
- 结果：**PASS**。

## 判据 5 — check-test-targets wave w3
- 命令：`node scripts/check-test-targets.mjs --wave w3`（exit 0）。
- 输出：`TARGETS wave=w3 migrated=18 legacy=13 total=31`。
- 结果：**PASS**。

## 判据 6 — 负向对照（自测 + 外部反向）
- 命令 1（内置自测）：`node scripts/check-test-targets.mjs --self-test`（exit 0）→ `NEGATIVE_CONTROL_FAIL_OK expected=1 got=1`。
- 命令 2（外部反向对照）：备份 MAP 至 `A/w3-review-map-backup.json`，将 `docs/MIGRATION-MAP.json:118-121` 中 tokens 锚点（`"from": "lib/tokens.js"`, `"to": "src/tokens.ts"`）的 status 由 ported 改为 pending，再跑 `node scripts/check-test-targets.mjs --wave w3`。
- 输出（完整 `A/w3-review-negcontrol.out`）：
  ```
  TARGETS_FAIL
   - STATUS_MISMATCH tokens
  TARGETS_INVALID
  ```
  exit code = **1**（≠0），符合“必须报错”的要求。
- 说明（非阻断观察）：本次外部反向采用“改 MAP status”路径，checker 先命中 `STATUS_MISMATCH tokens` 而退出（该分支在脚本中先于 target 陈旧校验），并非字面量 `TARGET_STALE`；`TARGET_STALE` 是 `--self-test` 中“改影子 manifest target”路径的报错。两种反向注入都证明 checker 能正确识别被破坏的 MAP/清单，负向对照目的达成。
- 还原：`cp A/w3-review-map-backup.json docs/MIGRATION-MAP.json`（因沙箱安全网禁止 `git checkout --`，采用备份还原）；还原后 `sha256sum docs/MIGRATION-MAP.json` = `efe786ff434332b28fa38ca4dc12f06cf6d16374b46b71bc2b95974ac4873ee0`，与初始基线完全一致；`git status --porcelain` 恢复为空。
- 证据：`A/w3-review-map-backup.json`、`A/w3-review-negcontrol.out`、前后两次 MAP sha256。
- 结果：**PASS**。

## 判据 7 — typecheck
- 命令：`pnpm typecheck`（exit 0）。
- 输出（`A/w3-review-typecheck.log`）：
  ```
  > dsh-connect-marvis@0.6.0 typecheck H:\DeepSeek Harness\.study\marvis-v051
  > tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.client.json --noEmit
  ```
  无任何诊断信息，exit 0。
- 证据：`A/w3-review-typecheck.log`。
- 结果：**PASS**。

## 判据 8 — lib 字节未变
- 命令：`sha256sum -c A/lib-before-b0.sha256`（exit 0）。
- 输出（`A/w3-review-libcheck.out`）：31 行全部 `lib/xxx.js: OK`，0 失败（例：`lib/budget.js: OK`、`lib/daily.js: OK`、`lib/web-routes-util.js: OK`、`lib/index.js: OK`、`lib/identity.js: OK`）。
- 结果：**PASS**。

## 判据 9 — 双类单副本
- 命令：`node A/check-instanceof-b0.mjs`（exit 0）。
- 输出（`A/w3-review-instanceof.out`）：
  ```
  SAME_CTOR true
  ERR_INSTANCEOF true
  CODES_AUTH MARVIS_AUTH
  ERR_INSTANCEOF_OK
  ```
- 结果：**PASS**。

## 判据 10 — 零禁用
- 命令：`grep -nE '\bany\b|as any|@ts-ignore|@ts-expect-error' src/tokens.ts src/wallet.ts src/usage.ts src/accounts.ts`。
- 输出：**0 命中**（grep exit 1）。
- 澄清：交叉检查 `grep -n any` 只在 `src/tokens.ts:6` 英文注释命中单词 `anything`；`\bany\b` 按词边界正确排除该词，四个模块无任何 `any` 类型/`as any`/`@ts-ignore`/`@ts-expect-error`。
- 结果：**PASS**。

## 判据 11 — 运行时等价对拍（重点，独立自写脚本）
- 脚本：`A/w3-review-parity.mjs`（本审核员独立编写，未复用席位 w3a 39/39 或 w3b 15/15 的二手证据）。
- 方法：用 TypeScript API（`file:///H:/DeepSeek Harness/.study/marvis-v051/node_modules/typescript/lib/typescript.js`，TS 5.9.3，ModuleKind.ESNext=99，ScriptTarget.ES2022=9）transpile 4 个 `.ts` 为 ESM，将共享依赖（`./errors.js`、`./state-store.js`、`./wallet.js`、`./tokens.js`、`./gateway.js`、`./cdp.js`、`./identity.js`）重定向为 lib 原版或受控 stub，使原版/新版看到完全相同的外部行为，再逐项 deep-equal 对比两版模块的导出与行为。
- 命令：`node A/w3-review-parity.mjs`（exit 0）；完整日志 `A/w3-review-parity.out`。
- 输出：**`RESULT pass=29 fail=0`**，共 29 项检查全部 PASS：
  - tokens（T01–T08）：`maskToken` 全分支（36 位 `xxxxxxxx****(36)` / `"ab"`→`ab****(2)` / `null`→`(none)`）；凭据优先级 config>env>cache>cdp（cdp 取样 `{"token":"cdp-tok","host":"cdp.host","port":9999,"source":"cdp"}`）；无凭据固定 en 文案（locale=zh-CN 亦不改）；detail 逐字（普通错误、MarvisError、换号失败前缀 `local login changed but cdp discovery failed: sw-fail` 三路）；`accountFingerprint("openid-A")=7c01ee443bd00bee`；cache 字段集 `{token,host,port,source,savedAt}`、identity 字段集 `{fingerprint,loginType,nickname,seenAt}`；换号刷新后取 `fresh-tok` + login 结果形状；10 项导出名逐字相等。
  - wallet（W01–W06）：snake_case→camelCase 且丢弃 openid；status 兜底 `null/abc/NaN/''/undefined→0, -3→-3, 2.7→2.7, 5→5, Infinity→Infinity, false→0, true→1`；`keyOf` 取 token 前 8 位得 `127.0.0.1:10123:abcdefgh`；六导出逐字相等；getWallet fresh/cache/force/ttl 与 peekWalletCache 等价；`summarizeWallet` 观测<2 天 `estimatedDaysLeft=null`。
  - usage（U01–U09）：`normalizeUsageLogs(fixture)` 全量 deep-equal；dayKey/emptyUsageState/usagePath；**U04 cost=input+cached+output=10+5+3=18**、budget.usedTokens=18；**U05 观测<2 天 `estimatedDaysLeft=null`**（观测=2 天、均值 100→7）；**U07 checkBudget 三分支**（默认 fail-closed / skip / over warn，over.detail=`100/100 tokens (2026-11-23)`）；`checkBudgetFile` 使用 `usage.json.lock` 同锁并正常释放；**U08 `writeUsageFile` 返回 `{path,mode,modeBestEffort}`**（取样 `mode=384` 即 `0o600`、`modeBestEffort=true`）与 lib deep-equal；15 项导出名逐字相等。
  - accounts（A01–A08）：add/list/active/use/remove 全链等价（视图 token `token-12****(16)`）；**A05 `markError` 保持 `lastOkAt` 不变**（`2026-11-23T04:00:00.000Z`）且写入 lastError；掩码链 exportAll `tok-1234****(14)` 与 active 原文；**8 字段 clamp 边界 + host 白名单**（磁盘记录键 `benchedUntil,createdAt,host,id,label,lastError,lastOkAt,port,token,tokenSource,wallet`，`AUTH_BENCH_MS=1800000`）；corrupt 回退（两版同 code `MARVIS_STATE_CORRUPT`）；importAll 跳过 `evil.com` 与空 token；5 项导出名逐字相等 + default 导出。
- 已知事实核验：lead 对 `src/usage.ts` 的 TS4058 修复（`writeUsageFile` 增加局部返回类型 `UsageWriteResult {path,mode,modeBestEffort}`）经 U08 deep-equal 验证为**纯类型、零行为变更**；`cost=input+cached+output`（=18）与 stream-map 内部减法（26481-2368=24113）确认为两套语义，本报告未做统一。
- 证据：`A/w3-review-parity.mjs`（脚本）、`A/w3-review-parity.out`（完整 PASS 日志与取样点）。
- 结果：**PASS**。

## 汇总
| # | 判据 | 结果 | 核心证据 |
|---|---|---|---|
| 1 | clean/HEAD/残留 | PASS | 实时 git 输出；MAP sha `efe786ff…` |
| 2 | build:wave | PASS | `A/w3-review-build.log` |
| 3 | 产物形状 | PASS | 31 js / 0 子目录 / 1 errors.js / 无 lib/ / package.json |
| 4 | pnpm test | PASS | `A/w3-review-test.tap`（222/221/0/1） |
| 5 | check-test-targets | PASS | `TARGETS wave=w3 migrated=18 legacy=13 total=31` |
| 6 | 负向对照 | PASS | `A/w3-review-negcontrol.out`；MAP 已还原 |
| 7 | typecheck | PASS | `A/w3-review-typecheck.log` |
| 8 | lib 字节 | PASS | `A/w3-review-libcheck.out`（31 OK） |
| 9 | 双类单副本 | PASS | `A/w3-review-instanceof.out` |
| 10 | 零禁用 | PASS | grep 0 命中 |
| 11 | 运行时等价对拍 | PASS | `A/w3-review-parity.mjs` + `.out`（29/29） |

## 非阻断观察
1. 判据 1：`evidence/artifacts/review-p2/plugin-mut/lib/accounts.js.orig` 为仓库既有 TRACKED 审计装置（最后修改于 W3 之前 e69ec9d），非本次引入、工作区 clean，不影响验收。
2. 判据 6：外部负向对照采用“改 MAP status”路径，checker 报 `STATUS_MISMATCH tokens`（先于 target 校验触发）而非字面 `TARGET_STALE`；`TARGET_STALE` 对应 `--self-test` 的 manifest-target 路径。两种注入均成功触发非零退出，负向对照目的达成。
3. 判据 11：为让原版模块与 transpile 版获得相同外部行为，对拍脚本通过显式参数/受控 stub 注入依赖（discover/identityProbe/gatewayFactory）；这是测试夹具技术，不涉及产品代码。对拍过程曾出现 1ms 的 `cachedAt` 时序差，属时钟采样差异，脚本对时间戳字段做归一化后两版完全等价（非行为分歧）。

W3_REVIEW_DONE
