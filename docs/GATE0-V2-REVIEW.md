# V0 Gate 0 独立评审（C，round 2）

评审对象：`docs/GATE0-V2.md`（304 行 / 27,589 B，末行 `GATE0_V2_READY`）。
权威输入：`docs/PLAN-V0.md`（859 行）、`PLAN-MARVIS-V2-FINAL.md`（169 行，r3）、`.plan-review/toolchain-spike.md`（364 行）、`.plan-review/baseline-depgraph.md`（58 行）。
评审时间：2026-11-23 22:06（Asia/Shanghai）。只做只读检查；未改 `src/`、未装插件、未建 profile。

## 结论（恰好 4 行）

APPROVED G0-1 执行标准：E0–E8 均有命令/退出码/阈值/证据路径，E0 的 `^APPROVED G0-[1-4]` 不锚行尾，允许带一句话理由；D-G0-3 的 scoped-git 判据已按实测修正。
APPROVED G0-2 真实性：A/B/C 证据分级明确，222/221/0/1、31/9122、31/107/0 均为本机实测；mock、spike、未观测项均未被写成 V0 通过证据。
APPROVED G0-3 可行性：31 文件 / 107 边 / 0 环 / 0 悬空依赖独立复算成立；工具链三件套与 npm/DSH 输入齐备，spike 仅作可行性依据。
APPROVED G0-4 成功率：0.7201456505855999（72.0%）算术与因子表一致；落在 0.70–0.85，文件已把“首轮低于 85”列为风险，未宣称高置信。

## 1. 独立抽查（C 亲手执行）

| # | 命令 | 实际输出 | 判定 |
|---|---|---|---|
| 1 | `node -e 'console.log(0.97*0.96*0.95*0.97*0.93*0.96*0.94)'` | `0.7201456505855999` | 算术正确 |
| 2 | `node --test --test-reporter=tap lib/*.test.mjs` | `# tests 222` / `# pass 221` / `# fail 0` / `# skipped 1`，exit 0 | 与 B 逐字一致 |
| 3 | `ls lib/*.js \| grep -v '\.test\.' \| wc -l`；`cat lib/*.js \| wc -l`；`wc -l lib/client.js` | `31`；`9122`；`1996` | 31 正确 |
| 4 | `node --test lib/errors.test.mjs`（默认 reporter） | `ℹ tests 5`；TAP 为 `# tests 5` | D-G0-4 的 TAP 修正确有必要 |
| 5 | `git status --porcelain -- lib package.json cordis.patch.yml` | 无输出（exit 0） | 研发表无改动 |
| 6 | `git status --porcelain` | `?? docs/GATE0-V2-REVIEW.md`、`?? docs/GATE0-V2.md`、`?? docs/PLAN-V0.md` | 第 15 行所述三项一致 |
| 7 | `"$DSH" "$BIN" --version` | `0.2.2-rc.5`，exit 0 | CLI 入口可用 |
| 8 | `npm view` 六版本 + `npm config get prefix` | `0.22.2`/`5.9.3`/`10.34.9` 等；`H:\npm-global` 可写 | 工具链输入事实可复现 |
| 9 | 独立 DFS（31 文件，`from './x.js'`） | `files=31, edges=107, cycles=0, unresolved=[]` | G0-3 成立 |

## 2. 31 vs 32 裁定

**31 正确；不存在第 32 个文件。** `baseline-depgraph.md` 表内只有 31 行，标题“32 个”是笔误；`ls lib/*.js | grep -v '\.test\.' | wc -l` = 31，`PLAN-V0` 与本文件均按 31 执行。不得为凑标题增加、遗漏或合并文件。

`grep -c 'registerSlot' lib/client.js` 的原始值是 **5**：函数定义在 1879 行，真正的注册调用是 1894/1909/1915/1917 四处；若只数行首/缩进调用为 3，若包含 `if (!MODEL_LABEL_OFF)` 条件调用为 4。B 的“4 个已实测 slot”按调用点成立，5 不是第五个槽；该差异已在此说明，不构成 G0-3 打回。

## 3. 4 处偏差裁决

- **D-G0-1（`$A` 路径）**: 接受。lead 的 `H:/DeepSeek Harness/.plan-review/artifacts/v0` 为本轮唯一证据根；PLAN 字面路径仅作背景，E0–E8 使用同一 `$A`，不降阈值。
- **D-G0-2（`TOOLS`/`V0OUT`/`SHIM`）**: 接受。lead 前缀未提供这些变量；采用 PLAN §0.2 的 `.dsh-tmp/marvis-v0-tools`、`$P/.v0-out`，`$SHIM` 由 §2.2 的 `mkdir -p` 生成，E1 前自检 `pnpm --version` 与 `pnpm exec node -e`。
- **D-G0-3（两条自检）**: 接受。`test -f "$BIN"` 对 asar 内路径必红，改用 `"$DSH" "$BIN" --version`；未跟踪文件数判据改为 scoped `git status --porcelain -- lib package.json cordis.patch.yml` 为空。两项均属命令写法修正，不降低隔离标准；本轮已实测 scoped 输出为空。
- **D-G0-4（TAP reporter）**: 接受。Node v26.3.0 默认 reporter 输出 `ℹ tests`，PLAN §2.7 的 `# tests` 逐字期望只有 `--test-reporter=tap` 能满足；E4/E5 和 `package.json` 的 test 脚本加 TAP 属必要修正，不改变 222/221/0/1 判据。

## 4. 真实性与最高标准

- 429/402/502 仍明确标为未观测；401 只标 AUTH 失败，未把 mock 写成真实换号；spike 只作可行性依据，V0 必须用 `$A/03-build.log`、`$A/04-verify-entries.log` 自证。
- 未发现“应该可以/理论上”式结论；“降级/方案B/最小版”仅出现在禁令或否定句中，无降级路径。
- 72.0% 的“首轮低于 85”风险已写入 `:199`，Gate 0 不宣称高置信；`P_client=0.93` 的理由已从“5 槽”更正为“4 个实测槽 + 5 个 tab 面板 + 胶囊 + 单文件拆分/单入口”，与 `P_total` 一致。

## 5. 批准

四行断言均通过，V0 bootstrap 的输入、隔离判据、证据格式与工具链可行性已闭环。**批准进入 V0 bootstrap（工具链安装与双入口构建）。** V0 仍须按 E0–E8 逐项产出自己的日志；E0 的四行评审写入后，`grep -cE '^APPROVED G0-[1-4]'` 应为 4、`^REJECTED` 为 0。

GATE0_V2_PASS
