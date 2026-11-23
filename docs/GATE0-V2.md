# V0 Gate 0 共识 · dsh-connect-marvis v0.6.0（v2 / 方案 A）

> 角色：B（executor）起草。状态：**待 C 判定**（C 在 `docs/GATE0-V2-REVIEW.md` 写 4 行 APPROVED/REJECTED）。
> 本文件只写共识与证据，**不写实现代码、不改 `src/`、不装插件、不建 profile、不动 desktop**。
> 上位文件：`PLAN-MARVIS-V2-FINAL.md`（r3，最高标准，不降级）、`PLAN-MARVIS-V2.md`（r2，P1–P6/测试矩阵/七维）、`docs/PLAN-V0.md`（V0 执行计划）、`.plan-review/toolchain-spike.md`、`.plan-review/baseline-depgraph.md`。
> 四项断言的**最终结论**由 C 写入评审文件；本文件只给 B 的提案、证据与批准条件。

## 0. 口径与实测基线（B 独立复跑，2026-11-23）

本节所有数字都由 B 在 `H:/DeepSeek Harness/.study/marvis-v051` 实跑得到（完整命令与输出见附录 B，证据等级均为 A 级“真机实测”）。

| 口径 | 实测值 | 命令 |
|---|---:|---|
| Node / npm | `v26.3.0` / `11.16.0` | `node --version`、`npm --version` |
| 仓库基线 | tag `v0.5.1`，HEAD `e69ec9d`；未跟踪文件均为本轮新生成的规划/评审文档（`docs/PLAN-V0.md`、`docs/GATE0-V2.md`、`docs/GATE0-V2-REVIEW.md`，具体以 `git status --short` 为准）；`lib/` 与两个清单文件无改动 | `git rev-parse --short HEAD`、`git status --short`、`git status --porcelain -- lib package.json cordis.patch.yml`（输出为空） |
| DSH CLI 入口 | `0.2.2-rc.5`，exit 0 | `"$DSH" "$BIN" --version` |
| `lib/*.js` 运行时 | **31 个 / 9122 行** | `ls lib/*.js \| wc -l`、`cat lib/*.js \| wc -l` |
| `lib/*.test.mjs` | **23 个** | `ls lib/*.test.mjs \| wc -l` |
| 基线测试 | **`# tests 222 / # pass 221 / # fail 0 / # skipped 1`**，exit 0，15.0s | `node --test --test-reporter=tap lib/*.test.mjs` |
| `lib/client.js` | **1996 行** | `wc -l lib/client.js` |
| 依赖图 | **31 节点 / 107 边 / 0 环 / 0 悬空依赖** | 见 G0-3 的自检脚本与输出 |
| npm registry | `https://registry.npmmirror.com` 可通；`tsdown@0.22.2`、`typescript@5.9.3`、`pnpm@10.34.9`、`@types/node@22.20.0`、`@types/react@18.3.31`、`react@18.3.1` 均可解析 | `npm view <pkg> version` |
| npm prefix | `H:\npm-global`，可写 | `npm config get prefix`、`test -w` |
| pnpm 兜底 | `C:/Users/NORMAN/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.cjs` 存在，`--version` = `11.28.5` | 见附录 B |
| 当前工具链 | `pnpm`/`tsdown`/`tsc`/`corepack` 均不在 PATH（V0 bootstrap 的输入事实） | `command -v` |

与 A 的计划口径不一致的**两处**，按下列方式处理（不静默）：

1. **31 vs 32**：`baseline-depgraph.md` 标题写“32 个”，表内实际 31 行；B 实测 `lib/*.js` = 31。按 PLAN-V0 §0.1：以 **31** 为执行口径；C 若坚持 32，须在 Gate 0 给出第 32 个文件的路径与行数，否则不得增加/遗漏/合并文件。
2. **20 JS / 4141 行** 是 FINAL r3 的旧口径；V0 以本机 31 / 9122 为准（PLAN-V0 §0.1 已裁定）。

---

## G0-1 执行标准

### B 的断言（逐字引用 PLAN-V0 §4.1）

1. V0 只执行本文件 §2、§5 的命令；E1–E3 是硬出口，E4–E8 是 PASS 条件。
2. V0 的 31 个文件迁移映射以 §3.2 表为准；V0 只迁移 errors/protocol/config 三个 pilot，另外 28 个状态为 pending/deferred，不得声称全量完成。
3. 每个判定命令必须有“命令 / 退出码 / 阈值 / 证据路径”四项；证据落在 `$A`，首行写命令与时间；禁止手改数字、禁止用截图代替日志。
4. V0 不安装 desktop、不修改 `lib/`、不改 `plugins/`；`marvis-v0` 之外不改任何 profile。
5. 任一命令失败，B 停在该命令，输出 `BLOCKED-V0-*`，不得跳过后面的证据。

### E0–E8 三元组（命令 / 阈值 / 证据）

证据根目录 `$A`（本 Gate 0 采用 lead 最新前缀：`H:/DeepSeek Harness/.plan-review/artifacts/v0`；与 PLAN §0.2 的 `docs/V0-EVIDENCE` 的差异见附录 A 的 D-G0-1）。

| ID | 命令（在 `$P` 下） | 阈值 / 逐字期望 | 证据 |
|---|---|---|---|
| E0 | `test -f docs/GATE0-V2.md && echo GATE0_FILE_OK`；`grep -cE '^APPROVED G0-[1-4]' docs/GATE0-V2-REVIEW.md`；`grep -cE '^REJECTED G0-[1-4]' docs/GATE0-V2-REVIEW.md \|\| true` | `GATE0_FILE_OK`；`4`；单行 `0` | `$A/00-gate0.txt` |
| E1 | `pnpm --version`；`pnpm exec tsdown --version`；`pnpm exec tsc --version` | 实际 pnpm 版本与证据一致；含 `0.22.2`；含 `5.9.3` | `$A/01-toolchain.txt` |
| E2 | `MARVIS_BUILD_OUT="$V0OUT" pnpm build` | 退出 0；`ENTRIES_OK 3/3`；`PILOT_MODULES 3/3`；`CLIENT_WRAPPER_OK`；`NO_STATIC_HOST_IMPORTS` | `$A/03-build.log`、`$A/04-verify-entries.log` |
| E3 | `pnpm typecheck` | 退出 0；stdout/stderr 无 `error TS` | `$A/05-typecheck.log` |
| E4 | `node --test --test-reporter=tap lib/*.test.mjs` | `# tests 222`、`# pass 221`、`# fail 0`、`# skipped 1` | `$A/06-baseline-tests.log` |
| E5 | `node --test --test-reporter=tap tests/v0/*.test.mjs` | `# fail 0`；三份 pilot 测试全部存在 | `$A/07-pilot-tests.log` |
| E6 | `node scripts/verify-migration-map.mjs` | `MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1` | `$A/08-migration-map.log` |
| E7 | `test ! -e "$DSHHOME/profiles/marvis-v0" && echo PROFILE_FREE`；`"$DSH" "$BIN" plugin --profile marvis-v0 add "$P"`；`grep -q 'dsh-connect-marvis' "$A/09-dump-config.txt" && echo PLUGIN_REGISTERED`；`"$DSH" "$BIN" plugin --profile marvis-v0 remove dsh-connect-marvis` | `PROFILE_FREE`；add 退出 0；`PLUGIN_REGISTERED`；remove 退出 0 | `$A/09-*` |
| E8 | `git diff --stat -- lib/`；`git status --porcelain -- lib package.json cordis.patch.yml`；`node scripts/semantic-hash.mjs "$DSHHOME/profiles/desktop"` 前后对比 | `lib/` diff 为空；scoped status 无输出；desktop 语义 hash 相同 | `$A/10-*`、`$A/11-*`、`$A/12-lib-diff.txt` |

> E0 的正则 `^APPROVED G0-[1-4]` **不锚行尾**：评审契约允许 `APPROVED G0-n` 与 `APPROVED G0-n <一句话理由>` 两种写法，故两者都计入（等价于更严格的 `( |$)`）；REJECTED 同理。E0 的“4 条”以 C 写完四行评审后为准，当前只到 1 条 APPROVED 属流程中间态，不是失败。

> E4/E5 的 `--test-reporter=tap` 是 B 的**必要修正**：本机 Node v26.3.0 默认 spec reporter 输出 `ℹ tests 222`，不输出 `# tests 222`；PLAN §2.7 的逐字期望只有加 TAP 才可满足（见附录 A D-G0-4）。E1–E8 的“已跑/未跑”见 G0-2：Gate 0 阶段只核验工具链**输入事实**（版本可解析、registry 可通、兜底 pnpm 存在），E1 本身要在 bootstrap 之后才能跑；E1–E8 都是 V0 出口，B 在 Gate 0 批准后才执行。

### PASS / REWORK / BLOCKED

- **V0 PASS**：E0–E8 全部满足；E4 的 222/221/0/1 必须是 `lib/` 未改动情况下的结果；E7 的 profile 必须是一次性 `marvis-v0`；E8 必须证明 `lib/` 与 desktop 均未被 V0 改动。
- **V0 REWORK**：任一项不满足 → C 写打回单（ID、命令、实际输出、期望、最小修复面）→ B 只修该项；≤3 轮后仍不过 → 《阻塞报告》，不降标。
- **V0 BLOCKED**：环境级失败（registry 不可达、权限拒绝、desktop 被误改且无法复原）→ B 写 `docs/BLOCKED-V0.md`（命令/退出码/stderr 前 20 行/已尝试/未违反约束/需用户裁定项），交用户裁定；**不存在“降级后继续”路径**。

### 本阶段的自检结果

- `test -f docs/GATE0-V2.md` → 本文件生成后为真；`docs/GATE0-V2-REVIEW.md` 尚不存在，E0 在 C 写评审前必然停在 `4` 之前——这是流程预期，不是失败。
- 前置事实（附录 B）已全部实跑：Node/npm、DSH CLI、31/9122、23 测试、222/221/0/1、0 环依赖、registry 可解析。
- 两处自检修正（不修正则 S1 自检必红）：BIN 不能用 `test -f` 验证（`app.asar` 内路径在 bash 中不可 stat，应用 `"$DSH" "$BIN" --version`）；仓库基线不能用“未跟踪文件数 = 0”判定——规划/评审文档本来就会新增，隔离判据改为 `git status --porcelain -- lib package.json cordis.patch.yml` 输出为空（见 D-G0-3）。两处修正都只影响“自检命令”，不降低标准。

### C 批准条件

逐条可复跑；命令、阈值、证据路径三项缺一即 `REJECTED G0-1: <缺项>`。

候选（由 C 写入评审文件，本文件不自称通过）：`APPROVED G0-1`

---

## G0-2 真实性

### B 的断言（逐字引用 PLAN-V0 §4.2）

1. pnpm/tsdown/tsc 的版本与路径来自实际命令；pnpm 来源（DSH runtime / 本地 / 全局）写进 `$A/01-toolchain.txt`，不得写“已安装”而无路径。
2. `pnpm build` 的三件套来自 tsdown 实际产物；`ENTRIES_OK 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS` 由脚本打印，不是手写。
3. 基线 222/221/1/0 是**改动前**实测；迁移 pilot 后 `lib/` 未动，必须仍相同；若不同，先查是否动了 `lib/`。
4. **429/402 的真实 gateway 行为仍未观测**；401 只观测到“无 token/坏 token”的 AUTH 失败，未观测到真实账号失效后的换号链路；502 未观测。V0 只用 mock/状态机描述，不写“已真实验证”。V1 才做真实 429/402 取证。
5. client 的浏览器渲染、截图、DOM 断言属于 V3；V0 只验证 bundle 可构建、wrapper 正确、externals 正确；不得把“bundle 能下载”写成“UI 已通过”。
6. 若引用了 spike 的结果（0.22.2 三件套、type=module 报错、whitespace 坑），必须同时引用 `$A` 中 V0 自己产生的构建日志；spike 只作可行性依据，不作 V0 通过证据。

### 三类证据等级（本 Gate 0 与 V0 全程使用）

| 等级 | 含义 | 本文件中的例子 | 允许的写法 |
|---|---|---|---|
| **A 真机/真实进程** | 在本机真实执行、有命令与原始输出 | Node/npm、`git` 基线、DSH CLI `--version`、222/221/0/1、31/9122、依赖图扫描、registry `npm view`、DSH runtime pnpm `--version` | 可写“实测”；必须给命令与输出 |
| **B mock / 注入 / 仿真** | 由脚本构造的 gateway/mock 或状态机注入，不是真实 Marvis | 429/402/502 形状、冷却/熔断、换号链路、预算拒绝、`token.usage_logs` 的 fixture | 必须写“mock 注入”“真实形状未观测”，不得写成“已验证行为” |
| **C 未验证** | 没有可复跑证据，或明确留给后续里程碑 | 真实 429/402/502、真实账号失效后的自动换号、V3 浏览器 UI、全量 TS 迁移完成度 | 必须写“未验证/未观测”，不得用“应该可以/理论上”替代 |

### 关键边界（不得越线）

1. **真实 429/402/502 形状未观测（P3）**：gateway 的 31 个 action 白名单、历史 AUTH 401 证据都不包含 429/402/502 的真实响应体。V0/V1 只能用 mock / 失败注入描述，并在 `V0-REPORT.md`、`DIFF`、`VERDICT` 三处同时标注“实现对齐 workbuddy、真实路径未验证”。任何“已真实换号”的说法都视为证据造假。
2. **工具链 spike 是 A 的真跑，不是假设**：`toolchain-spike.md` 记录了 `type=commonjs` 首次失败、修复后三件套 hash、0.22.2/0.23.7 对比、pnpm 12 审批噪音（transcript 路径见该文件 §8）。它是**可行性证据**，不是 V0 通过证据；V0 必须在 `$A/03-build.log`、`$A/04-verify-entries.log` 生成自己的产物与断言。B 不会把 spike 的 hash 当作 V0 的 hash。
3. **A 级与 B 级不得混写**：A 级数字（222、31/9122、0 环、版本）可以进验收；B 级（429 mock）只能进“设计验证”，不能进“真实可用”维度。
4. **禁止“应该可以”**：Gate 0 与 V0-REPORT 中，凡是未实跑的命令，一律标 `UNVERIFIED` 或 `TODO(E1)`，不得用推测句替代。
5. **禁止手改数字/截图代替日志**：证据文件首行写“命令 + 时间 + 执行者”；数字由命令输出直接重定向；截图只作辅助，不作为 E0–E8 的判定证据。
6. **不允许自证清白的假绿**：`ENTRIES_OK` / `CLIENT_WRAPPER_OK` / `NO_STATIC_HOST_IMPORTS` 必须由 `scripts/verify-entry-artifacts.mjs` 打印；若脚本被跳过、被手写、或只 grep 单行（rolldown 会重排换行），视为伪造。
7. **client UI 不在 V0**：V0 只证明 `client.js` 可构建、wrapper 正确、`react-dom` 是 external、无 `process.env.NODE_ENV`；浏览器渲染与 13+ 断言属于 V3。

### C 批准条件

抽查任意一条证据的命令与输出能对上；发现编造、把 mock 写成真实、把 spike 写成 V0 证据，即 `REJECTED G0-2: <证据编号>`。

候选：`APPROVED G0-2`

---

## G0-3 可行性

### B 的断言（逐字引用 PLAN-V0 §4.3）

1. `toolchain-spike.md` 已证明 tsdown 0.22.2 双入口、type=module、react-dom external、whitespace 归一化在本机可行；V0 只需复现并固化脚本。
2. V0 范围是 3 个叶子模块 + 脚手架 + 3 个 verify 脚本 + 迁移映射，约 3 个工作日；全量 V1–V6 按 FINAL 的 36 个工作日，不在 V0 承诺。
3. 31 个文件的依赖无环（`usage→wallet→gateway`、`web-routes-console→bin` 均为单向）；可分层迁移。
4. 本机 npm registry 可通、npm prefix 可写、Node 26.3 满足 engines；若权限/代理阻断，按 §6 报告，不改架构。

### 证据（A 级，均在本机实跑）

1. **工具链可行性**：`toolchain-spike.md` 首行 `TOOLCHAIN_SPIKE: FEASIBLE`；三件套 `lib/index.js`、`lib/bin.js`、`lib/client.js` 构建成功；0.22.2 与 0.23.7 语义一致；`pnpm build` 可用。B 今日复核了可解析版本：`tsdown@0.22.2`、`typescript@5.9.3`、`pnpm@10.34.9`、`@types/node@22.20.0`、`@types/react@18.3.31`、`react@18.3.1` 全部 `npm view` 返回具体版本；registry = npmmirror，prefix = `H:\npm-global` 可写；DSH runtime 兜底 pnpm `11.28.5` 存在。**结论：V0 的 bootstrap 输入齐备，不需要“降级方案”。**
2. **四个坑与固化应对**（全部写进 V0 实现，不靠记忆）：
   - **type=module**：`package.json` 第一硬约束；否则 tsdown 加载 `.ts` 配置报 `Failed to load the ES module … Unexpected token 'export'`（spike 第 3 节原始 stderr；本机 Node 26.3.0 同样复现，说明不是 Node 版本问题）。
   - **wrapper 空白归一化**：rolldown 重排 banner/intro/footer 换行，单行 `grep` 必误判；`verify-entry-artifacts.mjs` 用 `replace(/\s+/g,'')` 后断言三段，并在 V0 重跑证明。
   - **tsdown 锁 0.22.2**：0.23.7 对 `format:'cjs' + platform:'browser'` 打 `browser is ignored` 警告；0.22.2 零警告、与 workbuddy 对齐。`package.json` 的 devDependency 必须精确 `0.22.2`，不得 `^`。
   - **react-dom/react-dom/client 必须 external**：否则浏览器 `ReferenceError: process is not defined`，整个 client import 失败（FINAL §2.2 第 2 条 / workbuddy 机制）。同时 `dependencies` 必须为空，React 只作 devDependency。
   - 附加坑（V0 会遇到的）：`dsh plugin add` 内部 `execa('pnpm')` 依赖 PATH；本机当前无 pnpm → 必须先造 `$SHIM`（§2.2）。pnpm 12 的 `ERR_PNPM_IGNORED_BUILDS` 噪音通过 `pnpm.onlyBuiltDependencies` 处理，不得用 `--ignore-scripts` 全局关闭。
3. **依赖图无环（B 自算，独立于 A 的 doc）**：对 `lib/*.js` 的 `from './x.js'` 做 DFS，
   `FILES=31`、`EDGES=107`、`CYCLES=0`、`ORPHAN_DEPS=`（空）。分组计数与迁移表一致；`web-routes-console → bin` 单向、`usage → wallet → gateway` 单向。可按 PLAN §3.3 的 B1–B6 分层推进。
4. **基线可回归**：`node --test --test-reporter=tap lib/*.test.mjs` → `# tests 222 / # pass 221 / # fail 0 / # skipped 1`，exit 0。V0 不改 `lib/`，E4 必须仍是这组数字；`git diff --stat -- lib/` 必须为空。
5. **口径可行性**：31 个文件 / 9122 行 / 23 个测试 与 PLAN §0.1、§3.2、§3.5 对齐；`client.js` 1996 行只做 V3，V0 只放 50 行脚手架；V0 不声称全量迁移。

### 剩余风险与处置（不改架构）

| 风险 | 检测 | 处置 |
|---|---|---|
| registry 临时不可达 / 权限拒绝 | `npm view` 非 0、`pnpm add` 非 0 | 换镜像/本地缓存/DSH runtime pnpm 兜底；仍失败 → `BLOCKED-V0-TOOLCHAIN`，交用户裁定 |
| `unbundle` 在 0.22.2 不镜像 `src/*.ts` | pilot 产物缺失、`tests/v0` import 失败 | 改**显式全模块 entry 列表**（不是降级）并重跑；仍失败 → `BLOCKED-V0-BUILD` |
| 0.22.2 的实际行为与 spike 有差异 | E2 三件套缺一 | 以 E2/V0 自己日志为准，回查 spike 差异，禁止放宽断言 |
| strict 类型错误集中爆发 | E3 非 0 | 逐文件修类型；禁止 `any`/`@ts-ignore`/放宽 tsconfig；确需裁决 → C 书面批准 |
| `dsh plugin add` 找不到 pnpm | `command -v pnpm` 空 | 先造 `$SHIM` 并自检 `pnpm exec node -e …`；E7 复验 |

### C 批准条件

上述每条有命令或文件依据；仅“相信 B”不构成批准。若 C 认为 `toolchain-spike.md` 不足以证明 0.22.2（而只证明了 0.23.7），须在评审中写明需要的复跑项，B 在 E1/E2 用 V0 自己的日志补齐。

候选：`APPROVED G0-3`

---

## G0-4 成功率

### B 的断言（逐字引用 PLAN-V0 §4.4）

**公式（全量 v0.6.0/v2，V0–V6）：**

```text
P_total = P_tool × P_ts × P_build × P_pool × P_client × P_regression × P_gate
        = 0.97 × 0.96 × 0.95 × 0.97 × 0.93 × 0.96 × 0.94
        = 0.720146
        = 72.0%
```

| 因子 | 取值 | 依据 | 失效条件（任一发生则重算） |
|---|---:|---|---|
| P_tool | 0.97 | spike 已装成 tsdown 0.22.2 三件套；npm registry 可通 | registry/权限阻断；pnpm shim 无法被 `dsh plugin add` 发现 |
| P_ts | 0.96 | 31 文件依赖无环；30 个 Node 模块可分层；类型以机械迁移为主 | 出现基线没有的循环依赖；strict 错误集中在 adapter/console |
| P_build | 0.95 | workbuddy 同版本 tsdown 已验证；type=module、react-dom external、whitespace 坑已知 | unbundle 不镜像且显式 entry 也失败；client wrapper 无法稳定 |
| P_pool | 0.97 | 预检换号/冷却已有实现；V2 只加状态机与真值表 | 429 真实形状与 mock 冲突；状态机变异测试大面积红 |
| P_client | 0.93 | 1996 行单文件需物理拆分（5 个 tab 面板 + 胶囊 + 4 个已实测 slot；`lib/client.js` 仅 4 处 `registerSlot`：`settings.section`、`settings.section.icon`、`conversation.input.right`、`conversation.input.model.label`，见 1894/1909/1915/1917 行）；5 是 tab 数不是槽数 | 物理拆分后 slot/portal 回归；DOM off/paint 不等；单 `./client` bundle 无法承载拆分 |
| P_regression | 0.96 | 222 测试基线全绿；迁移只改类型/路径 | 迁移导致测试数下降；`lib/` 被误改 |
| P_gate | 0.94 | C 严格按 7 维；证据链可复跑 | Gate 0 被驳回两次以上；关键证据缺失 |

- **阈值：`P_total < 0.70` 时先改方案，不得开工**；`0.70 ≤ P_total < 0.85` 允许开工但 C 必须把“低于 85”写入风险；`P_total ≥ 0.85` 才可宣称高置信。
- 本算式是 **全量 v2** 的成功率；V0 单独的成功率（build bootstrap + 3 个 pilot + 映射 + 隔离）为 **0.94**，不得把 0.94 当成全量成功率。
- 每个因子的理由必须能指向命令/文档；C 若认为某因子无依据，写 `REJECTED G0-4` 并给重算要求。

**R3 修正说明（选 (a)，保持 0.93）**：原依据把 5 个 tab 面板误写成 5 个槽，已按实仓更正为 **4 个已实测 slot + 5 个 tab 面板 + 胶囊**。0.93 保持不变的理由不是槽数，而是 **1996 行单文件的物理拆分 + 单入口打包**：拆分后 4 个 `registerSlot` 语义不变（v0.3 已浏览器实测），但 5 个 tab、portal 面板、`priority:-1` 单槽、`./client` 单 bundle 都要在拆分后重新证明；主要失败面是 wrapper/加载顺序与 DOM 断言（按 v0.3 经验约 5–7%）。若把 P_client 压到 0.90（乘积 `0.720146×0.90/0.93 = 0.6969`），按规则必须**先改方案**而不是硬凑，因此 B 判断 0.93 有据、不改乘积；V3 用 13+ 条浏览器断言先行兜住该风险。

### B 的复算与本次新增依据（不改变 A 的取值，只补证据）

- 乘法复算：`0.97×0.96 = 0.9312`；`×0.95 = 0.88464`；`×0.97 = 0.8581008`；`×0.93 = 0.798033744`；`×0.96 = 0.76611239424`；`×0.94 = 0.72014565≈0.720146`，即 **72.0%**，与 A 的算式一致。
- 本次 B 实跑可加固的因子：
  - `P_tool`：`npm view` 六个精确版本全部可解析；registry/prefix 可用；DSH runtime pnpm 兜底 `11.28.5` 存在。
  - `P_ts`：31 节点 / 107 边 / **0 环**（B 独立扫描，非引用 A 的结论）。
  - `P_regression`：基线 `222/221/0/1` 实测 exit 0；`lib/` 工作区无改动（`git status --porcelain -- lib package.json cordis.patch.yml` 无输出；未跟踪的只有规划/评审文档）。
  - `P_build`：spike 的 0.22.2 产物与 0.23.7 对比是 A 级真跑，B 复核了版本可解析与锁版约束；`unbundle` 镜像仍需在 E2 用 V0 自己的日志证明（这是 P_build 的主要残余不确定性）。
- **72.0% 落在 `0.70–0.85` 区间**：按规则允许开工，但 C 必须把“首轮低于 85”写入风险；且 Gate 0 阶段不得宣称“高置信”。任何因子失效 → 先重算；若 `<0.70` → 停，改方案后再进 V0（不是改数字）。
- 不得用 V0 的 0.94 覆盖全量 72.0%；两者用途不同，V0-REPORT 必须分开写。

### C 批准条件

复算一致、每个因子能指向已实跑证据或明确标注“spike 依据”；若认为某因子被抬高，写 `REJECTED G0-4` 并给出重算要求（含取值与依据）。

候选：`APPROVED G0-4`

---

## B 对最高标准的承诺

1. **不降级**：G1–G7 一个不砍；方案 A（tsdown + client 物理拆分）坚持到底；工具链装不上就换安装方式，不换架构、不减功能，也不把“跳过构建/只写 JS/关闭 client”当出路。
2. **不自行改验收标准**：E0–E8、七维权重、`<70% 先改方案`、`≥85% 才高置信` 只按 PLAN/FINAL 执行；需要变更时必须由 C 书面批准（或用户裁定），B 不自降门槛、不合并判据、不删测试。
3. **不做假证据**：所有“通过”必须附命令、退出码、输出文件；mock 标 mock、未观测标未观测、spike 只作可行性依据；不手改数字、不截图代日志、不用“应该可以”收尾；发现自证清白的假绿立即主动撤回。
4. **遇阻塞出报告**：环境级/范围级阻塞一律 `docs/BLOCKED-V0.md`（命令、退出码、stderr、已尝试、未违反的约束、需用户裁定项），不绕、不猜、不静默降级。
5. **不动禁区**：V0 不改 `lib/`、不改 `plugins/`、不装 desktop、不建 `marvis-v0` 之外的 profile；E8 用语义 hash 证明 desktop 未被改动，`lib/` diff 必须为空。
6. **交付即证据**：V0 结束提交 `docs/V0-EVIDENCE/`（按 `$A` 路径）与 `docs/V0-REPORT.md`，逐项对应 E0–E8；V0 未验证项（真实 429/402/502、浏览器 UI、全量迁移）在报告里显式列出，不藏在脚注里。

---

## 附录 A：需 C 在 Gate 0 一并裁定的 4 处偏差

> 这些偏差只涉及**环境前缀与命令写法**，不降低任何阈值。C 若驳回，B 在 E1 前改回并在 `$A/00-gate0.txt` 记录；不影响架构与范围。

| ID | 偏差 | 依据 | B 的处理（建议） |
|---|---|---|---|
| D-G0-1 | `$A` 路径：lead 最新前缀为 `H:/DeepSeek Harness/.plan-review/artifacts/v0`；PLAN §0.2 写 `$P/docs/V0-EVIDENCE` | lead 的交接消息（2026-11-23）优先 | 采用 lead 的 `$A`；C 复跑 E0–E8 时用同一路径；若 C 要求 PLAN 字面，B 切换到 `docs/V0-EVIDENCE` 并同步本文件 |
| D-G0-2 | lead 前缀未给 `TOOLS`/`V0OUT`，且 `SHIM` 目录当前不存在（`H:/DeepSeek Harness/.plan-review/pnpm-shim`） | PLAN §0.2；B 实测 `ls` 为空、`pnpm` 不在 PATH | 采用 PLAN §0.2 的 `TOOLS="…/.dsh-tmp/marvis-v0-tools"`、`V0OUT="$P/.v0-out"`；§2.2 的 `mkdir -p` 负责创建 `$SHIM`；E1 前自检 `pnpm --version` 与 `pnpm exec node -e …` |
| D-G0-3 | 前缀自检两项按 PLAN 字面必红：`test -f "$BIN"`（asar 内路径，bash 不可 stat）、`git status --porcelain \| wc -l` = 0（实际有未跟踪的 `docs/PLAN-V0.md`、`docs/GATE0-V2.md`、`docs/GATE0-V2-REVIEW.md`） | B 实测：`BIN_OK` 未打印但 `"$DSH" "$BIN" --version` = `0.2.2-rc.5` exit 0；`git status --short` 的未跟踪项全是本轮新生成的规划/评审文档；`git status --porcelain -- lib package.json cordis.patch.yml` 输出为空 | 自检改用 `"$DSH" "$BIN" --version`（期望 `0.2.2-rc.5`）与 `git status --porcelain -- lib package.json cordis.patch.yml`（期望无输出，即研发表无改动）；两项都写入 `$A/00-gate0.txt` |
| D-G0-4 | E4/E5 与 `package.json` 的 `test` 脚本没有 TAP reporter，Node v26.3.0 默认输出 `ℹ tests 222`，不满足 `# tests 222` | B 实测：默认 reporter 无 `# tests`；加 `--test-reporter=tap` 后逐字命中 | E4/E5 命令加 `--test-reporter=tap`；`package.json` 的 `test` 脚本同步加该参数（V0 交付物，属允许修改的 B0 共享文件）；若 C 要求不改脚本，则验收解析 `ℹ tests`，但 E4 的逐字期望需由 C 书面改写 |

## 附录 B：本次 B 实测的原始命令与输出（A 级）

```text
$ node --version
v26.3.0
$ npm --version
11.16.0
$ git rev-parse --short HEAD
e69ec9d
$ git status --porcelain
?? docs/PLAN-V0.md
# 时间点：本文件生成前。此后新增 docs/GATE0-V2.md 与本轮评审报告，均属规划/评审文档；
# 研发表是否被动过，以 `git status --porcelain -- lib package.json cordis.patch.yml`（当前为空）为准。
$ "$DSH" "$BIN" --version
0.2.2-rc.5          (exit 0)
$ ls lib/*.js | wc -l
31
$ cat lib/*.js | wc -l
9122
$ ls lib/*.test.mjs | wc -l
23
$ wc -l lib/client.js
1996
$ node --test --test-reporter=tap lib/*.test.mjs
# tests 222
# pass 221
# fail 0
# skipped 1
（exit 0，duration_ms 15003.36）
$ npm config get registry
https://registry.npmmirror.com
$ npm config get prefix
H:\npm-global
$ test -w "H:/npm-global" && echo PREFIX_WRITABLE=1
PREFIX_WRITABLE=1
$ npm view tsdown@0.22.2 version        -> 0.22.2
$ npm view pnpm@10.34.9 version        -> 10.34.9
$ npm view typescript@5.9.3 version    -> 5.9.3
$ npm view @types/node@22.20.0 version -> 22.20.0
$ npm view @types/react@18.3.31 version-> 18.3.31
$ npm view react@18.3.1 version        -> 18.3.1
$ test -f C:/Users/NORMAN/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.cjs && echo DSH_PNPM_EXISTS=1
DSH_PNPM_EXISTS=1
$ "H:/NodeJS/node.exe" "$DSH_PNPM" --version
11.28.5
$ command -v pnpm   -> (空)          # V0 需要 §2.2 的 shim
$ command -v tsdown -> (空)
$ command -v tsc    -> (空)
$ command -v corepack -> (空)
```

依赖图自检（B 写的一次性脚本，只读 `lib/*.js`）：

```text
FILES=31
CYCLES=0
EDGES=107
ORPHAN_DEPS=
```

## 附录 C：本文件的输入与字数

| 输入 | 行数 | 字节 |
|---|---:|---:|
| `docs/PLAN-V0.md` | 859 | 50581 |
| `PLAN-MARVIS-V2-FINAL.md`（r3） | 169 | 11739 |
| `PLAN-MARVIS-V2.md`（r2） | 288 | 25503 |
| `.plan-review/toolchain-spike.md` | 364 | 15481 |
| `.plan-review/baseline-depgraph.md` | 58 | 4326 |

> 本文件不修改以上任何输入；所有“逐字引用”均来自上述版本（读取时间 2026-11-23）。

GATE0_V2_READY
