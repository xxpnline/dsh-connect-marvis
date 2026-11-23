# V0 bootstrap 独立验收（C）

验收对象：`H:/DeepSeek Harness/.study/marvis-v051`，V0 bootstrap（v0.6.0 / v2）。
评审时间：2026-11-23 22:18–22:29（Asia/Shanghai）。只读验收；未改 `src/`、未改产品文档、未装 desktop；仅新增本评审文件与 `$A/review-c/` 证据，E7 使用自建 `marvis-v0-c` 后已删除。

V0-REWORK 4
V0-REWORK 4
V0-REWORK 4
V0-REWORK 4

> 四行均为同一总体裁决；四项返工见下。E0、E1、E4–E8 本身通过，E2 的独立复跑有命令级缺陷，另有 TS 迁移形状漂移、`package.json` 测试脚本漏改、desktop 前置条件不成立。

## 1. 返工项

### V0-R1 — E2 的 `pnpm verify:entries` 不能按报告字面复跑

- 命令：`pnpm verify:entries`（不额外设置 `MARVIS_BUILD_OUT`）
- 实际输出：exit 1；`ENTRIES_OK 3/3`、`SCANNED_NODE_FILES 30`、`ARTIFACT_FAIL`，`client missing wrapper.load/footer`、`external.react`、`external.react-dom`。
- 期望：`ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 5`，exit 0。
- 原因：`scripts/verify-entry-artifacts.mjs:7` 的 `OUT = resolve(process.env.MARVIS_BUILD_OUT || 'lib')` 默认指向 `lib`；`V0-REPORT.md:32` 只在前一条 `pnpm build` 前赋 `MARVIS_BUILD_OUT`，后一条独立命令没有该环境。
- 最小修复面：把默认值改为 `.v0-out`，或让 `package.json` 的 `verify:entries` 自己带上 `MARVIS_BUILD_OUT=.v0-out`，或在报告中把该命令写成 `MARVIS_BUILD_OUT="$V0OUT" pnpm verify:entries`。修后复验同一命令 exit 0 且 `SCANNED_NODE_FILES 5`。

### V0-R2 — `MarvisError` 迁移后多了运行时可观察属性

- 命令/对照：`new MarvisError(CODES.AUTH)` 后比较 `Object.keys` 与 `"retryAfterMs" in err`。
- 实际：`lib/errors.js` 的实例键为 `name,code,detail,raw,status,retryable,zh,en`，`retryAfterMs` 为 false；`.v0-out/errors.js` 的实例键多一个 `retryAfterMs`，`in` 为 true（值为 `undefined`）。
- 期望：行为不变；`retryAfterMs` 仅在 `Number.isFinite(options.retryAfterMs) && > 0` 时成为自己的属性（`lib/errors.js:167-169` 的语义）。
- 原因：`src/errors.ts:170` 的 `readonly retryAfterMs?: number` 是 TS 类字段，编译到 `.v0-out/errors.js:139` 的 `retryAfterMs;`，即使不赋值也会创建 own property；这是迁移引入的可观察形状变化，19 条 pilot 测试未覆盖 `Object.keys`。
- 最小修复面：将该字段改为 `declare retryAfterMs?: number`（或去掉类字段、仅按条件赋值），保持运行时对象形状与 `lib` 一致；复验同一 `Object.keys`/`in` 对照及 `tests/v0/errors.test.mjs`。

### V0-R3 — `package.json` 的 `test` 脚本没有 TAP

- 命令：`node -e 'console.log(require("./package.json").scripts.test)'`
- 实际：`node --test lib/*.test.mjs`（无 `--test-reporter=tap`）。
- 期望：Gate 0 D-G0-4 已接受“E4/E5 与 `package.json` 的 test 脚本加 TAP”；应输出 `# tests`/`# pass` 等逐字字段。
- 影响：直接 `pnpm test` 在 Node v26 下输出 `ℹ tests`，不满足 Gate 0 的逐字判据；本轮 E4 是用显式 TAP 命令绕过的。
- 最小修复面：`package.json` 的 `test` 脚本加 `--test-reporter=tap`；复验 `pnpm test` 的 `# tests 222 / # pass 221 / # fail 0 / # skipped 1`。

### V0-R4 — desktop 的 `agent-default-model` 前置条件不成立（非 V0 代码改动）

- 命令：读取 `C:/Users/NORMAN/.dsh/profiles/desktop/cordis.patch.yml` 的 `agent-default-model` 段。
- 实际：`provider: workbuddy-global`，`model: hy4flash-free`；`opencode-go` 仅作为 `llm-pi-ai` 的 provider 条目存在，不是当前默认。
- 期望（任务口径）：仍指向 `opencode-go`。
- V0 关系：`semantic-hash.mjs` 前后均为 `e2d5845c68e40048c1f19464f25e18a41638c56127dc011e0bce3d914ad9d85b`；文件 mtime `2026-11-23 21:33:00` 早于 V0 提交，E8 也证明 V0 未改动 desktop。**不是 B 的 V0 代码造成，但作为本任务的前置条件不成立，V0 不能据此放行。**
- 最小修复面：由 lead/user 确认并恢复到 `opencode-go`（或书面确认新基线并同步更新验收口径）；不得由 B 直接改 desktop，也不得用“未变化”替代“期望值成立”。

## 2. E0–E8 复跑结果

| ID | 我执行的命令（摘要） | 退出码 | 我的实际输出 | 结论 |
|---|---|---:|---|---|
| E0 | `grep -cE '^APPROVED G0-[1-4]' docs/GATE0-V2-REVIEW.md` | 0 | `4`；`^REJECTED` = `0` | PASS |
| E1 | `pnpm --version`；`pnpm exec node -e "console.log('PNPM_EXEC_OK')"`；`pnpm install --frozen-lockfile` | 0/0/0 | `10.34.9`；`PNPM_EXEC_OK`；`Already up to date`，无 `ERR_PNPM_IGNORED_BUILDS` | PASS |
| E2a | `MARVIS_BUILD_OUT="$V0OUT" pnpm build` | 0 | `ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 5` | PASS |
| E2b | `pnpm verify:entries`（无额外 env） | **1** | `SCANNED_NODE_FILES 30`、`ARTIFACT_FAIL`、client wrapper/external 缺失 | **FAIL（V0-R1）** |
| E3 | `pnpm typecheck` | 0 | 无 `error TS`；stderr 有 `'H:\DeepSeek' is not recognized`（见非阻断项） | PASS（按 exit） |
| E4 | `node --test --test-reporter=tap lib/*.test.mjs` | 0 | `# tests 222`、`# pass 221`、`# fail 0`、`# skipped 1` | PASS |
| E5 | `node --test --test-reporter=tap tests/v0/*.test.mjs` | 0 | `# tests 19`、`# pass 19`、`# fail 0`、`# skipped 0` | PASS |
| E6 | `node scripts/verify-migration-map.mjs` | 0 | `MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1` | PASS |
| E7 | 自建 `marvis-v0-c`：`plugin add` → `--profile marvis-v0-c --dump-config` → `plugin remove` | 0/0/0 | add `+ dsh-connect-marvis link:...`；dump `dsh-connect-marvis` 提及 **3**；remove 0；随后删除 profile | PASS |
| E8 | `git status --porcelain -- lib package.json cordis.patch.yml`；`node scripts/semantic-hash.mjs "$DSHHOME/profiles/desktop"` | 0/0 | scoped 输出 **0 字节**；`PROFILE_SEMANTIC_HASH e2d5845c…9d85b` 前后一致 | PASS |

E0–E8 中除 E2b 外均满足；E2b 是命令/默认值缺陷，不是 E2 构建产物本身的失败。E7 的 dump 第一次因我误用 `plugin --profile ... --dump-config` 失败，改用 `--profile marvis-v0-c --dump-config` 后通过；该失败是 CLI 用法，不是产品问题，未计入返工。

## 3. 额外独立核验

- `.v0-out/client.js`：首行 `window.__ModuleLoader__.load({`，第二行 `id: "dsh-connect-marvis"`；`require("react")`、`require("react-dom")` 均为 external；有 `module.exports = factory` / `return module.exports`；无 `process.env.NODE_ENV`。PASS。
- `src/{errors,protocol,config}.ts` 对照：
  - `protocol` 导出键与 `ackError` 样例输出一致；`config` 的 `normalizeConfig` 在 `{}`、`gatewayToken`、`quotaGuard.minAvail`、`customModels`、`limiter.maxConcurrent`、`budget.dailyTokens` 六组输入上逐 JSON 相等；PASS。
  - `errors` 的 `CODES`、`codeForStatus`（401/403/429/402/404/500/502）与 `ackError` 对照一致；`MarvisError` 多出 `retryAfterMs` own property，见 V0-R2。
- `docs/V0-REPORT.md:28-38` 的 E0–E8 数字与本轮除 E2b 外全部一致；未发现手改数字或截图代日志。E2b 是报告把两条命令写成一条复合句、未重复 `MARVIS_BUILD_OUT` 导致的复跑缺口。
- `desktop`：semantic hash 前后 `e2d5845…` 一致；但 `agent-default-model` 实际为 `workbuddy-global/hy4flash-free`，见 V0-R4。`opencode-go` 在 `llm-pi-ai.providers` 中存在，但未被选为默认。

## 4. 非阻断问题

- E3 stderr 有 `'H:\DeepSeek' is not recognized as an internal or external command`，但 exit 0 且无 `error TS`；属于 Windows 路径/CLI 噪声，需在 V1 前查清，未计入 V0 打回。
- E1 的 `pnpm exec node -e '...'` 单引号形式经 `.cmd` shim 会失败；双引号形式 `pnpm exec node -e "..."` 通过。建议报告写明引号形式，避免复跑者误判。
- E7 dump 的 CLI 正确形式是 `--profile marvis-v0-c --dump-config`；`plugin --profile ... --dump-config` 是错误用法。建议 V1 文档固定正确形式。

## 5. 未验证项（V0 范围外，不得当作已通过）

- 真实 429/402/502 错误形状（Marvis 侧仍未观测；V0 只做 mock/状态机）。
- 浏览器内 UI 渲染与 13+ 断言（V3）。
- 31 文件全量 TS 迁移（V0 只迁 3 个 pilot）。
- desktop 安装新版（用户未授权；V0 只使用一次性 profile）。

## 6. 结论

V0 构建、pilot 迁移测试、迁移映射、一次性 profile 与隔离均真实通过；但 E2 复跑缺口、`MarvisError` 形状漂移、`package.json` 测试脚本漏 TAP、desktop 前置条件不成立，四项未闭环。**V0 需返工后再验收，不得直接进入 V1。**

V0_REVIEW_DONE
