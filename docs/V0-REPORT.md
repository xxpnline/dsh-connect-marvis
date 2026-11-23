# V0 引导报告（tsdown 工具链 + 3 pilot TS 迁移）

> 阶段：v0.6.0 / v2 · V0 bootstrap
> 执行：lead（V0 串行段）
> Gate 0：`docs/GATE0-V2.md`（B 草案）/ `docs/GATE0-V2-REVIEW.md`（C 四行全 APPROVED）
> 唯一证据根 `$A` = `H:/DeepSeek Harness/.plan-review/artifacts/v0`（经 C 的 D-G0-1 裁定）
> 永久镜像 = `$P/docs/V0-EVIDENCE/`（两者内容一致）
> 本报告所有数字来自命令重定向输出，无手改、无截图代日志。

## 环境前缀（每个命令前 export）

```bash
export ELECTRON_RUN_AS_NODE=1
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
P="H:/DeepSeek Harness/.study/marvis-v051"
DSHHOME="C:/Users/NORMAN/.dsh"
A="H:/DeepSeek Harness/.plan-review/artifacts/v0"
TOOLS="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-tools"
SHIM="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim"
V0OUT="$P/.v0-out"
export PATH="$SHIM:$PATH"
mkdir -p "$A"
```

## 逐项结果（E0–E8）

| ID | 命令（摘要） | 退出码 | 逐字输出 / 阈值 | 证据 |
|---|---|---:|---|---|
| E0 | C 的 Gate 0 四行评审 | — | `APPROVED G0-1` / `APPROVED G0-2` / `APPROVED G0-3` / `APPROVED G0-4`（`grep -cE '^APPROVED G0-[1-4]'` = 4） | `docs/GATE0-V2-REVIEW.md:9-12` |
| E1 | `pnpm --version`（10.34.9）；`pnpm exec node -e`；`pnpm install` | 0 / 0 / 0 | `10.34.9`；`PNPM_EXEC_OK`；`install` 无 `ERR_PNPM_IGNORED_BUILDS` | `$A/01-toolchain.txt`、`$A/02-pnpm-install.log` |
| E2 | `MARVIS_BUILD_OUT="$V0OUT" pnpm build` + `pnpm verify:entries` | 0 / 0 | `ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 5` | `$A/03-build.log`、`$A/04-verify-entries.log` |
| E3 | `pnpm typecheck`（node + client 两个 tsconfig） | 0 | 无 TS 错误 | `$A/05-typecheck.log` |
| E4 | `node --test --test-reporter=tap lib/*.test.mjs`（基线未改） | 0 | `# tests 222 / # pass 221 / # fail 0 / # skipped 1` | `$A/06-baseline-tests.log` |
| E5 | `node --test --test-reporter=tap tests/v0/*.test.mjs` | 0 | 首次 `# tests 19`；V0-REWORK-1 后加 U34 形状守卫 → `# tests 20 / # pass 20 / # fail 0 / # skipped 0` | `$A/07-pilot-tests.log`、`$A/13-rework1-rerun.txt` |
| E6 | `node scripts/verify-migration-map.mjs` | 0 | `MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1` | `$A/08-migration-map.log` |
| E7 | `plugin --profile marvis-v0 add` → `--dump-config` → `remove` | 0 / 0 / 0 | `PROFILE_FREE`；add `+ dsh-connect-marvis link:...`、dump 提及 3 次、`PLUGIN_REGISTERED`；remove `- dsh-connect-marvis ...` | `$A/09-plugin-add.log`、`$A/09-dump-config.txt`、`$A/09-plugin-remove.log` |
| E8 | `git status --porcelain -- lib package.json cordis.patch.yml`（空）；`node scripts/semantic-hash.mjs <desktop>` 前后对比 | 0 | scoped git 输出为空；`PROFILE_SEMANTIC_HASH e2d5845c…9d85b` 前后一致 → `DESKTOP_SEMANTIC_UNCHANGED` | `$A/10-desktop-semantic-before.txt`、`$A/11-desktop-semantic-after.txt`、`$A/12-lib-diff.txt` |

**E0–E8 全部满足；V0 出口成立。**

### V0-REWORK-1 修复记录（C 独立验收 `V0-REWORK 4` 后）

C 独立复跑给出 4 项裁决（见 `docs/V0-REVIEW.md`），lead 逐项实证后处置如下：

| 项 | C 的发现 | lead 实证 | 处置 | 修复后证据 |
|---|---|---|---|---|
| R1 | `pnpm verify:entries` 单独跑 exit 1（默认扫 `lib`） | 属实：`verify-entry-artifacts.mjs:7` 默认 `lib` | `verify-entry-artifacts.mjs` 与 `tsdown.config.ts` 默认输出目录统一改为 `.v0-out`，去掉调用方 env 依赖 | `$A/13`：standalone `R1_EXIT=0`、`SCANNED_NODE_FILES 5` |
| R2 | `MarvisError` 迁移后多出 `retryAfterMs` own property | 属实（亲跑 `Object.keys` 对照：lib 8 键 vs out 9 键） | `src/errors.ts` 全部字段改 `declare`（tsc 不生成运行时类字段）+ 新增 U34 形状守卫测试 | `$A/13`：`KEYS_EQUAL=true`、`IN_EQUAL=true`；pilot 20/20 |
| R3 | `package.json` test 脚本漏 `--test-reporter=tap` | 属实：仍是 `node --test lib/*.test.mjs` | `test` 与 `test:v0` 脚本均加 `--test-reporter=tap` | `$A/13`：R3 输出 `node --test --test-reporter=tap lib/*.test.mjs` |
| R4 | desktop `agent-default-model` 期望 `opencode-go`，实际 `workbuddy-global/hy4flash-free` | **不属实为 V0 缺陷**：E8 判据只要求"desktop 语义 hash 前后相同"（已 PASS）；`opencode-go` 期望在全部 v2 计划/判据文件 0 命中（V0-REVIEW-R2 补正：本报告该行自引用 1 处，不计为判据出处）；文件 mtime 21:33 早于 V0 提交 22:18 | 书面裁定为**过期预设**，非 V0 返工项，不改 desktop（见 `docs/R4-ADJUDICATION.md`） | `docs/R4-ADJUDICATION.md` |

修复后重跑：baseline 222/221/0/1、pilot 20/20/0、typecheck 0、standalone verify:entries 0，证据落在 `$A/13-rework1-rerun.txt`（canonical 与 mirror 一致）。

## V0 交付物

- `tsdown.config.ts`：双入口（Node ESM 显式 5 入口避免 tree-shaking；Client CJS 单文件 + wrapper 在 `outputOptions`）。
- `tsconfig.node.json` / `tsconfig.client.json`：两套类型检查配置。
- `src/errors.ts` / `src/protocol.ts` / `src/config.ts`：3 个 pilot 的 TS 机械迁移（行为不变、加类型）。
- `src/index.ts` / `src/bin.ts` / `src/client/index.tsx` / `src/globals.d.ts`：脚手架（V1–V3 扩展）。
- `scripts/{verify-toolchain,verify-entry-artifacts,verify-migration-map,semantic-hash}.mjs`：验证工具。
- `docs/MIGRATION-MAP.json`：31 条映射（ported=3 / pending=27 / deferred=1）。
- `tests/v0/{errors,protocol,config}.test.mjs`：19 条 pilot 测试（import 指向 `.v0-out/`）。
- `docs/V0-EVIDENCE/`：E0–E8 全量证据（`$A` 的永久镜像）。

## 本阶段踩坑与修正（不掩盖）

1. **client wrapper 的 banner/intro/footer 放顶层被忽略**：产物无 `window.__ModuleLoader__.load`。修法：移入 `outputOptions`（E2 绿）。
2. **intro 断言过严**：rolldown 会 tree-shake 未用的 `var exports = module.exports`。修法：断言聚焦 `var module = { exports: {} };` + `module.exports = factory;` + `return module.exports;` 语义（E2 绿）。
3. **`ackError` 返回类型 TS2322**：`data?.error ?? {...}` 保留 `code?: string`。修法：显式构造返回值 `{code: err?.code ?? 'UNKNOWN', message: ...}`（E3 绿）。
4. **unbundle tree-shaking 摇掉未引用导出**：`MarvisError` / `ackError` 从 `.v0-out` 消失，pilot 测试红。修法：`tsdown.config.ts` 改显式 5 入口（E5 绿）。
5. **`scripts/semantic-hash.mjs` 基线缺失**：v0.5.1 无此工具（v0.3 时期的 desktop-baseline 在清理时丢失）。修法：本轮按 Gate 0 §E8 语义重新实现（YAML→对象→canonical JSON→sha256，忽略空白抖动；js-yaml 先 profile 后 asar），E8 前后对比成立。
6. **E8 scoped git 初为 `M package.json`**：V0 有意改的工具链字段。修法：commit bootstrap（`chore(v0): bootstrap…`）后 scoped git 为空。

## V0 未验证项（显式列出，不藏脚注）

- 真实 429/402/502 错误形状（Marvis 侧从未观测）→ 仍为 mock/未观测，不在 V0 范围。
- 浏览器内 UI 渲染（13+ 断言）→ 属于 V3。
- 全量 31 文件 TS 迁移（V0 只迁 3 pilot）→ 属于 V1–V2。
- desktop profile 里装新版 → 用户未授权，V0 只装一次性 `marvis-v0` 且已 remove。

## 交接下一阶段（V1–V2）

按 `docs/PLAN-V0.md` §7：TS1 六叶子并行 → TS5 adapter → TS6 web/index/bin → 汇合；S0/S1 由 B 串行。15 agent 编排。所有 agent 必须先读 `docs/GATE0-V2.md` 与本报告。
