# W1 迁移报告（TS1 三叶子：flatten / i18n / capabilities）

日期：2026-11-23
前置：`docs/B0-REVIEW.md` = `B0-APPROVED`；`docs/V1-HYBRID-BUILD.md` 单副本口径；`docs/CONTRACTS-V2.md` §5 已冻结 client 契约（client-shell 设计一次性完成，不单独出报告）。

## 1 迁移内容

| 基线 | TS 源 | 行数 | 导出 | 依赖 |
|---|---|---:|---|---|
| `lib/flatten.js` | `src/flatten.ts` | 117 | `blocksToText`/`flatten`/`truncate` | 无 |
| `lib/i18n.js` | `src/i18n.ts` | 149 | 字典/解析函数 | node:fs/node:path |
| `lib/capabilities.js` | `src/capabilities.ts` | 419 | action 分层表/`ACTION_META`/统计函数 | 无 |

纯类型化，行为/字符串/导出名零改动。类型化处理：
- flatten：`unknown` + `isRecord` 守卫替代 JSDoc `any`，`parts: unknown[]` 保 `join('')` 行为；
- i18n：`Locale` 联合类型 + `isLocale` 守卫，动态 `settings.json` 用 `isRecord` 收窄；
- capabilities：局部 `interface Lane/ActionMeta` + `type Risk`，非空断言均为 type-only（编译擦除）。
- 三文件均无 `any`/`as any`/`@ts-ignore`/`@ts-expect-error`。

席位自检：tsc 0；约 60 例 transpile 运行时等价（含 surrogate pair 截断、全部 block 类型、i18n 优先级、capabilities 全表/错误文案）；字面量逐字比对采用**递归字符串叶子计数**（i18n DICT 65、LANE_ACTIONS 54、ACTION_META 198 个字符串叶子，非对象条目数——对象条目实际为 DICT zh/en 各 32 键、LANE_ACTIONS 7 条、ACTION_META 33 键），叶子全部 0 差异；对象级深度相等另由 C 的 417 例对拍证明；中文标记 `[历史已截断]`/`[图片]`/`(图片输入开启)` 保留。

## 2 lead 集成

`docs/MIGRATION-MAP.json`：三条目 `pending → ported`（ported 3→6，pending 27→24，deferred 1）。其余文件由 lead 独占改动。

## 3 W1 出口判据实测（canonical 证据 `$A/w1-evidence.txt`）

| 判据 | 期望 | 实测 | 结果 |
|---|---|---|---|
| `build:wave w1` | exit0 | exit0 | PASS |
| `STAGED_LEGACY` | 24 | 24 | PASS |
| `WAVE w1 ENTRIES` / `NODE_MODULES_OK` | 30 / 30/30 | 30 / 30/30 | PASS |
| `RUNTIME_TOTAL` | 31/31 | 31/31 | PASS |
| `ENTRIES_OK`/`PILOT_MODULES`/`CLIENT_WRAPPER_OK`/`NO_STATIC_HOST_IMPORTS` | 全绿 | 全绿 | PASS |
| 产物目录 js 数 / 子目录 | 31 / 0 | 31 / 0 | PASS |
| 三叶子产物存在 | yes×3 | yes×3 | PASS |
| 全量 `pnpm test` | 222/221/0/1 | 222/221/0/1 | PASS |
| 叶子子集 3 文件 | 24/23/0/1 | 24/23/0/1 | PASS |
| `check-test-targets --wave w1` | `migrated=6 legacy=25 total=31` | 同 | PASS |
| `--self-test` 负向对照 | exit0 | OK | PASS |
| `pnpm typecheck` | exit0 | exit0 | PASS |
| `lib/*.js` 字节不变 | 全 OK | 全 OK | PASS |

## 4 边界

- W1 的 222 通过仍是"混合目标回归"（6 个 ported / 25 个 pending），不是新产物全绿。
- client-shell 设计已由 `CONTRACTS-V2.md` §5 冻结，本波不写 client 代码、不动 desktop、不安装插件。
- 未改任何测试断言、错误码、JSON 字段。

W1_READY
