# B0 工具链验收报告（hybrid single-copy wave build）

日期：2026-11-23
前置：`docs/V0-REVIEW-R2.md` = `V0-APPROVED`；`docs/CONTRACTS-V2.md` = `CONTRACTS_OK 54330`；`docs/V1-EXEC-MECHANICS.md` = `V1_MECHANICS_OK 25417`；`docs/V1-PATH-ADJUDICATION.md` = `V1_PATH_ADJUDICATED`；`docs/V1-HYBRID-BUILD.md` = `V1_HYBRID_BUILD_ADJUDICATED`。

## 1 B0 交付物

| 类别 | 文件 | 作用 |
|---|---|---|
| 脚本 | `scripts/assert-wave-out.mjs` | 拒绝非 `.v2-out/<wave>`、拒绝 lib（cutover 前） |
| 脚本 | `scripts/build-test-shadow.mjs` | 由 MAP 生成 `.v2-test/`（31 targets + manifest + client.js） |
| 脚本 | `scripts/check-test-targets.mjs` | manifest 闸 + `--wave` / `--self-test` 负向对照 |
| 脚本 | `scripts/stage-legacy.mjs` | 把 27 个 pending 的 `lib/*.js` 原样拷进本波目录 + `.v2-out/package.json` |
| 脚本 | `scripts/verify-entry-artifacts.mjs` | `--wave` 读 MAP 校验 30 node + RUNTIME_TOTAL 31/31 |
| 脚本 | `scripts/promote-lib.mjs` | cutover 唯一允许写 lib 的脚本（本波不运行） |
| 配置 | `docs/MIGRATION-MAP.json` | 补 `runtimeTotal=31` |
| 配置 | `package.json` | `build:wave` 链含 stage-legacy；`pretest` 生成影子；`test`=TAP |
| 配置 | `.gitignore` | 忽略 `.v0-out/` `.v2-out/` `.v2-test/` |
| 测试 | `tests/*.test.mjs` | 23 文件从 `lib/` git mv 到 `tests/`，仅改 import 前缀，断言零改动 |

## 2 双类 bug 与裁决（详见 V1-HYBRID-BUILD.md）

首版"每波只编已迁移模块、其余读 lib"得 222 测试 / 14 fail：影子把测试指向 `.v2-out/b0/errors.js`，而 `lib/adapter.js` 的 `err instanceof MarvisError` 解析到 `lib/errors.js`，两份类原型链不同导致 `instanceof` 恒 false。`docs/V1-HYBRID-BUILD.md` 裁决改为"单副本产物目录"：tsdown 只编 3 个 ported，stage-legacy 原样拷 27 个 pending 到同目录，目录内每模块恰好一份。

第二个坑：把 `lib/*.js` 直接当 tsdown entry 会让 pending 的内部 `import './errors.js'` 被 rolldown 再打一份进 `lib/` 子目录 → 仍有双份 `errors`。改为原样拷贝解决。

第三个坑：产物若放深度 1（`.v2-<wave>`），`lib/bin.js:30` 的 `require('../package.json')` 解析失败；保留文档约定的深度 2（`.v2-out/<wave>`）并由 stage-legacy 拷一份 `package.json` 到 `.v2-out/`，与 lib/ 布局对齐。

## 3 B0 出口判据实测（canonical 证据 `$A/b0-evidence.txt`）

| 判据 | 期望 | 实测 | 结果 |
|---|---|---|---|
| `build:wave` 退出 | 0 | 0 | PASS |
| `STAGED_LEGACY` | 27 | 27 | PASS |
| `WAVE b0 ENTRIES` | 30 | 30 | PASS |
| `NODE_MODULES_OK` | 30/30 | 30/30 | PASS |
| `RUNTIME_TOTAL` | 31/31 | 31/31 | PASS |
| `ENTRIES_OK` / `PILOT_MODULES` | 3/3 | 3/3 | PASS |
| `CLIENT_WRAPPER_OK` / `NO_STATIC_HOST_IMPORTS` | 出现 | 出现 | PASS |
| 产物目录 js 数 / 子目录数 | 31 / 0 | 31 / 0 | PASS |
| 全量 `pnpm test` | 222/221/0/1 | 222/221/0/1 | PASS |
| `check-test-targets --wave b0` | `migrated=3 legacy=28 total=31` exit0 | 同 | PASS |
| `check-test-targets --self-test` | 负向对照 exit0（能变红） | `NEGATIVE_CONTROL_FAIL_OK` exit0 | PASS |
| `pnpm typecheck` | exit0 | exit0 | PASS |
| `lib/*.js` 字节不变 | sha 全 OK | 全 OK | PASS |

## 4 未做 / 边界

- B0 只交付工具链，`build:wave` 的 30 个 node 模块里只有 3 个是真迁移（pilots）；其余 27 个是 v0.5.1 原样拷贝。这 222 通过只能称"混合目标回归"，不是"新产物全绿"。
- `promote-lib.mjs` 已写但不运行；cutover 前的 `lib/` 冻结未破。
- 未碰 desktop profile；未安装插件；未改任何产品行为/断言/错误码/JSON 字段。

B0_READY
