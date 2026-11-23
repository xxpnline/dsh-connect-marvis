# V0 bootstrap 复审（C，R2）

复审对象：`H:/DeepSeek Harness/.study/marvis-v051`，commit `67ed78b`。
复审时间：2026-11-23 22:31–22:38（Asia/Shanghai）。只读复审；未改产品源码/文档、未装 desktop、未建持久 profile；仅写本文件与 `$A/review-c/` 证据。

V0-APPROVED

## 1. R1/R2/R3 独立复跑

| ID | 我的命令 | 退出码 | 我的实际输出 | 结论 |
|---|---|---:|---|---|
| R1 | `env -u MARVIS_BUILD_OUT pnpm verify:entries` | 0 | `ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 5` | 已闭环 |
| R2 | `pnpm build` 后，`new MarvisError(CODES.AUTH)` 的 lib vs `.v0-out` 键对照 | 0 | 两边键均为 `code,detail,en,name,raw,retryable,status,zh`；`"retryAfterMs" in err` 两边均 **false** | 已闭环 |
| R2b | `node --test --test-reporter=tap tests/v0/*.test.mjs` | 0 | `# tests 20 / # pass 20 / # fail 0 / # skipped 0` | 已闭环（U34 在列） |
| R3 | `node -e 'console.log(require("./package.json").scripts.test)'`；`pnpm test` | 0/0 | `test` 已含 `--test-reporter=tap`；`# tests 222 / # pass 221 / # fail 0 / # skipped 1` | 已闭环 |

补充：`pnpm build` 自身也输出 `ENTRIES_OK 3/3`、`PILOT_MODULES 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS`、`SCANNED_NODE_FILES 5`；`package.json` 的 `test:v0` 同样已带 TAP。

## 2. R4 裁定复核：接受为非阻断观察项，但裁定文案有一处事实错误

我核对的事实：

1. **E8 判据确实没有 provider 取值要求。** `docs/GATE0-V2.md:58` 只要求 `lib/` diff 为空、scoped status 无输出、desktop 语义 hash 前后相同；没有“`agent-default-model` 必须是 opencode-go”的验收条件。此条成立。
2. **“全部 v2 文档 0 命中”不成立。** 我按 lead 的同一范围实测，`grep -rn 'opencode-go' PLAN-MARVIS-V2.md PLAN-MARVIS-V2-FINAL.md .plan-review docs/GATE0-V2.md docs/PLAN-V0.md docs/V0-REPORT.md` 得到 **1 个文件命中**：`docs/V0-REPORT.md:51`，即 R4 行自身。该行正是 `opencode-go` 的“期望”表述，属于**自引用**；在 `PLAN-MARVIS-V2{,-FINAL}.md`、`.plan-review/`、`GATE0-V2.md`、`PLAN-V0.md` 中为 0。因此正确表述应是“v2 判据/计划 0 出处；`V0-REPORT` 的 R4 行有自引用（或该行仅在裁定后新增）”，不能写“全部 v2 文档 0 命中”。该错误不改变 R4 的非阻断性质，但必须改文案，避免下一轮引用错误事实。
3. **时间线与哈希成立。** desktop `cordis.patch.yml` mtime `2026-11-23 21:33:00`，早于 V0 提交 `22:18`；`PROFILE_SEMANTIC_HASH e2d5845c…9d85b` 前后一致；E8 scoped git 为空。V0 未触碰 desktop，此条成立。

结论：**接受 R4 降为非阻断观察项**——E8 无 provider 判据、V0 未碰 desktop、`opencode-go` 的期望只来自本轮任务消息/裁定后的报告行，不是 v2 计划/判据。不改 desktop；该观察项不进入 V0 放行条件。但 `docs/R4-ADJUDICATION.md` 与 `docs/V0-REPORT.md:51` 的“0 命中”应改为“计划/判据 0 命中，报告行自身 1 处”，并在 V1 前修正，否则会留下可被引用的错误证据。

## 3. E0–E8 回归抽查

| ID | 结果 | 结论 |
|---|---|---|
| E0 | `grep -cE '^APPROVED G0-[1-4]'` = 4；`^REJECTED` = 0 | PASS |
| E1 | pnpm 10.34.9；`pnpm exec node -e` OK；install 无 `ERR_PNPM_IGNORED_BUILDS` | PASS |
| E2 | 无 env 的 `pnpm verify:entries` 0，五条 OK 全在 | PASS（R1 修复后） |
| E3 | `pnpm typecheck` exit 0，无 `error TS` | PASS |
| E4 | 222/221/0/1 | PASS |
| E5 | 20/20/0/0 | PASS |
| E6 | `MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1` | PASS |
| E7 | 上一轮已用自建 `marvis-v0-c` 验证 add → dump 3 → remove，profile 已删除；本轮未复用 lead profile | PASS |
| E8 | scoped git 空；desktop 语义哈希 `e2d5845…` 前后一致 | PASS |

上一轮 E2 的默认目录问题、`MarvisError` 形状漂移、`package.json` 漏 TAP 均已闭环；本轮未发现新的产品级返工项。

## 4. 非阻断项

- `docs/V0-REPORT.md:51` 与 `docs/R4-ADJUDICATION.md` 的“0 命中”表述需修正为“计划/判据 0 命中，报告行自身 1 处自引用”。
- E3 的 stderr 仍有 Windows 路径噪声 `'H:\DeepSeek' is not recognized`，但 exit 0、无 `error TS`；不阻断，V1 前查清。
- E7 的正确 CLI 形式是 `--profile <name> --dump-config`；`plugin --profile ... --dump-config` 是错误用法，建议在 V1 文档固定。

## 5. 未验证项

- 真实 429/402/502 错误形状（仍未观测；V0 范围外）。
- 浏览器 UI 渲染与 13+ 断言（V3）。
- 31 文件全量 TS 迁移（V1–V2）。
- desktop 安装新版（用户未授权；V0 未安装）。

## 6. 结论

V0 的 E0–E8、R1/R2/R3 返修与隔离证据均已独立复跑通过；R4 按上述依据降为非阻断观察项（附文案更正）。**V0 放行，可启动 V1 全量迁移**；V1 仍须保留真实 429/402/502 为未验证项，不得把 V0/mock 结果写成真实行为。

V0_REVIEW_DONE
