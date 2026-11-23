# V1 执行机制澄清附录（构建输出 / 测试真回归 / 所有权 / 席位模板 / cutover）

状态：**FROZEN（执行前冻结）**  
适用：`H:/DeepSeek Harness/.study/marvis-v051` 的 V1–V3 全量 TS 迁移；V0 已完成，C 已给 `V0-APPROVED`，`CONTRACTS-V2.md` 已收口。  
本文件只解决**执行机制**，不改已批准的 `GATE0-V2`、`CONTRACTS-V2`、`V0-REPORT`，也不写产品实现代码。

> **覆盖声明（B0 后新增，必读）**：本文件 §1.2 表格与 §2.5 波次对照里的"node entry 数"（b0=5、w1=6…）是**旧机制口径**，已被 `docs/V1-HYBRID-BUILD.md` 裁决覆盖。现行口径：**每波产物目录恒含 30 个 node 模块 + 1 个 client = 31**（`RUNTIME_TOTAL 31/31`、`NODE_MODULES_OK 30/30`）；其中只有 `ported` 模块由 tsdown 从 `src/*.ts` 编译，其余 `pending` 由 `stage-legacy.mjs` 原样拷贝。**如果本文件某处的数字与 `V1-HYBRID-BUILD.md` 冲突，一律以后者为准。** 另：环境前缀里的 `SHIM` 已修正为 `marvis-v0-shim`（旧的 `marvis-gate0/pnpm-shim` 在本机不存在）。

## 0 环境前缀（每条命令先执行）

```bash
export ELECTRON_RUN_AS_NODE=1
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
P="H:/DeepSeek Harness/.study/marvis-v051"
A="$P/artifacts/v1"
SHIM="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim"
export PATH="$SHIM:$PATH"
cd "$P"
```

硬规则：V1 全部构建命令必须显式带 `MARVIS_BUILD_OUT` 与 `MARVIS_WAVE`；禁止在 V1 迁移波次里执行裸 `pnpm build`（其默认 `.v0-out` 虽不碰 `lib/`，但产物不构成任何波次证据）。`pnpm` 只从 `$SHIM` 解析；`node` 使用系统 Node v26.3.0。

## 1 Q1：V1–V3 迁移期间 node 构建产物输出到哪里

### 1.1 结论（FROZEN）

**W1–W6 及 V2/V3 全程输出到独立目录 `.v2-out/<wave>`；`clean:true` 只允许清理该目录。`lib/` 在整个迁移期间只读、绝不作为任何波次的 `outDir`。** 到 cutover 波，先构建到 `.v2-out/cutover`，经 C 复跑后再用一次性 promotion 步骤写入 `lib/`；promotion 完成后才把默认输出改为 `lib`，并加“31 入口齐全才允许 clean lib”的守卫。

理由只有一条是决定性的：`tsdown.config.ts:31` 当前 `OUT = process.env.MARVIS_BUILD_OUT || '.v0-out'`，node config 是 `clean:true`；V1 每波 entry 只含已迁移模块，若 `outDir=lib`，每波会删除 `lib/` 中尚未迁移、但仍被 222 条基线测试 import 的旧模块，造成大面积 `MODULE_NOT_FOUND`。独立目录把“构建产物”与“被测试的旧源码”物理隔离，且每波产物可留作该波证据。

### 1.2 每波取值（逐字执行）

| 波次 | `MARVIS_WAVE` | `MARVIS_BUILD_OUT` | 本波结束时应有的 node entry 数（不含 client） | 产物用途 |
|---|---|---|---:|---|
| B0 工具链 | `b0` | `.v2-out/b0` | 5（现有 index/bin/errors/protocol/config） | 只验证构建脚本，不作迁移证据 |
| W1 | `w1` | `.v2-out/w1` | 6（+flatten/i18n/capabilities） | 3 个真叶子迁移 |
| W2 | `w2` | `.v2-out/w2` | 14（+8 个 L2/L3） | 第二波 |
| W3 | `w3` | `.v2-out/w3` | 18（+4） | 第三波 |
| W4 | `w4` | `.v2-out/w4` | 23（+5） | 第四波 |
| W5 | `w5` | `.v2-out/w5` | 24（+adapter） | 汇聚层 |
| W6 | `w6` | `.v2-out/w6` | 30（+6） | 最后 6 个 node 模块 |
| V2 | `v2` | `.v2-out/v2` | 30 + pool 新增 | 池实现期，另行登记新增 entry |
| V3 | `v3` | `.v2-out/v3` | 30（client 单独构建） | client 物理拆分 |
| cutover | `cutover` | `.v2-out/cutover` | 30（+client 共 31 runtime） | 全量重构建，供 C 复跑 |
| 迁移后 | 默认 | `lib`（仅 cutover 后） | 30（+client 共 31 runtime） | 发布产物 |

入口数是**累计**的，不是每波重建。W1 的 6 个 node entry 同时包含 V0 已迁的 errors/protocol/config 和本波三个叶子；未迁移模块不出现在 entry 里，因此不会进入 `.v2-out/w1`，也就不会被测试误用。client 始终单独由 client config 产出，不计入 node entry 数，由 `CLIENT_WRAPPER_OK` 和 `RUNTIME_TOTAL 31/31` 单独核对。

### 1.3 每波固定命令与逐字期望

```bash
MARVIS_BUILD_OUT=".v2-out/w1" MARVIS_WAVE="w1" pnpm build:wave
```

`build:wave` 在 B0 由 lead 加入 `package.json`，语义固定为：先跑 `node scripts/assert-wave-out.mjs`，再跑 `tsdown`，最后跑 `node scripts/verify-entry-artifacts.mjs --wave`。期望 stdout 至少包含：

```text
BUILD_OUT .v2-out/w1
WAVE w1 ENTRIES 30
NODE_MODULES_OK 30/30
ENTRIES_OK 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
```

同时必须满足：

```bash
( cd "$P" && sha256sum lib/*.js | sort ) > "$A/lib-before-w1.sha256"
# ... 该波所有构建/测试结束后 ...
( cd "$P" && sha256sum -c "$A/lib-before-w1.sha256" )
```

期望 `lib/*.js` 31 行全部 `OK`；任何一行 `FAILED` 立即停止，说明构建配置仍指向了 `lib/`。W2–W6 把 `w1` 替换为对应波次；V2/V3 同理。

### 1.4 守卫（B0 必须实现，之后冻结）

1. `scripts/assert-wave-out.mjs`：`MARVIS_WAVE` 必须是 `b0|w1|...|w6|v2|v3|cutover` 之一；`MARVIS_BUILD_OUT` 必须等于上表值（解析为绝对路径后比较）；V1–V3 波次中若解析结果等于 `$P/lib`，退出 1 并打印 `REFUSE_LIB_BEFORE_CUTOVER`。缺失任一环境变量同样退出 1，打印 `BUILD_OUT_REQUIRED`，不得默认。
2. `verify-entry-artifacts.mjs` 扩展 `--wave`：读 `docs/MIGRATION-MAP.json`，断言该波累计 node entry 全部产出、无缺失、client wrapper 仍可加载、node 产物无静态宿主 import。输出 `NODE_MODULES_OK <n>/<n>` 与 `RUNTIME_TOTAL <m>/31`，n 必须等于上表 node entry 数，m 必须等于 n+client（client 已构建时 31）。
3. cutover 后的默认输出改为 `lib` 时，`tsdown.config.ts` 内必须在 `clean:true` 之前执行守卫：从 `MIGRATION-MAP.json` 读 `runtimeTotal`，若 `<31` 或 entry 数不等于 31，抛错 `REFUSE_CLEAN_LIB_PARTIAL_ENTRY`。这样后续任何“只带部分 entry 的 `pnpm build`”都不可能清空 `lib/`。
4. `.gitignore` 由 lead 追加 `.v2-out/` 与 `.v2-test/`；两者都不得提交。若 C 复跑需要产物，按本文件命令现场生成。

### 1.5 为什么不是“每波直接写 lib/，最后再恢复”

不可行。`clean:true` 是构建器的行为，不是脚本约定；任何一次忘记传 `MARVIS_BUILD_OUT` 的裸 `pnpm build` 都会把默认 `.v0-out` 当目标，不会碰 `lib/`，但一旦有人为了“方便”把默认改成 `lib`，下一波就会删除未迁移文件。独立目录 + 默认不指向 lib + cutover 守卫，三层同时成立才满足“最完美、不降级”。

## 2 Q2：222 条基线测试如何保持“真回归”

### 2.1 裁决（FROZEN）

采用**带影子目标的单一测试树**，不采用“旧测试 + 新测试”双份，也不采用“每波只测新模块”的局部测试。

- 在 B0/W1 一次性把 `lib/*.test.mjs` 23 个文件移到 `tests/*.test.mjs`；测试内容、断言、fixture 不变，只改 import 目标。
- 测试不再直接 import `./x.js`，而是 import `../.v2-test/targets/<module>.js`。影子目录位于**仓库根 `<P>/.v2-test/`**（不是 `tests/.v2-test/`）：从 `tests/*.test.mjs` 出发，`..` 即仓库根，故 `../.v2-test` 正好解析到 `<P>/.v2-test/`。该目录由 `scripts/build-test-shadow.mjs` 按当前波次生成：
  - 已迁移模块 → 指向 `.v2-out/<wave>/<module>.js`；
  - 未迁移模块 → 指向 `lib/<module>.js`；
  - client 测试 → `<P>/.v2-test/client.js`，V1 期间是 `lib/client.js` 的复制，V3 起是 `.v2-out/v3/client.js` 的复制。
- 这样 23 个测试文件只有一份，222 条断言只有一份；每波切换的是“目标映射”，不是“测试副本”。C 看到的 `# tests 222` 始终是同一批测试。

### 2.2 影子目录与 manifest

`<P>/.v2-test/manifest.json`（生成物，不提交）固定形状：

```json
{
  "version": 1,
  "wave": "w1",
  "out": ".v2-out/w1",
  "generatedAt": "2026-11-23T00:00:00.000Z",
  "modules": {
    "flatten": { "status": "ported", "target": ".v2-out/w1/flatten.js", "sha256": "<64hex>" },
    "adapter": { "status": "pending", "target": "lib/adapter.js", "sha256": "<64hex>" }
  },
  "client": { "status": "legacy", "target": "lib/client.js", "sha256": "<64hex>" }
}
```

`modules` 必须覆盖 `MIGRATION-MAP.json` 的全部 31 个 runtime 模块；缺一个即 `MANIFEST_INCOMPLETE`。`status` 只能是 `ported|pending|legacy`；`wave=cutover` 时不允许 `pending|legacy`。

`<P>/.v2-test/targets/<module>.js` 是生成 shim，内容只允许（`targets/` 在仓库根，上溯 2 层回到仓库根）：

```js
export * from '../../.v2-out/w1/flatten.js'
```

对有 default export 的模块（`accounts.js:330` 的 `export default AccountStore`）追加一行：

```js
export { default } from '../../lib/accounts.js'
```

相对路径由生成器计算，不手写；shim 只做转发，不含逻辑。`<P>/.v2-test/client.js` 是目标 client 文件的字节复制，供现有 `client.test.mjs` 的 `CLIENT_PATH` 改为 `join(import.meta.dirname,'..','.v2-test','client.js')` 后读取。

### 2.3 生成与测试命令

B0 在 `package.json` 增加并冻结：

```json
{
  "scripts": {
    "build:wave": "node scripts/assert-wave-out.mjs && tsdown && node scripts/verify-entry-artifacts.mjs --wave",
    "pretest": "node scripts/build-test-shadow.mjs --from-env",
    "test": "node --test --test-reporter=tap tests/*.test.mjs",
    "test:v0": "node --test --test-reporter=tap tests/v0/*.test.mjs"
  }
}
```

每波执行：

```bash
MARVIS_BUILD_OUT=".v2-out/w1" MARVIS_WAVE="w1" pnpm build:wave
MARVIS_WAVE="w1" pnpm test
```

期望末尾（Node TAP）：

```text
# tests 222
# pass 221
# fail 0
# skipped 1
```

任何 `# tests` 不是 222、`# fail` 不是 0，都判该波失败；不得用 `--test-name-pattern`、`--test-skip` 或删测试来“变绿”。

### 2.4 防止“222 全绿但测的是旧代码”的四道闸

1. **manifest 闸**：`<P>/.v2-test/manifest.json` 只由生成器写；生成器读 `MIGRATION-MAP.json`，已 `ported` 的模块必须指向 `.v2-out/<wave>`，指向 `lib` 直接退出 1 `TARGET_STALE`。
2. **import 闸**：新增 `tests/_checks/target-integrity.test.mjs`（放在 `_checks/` 子目录，不被 `tests/*.test.mjs` 的 222 计数；单独运行）扫描 23 个测试文件，断言不存在直接相对 import 运行时代码：
   ```bash
   grep -nE "from ['\"]\./[^'\"]+\.js['\"]|import\(['\"]\./[^'\"]+\.js['\"]\)" tests/*.test.mjs
   ```
   期望无输出。命中即 `DIRECT_IMPORT_FORBIDDEN`，必须改为影子目标。该闸的执行命令固定为：
   ```bash
   node --test --test-reporter=tap tests/_checks/target-integrity.test.mjs
   ```
3. **负向对照闸**：`scripts/check-test-targets.mjs --self-test` 故意把当前波一个已迁移 target 改回 `lib/`，要求检查器以非零退出并打印 `NEGATIVE_CONTROL_FAIL_OK`；自动恢复原 manifest。若负向对照仍然“全绿”，说明闸门本身失效，整波停止。
4. **cutover 双跑**：cutover 时先把 manifest 全部指向 `.v2-out/cutover`，跑 222；promotion 后再把 manifest 全部指向 `lib/`，再跑 222。只有这两次都 `# fail 0`，才可宣称“222 在新产物上通过”。波次中的 222 只能称为“混合目标回归”，不得写成“新产物全绿”。

`check-test-targets.mjs` 的固定输出：

```text
TARGETS wave=w1 migrated=6 legacy=25 total=31
NEGATIVE_CONTROL_FAIL_OK expected=1 got=1
```

其中 `migrated` 必须等于 `MIGRATION-MAP.json` 中 `ported` 数（W1 结束时为 6，含 V0 的 3 个 pilots），`legacy` 为其余，`total=31`。cutover 输出：

```text
TARGETS wave=cutover migrated=31 legacy=0 total=31
```

### 2.5 波次目标对照

| 波次 | 新增迁移 | 累计 ported | 测试目标 |
|---|---:|---:|---|
| B0 | 0 | 3 | 3 个 V0 pilots 指向 `.v2-out/b0`，其余 28 个 `lib/`；用于验证影子机制 |
| W1 | flatten/i18n/capabilities | 6 | 3 个新叶子指向 `.v2-out/w1`，其余 28 个仍 `lib/` |
| W2 | 8 个 L2/L3 | 14 | 14→`.v2-out/w2`，17→`lib/` |
| W3 | 4 个 | 18 | 18→`.v2-out/w3`，13→`lib/` |
| W4 | 5 个 | 23 | 23→`.v2-out/w4`，8→`lib/` |
| W5 | adapter | 24 | 24→`.v2-out/w5`，7→`lib/` |
| W6 | 6 个 | 30 | 30→`.v2-out/w6`，1（client）仍 `lib/` |
| V3 | client | 31 | 31→`.v2-out/v3` |
| cutover | — | 31 | 31→`.v2-out/cutover`；promotion 后 31→`lib/` |

### 2.6 路径敏感测试的固定改法

移动测试时只允许改这些路径，不改断言：

- `client.test.mjs:12`：`CLIENT_PATH = join(import.meta.dirname, '..', '.v2-test', 'client.js')`；生成器负责复制 legacy/新 client。
- `bin.test.mjs:44`：`join(import.meta.dirname,'..','package.json')` 从 `tests/` 到仓库根仍正确，不改。
- `state-store.test.mjs:39`：`join(here,'..','scripts','fixtures','state-increment.mjs')` 从 `tests/` 到根仍正确，不改。
- `scripts-args.test.mjs:8`：`PLUGIN_DIR=join(dirname(fileURLToPath(import.meta.url)),'..')` 从 `tests/` 到根仍正确，不改。
- `accounts.test.mjs:323` 与 `web-routes.test.mjs` 的动态 import 全部改为 `../.v2-test/targets/<module>.js`；不得保留 `./activity.js` 这类相对运行时旧文件。

## 3 Q3：共享文件所有权

### 3.1 所有权表（FROZEN）

| 文件/目录 | 所有者 | 允许谁改 | 规则 |
|---|---|---|---|
| `tsdown.config.ts`（含 entry 列表、clean、banner） | lead | 仅 lead | 每波结束由 lead 追加 entry；只增不删；删除 entry 需 lead+C 书面批准 |
| `docs/MIGRATION-MAP.json` | lead | 仅 lead | 状态 `pending→ported→cutover` 只能由 lead 在波次验收后写 |
| `package.json` | lead | 仅 lead | scripts/devDeps/exports 只由 lead 改；席位不得加依赖 |
| `tsconfig.node.json` / `tsconfig.client.json` | lead | 仅 lead | 保持 strict；不允许席位放宽 |
| `<P>/.v2-test/**`（仓库根） | lead（生成器） | 仅 `scripts/build-test-shadow.mjs` 自动生成 | 不提交、不手改；席位不得写 manifest |
| `scripts/**` | lead / B0 工具席位 | B0 完成后冻结；仅 lead | V1 开始后不得由普通席位修改；发现缺陷交 lead |
| `docs/V1-EXEC-MECHANICS.md`、`GATE0-V2`、`CONTRACTS-V2` | lead | 仅 lead | 席位只读 |
| `src/index.ts`、`src/bin.ts`、`src/web-routes/router.ts` | lead | 仅 lead | 跨模块编排文件 |
| `src/client/index.tsx`、`src/client/**` | V3 client 席位 | 该席位 | 按 §5 契约拆 panels；不得改 server |
| `src/<module>.ts` | 对应 TS 席位 | 仅该席位 | 一文件一主；禁止跨文件“顺手修” |
| `tests/<module>.test.mjs` | 对应 TS 席位 | 仅该席位 | 只允许按 §2.6 改 import/路径，不改断言 |
| `lib/**` | v0.5.1 基线 | 仅 cutover promotion 脚本 | 迁移期间任何席位不得写、不得格式化、不得删 |
| `desktop` profile（仓库外） | 用户 | 无人 | V1 全程不安装、不改配置；只在用户签核后的可选步骤操作 |

### 3.2 每波结束的整合流程（只有 lead 执行）

1. 收集该波席位回报，确认每个席位的 `git diff --name-only` 仅含其 owned files；
2. 更新 `docs/MIGRATION-MAP.json` 中本波模块状态为 `ported`，记录 commit/测试证据；
3. 更新 `tsdown.config.ts` entry 列表：先加入本波全部模块，再跑 `pnpm build:wave`；entry 不允许出现未 `ported` 的模块，也不允许漏掉已 `ported` 模块；
4. 运行 `scripts/build-test-shadow.mjs` 生成新波次 manifest；
5. 在干净工作区跑 `pnpm test`（222/221/1/0）与 `node scripts/check-test-targets.mjs --wave wN`；
6. 通过后由 lead 提交一个“wave integration” commit；席位不提交共享文件，不自行改 map/entry。

若两个席位需要同一共享文件（例如 `pool` 与 `web-routes` 都要改 `src/web-routes/router.ts`），该文件只由 lead 在整合时改；席位提交自己的模块文件与测试，lead 合入路由注册。

## 4 Q4：每波席位任务模板（可直接填）

### 4.1 泛化模板

```text
SEAT: <TSx-Wn>
WAVE: <w1|...|w6|v2|v3>
OWNS（只允许改这些）:
  - src/<module>.ts
  - tests/<module>.test.mjs
DEPENDS_ON: <已 ported 模块列表；未 ported 的不得直接 import>
MUST_NOT_TOUCH:
  - tsdown.config.ts, package.json, tsconfig.*, docs/MIGRATION-MAP.json
  - lib/**, scripts/**, .v2-test/**
  - 其它席位的 src/*.ts / tests/*.test.mjs
  - desktop profile、已批准文档
COMMANDS（逐条执行并留输出）:
  cd "H:/DeepSeek Harness/.study/marvis-v051"
  export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"
  MARVIS_BUILD_OUT=".v2-out/<wave>" MARVIS_WAVE="<wave>" pnpm build:wave
  MARVIS_WAVE="<wave>" pnpm test
  pnpm typecheck
  node --test --test-reporter=tap tests/<module>.test.mjs
EXPECTED:
  BUILD_OUT .v2-out/<wave>
  NODE_MODULES_OK <累计node>/<累计node>
  RUNTIME_TOTAL <累计node+client>/31
  ENTRIES_OK 3/3
  CLIENT_WRAPPER_OK
  NO_STATIC_HOST_IMPORTS
  # tests 222 / # pass 221 / # fail 0 / # skipped 1
  TARGETS wave=<wave> migrated=<累计> legacy=<余数> total=31
REPORT（固定格式）:
  SEAT_READY <seat>
  FILES: <git diff --name-only，必须只含 owns>
  COMMANDS: <每条命令 + 关键输出行>
  TESTS: 222/221/1/0
  TYPE: PASS
  BLOCKERS: none | BLOCKED:<精确错误>
```

### 4.2 W1 具体示例（三个真叶子）

```text
SEAT: TS1-W1-leaves
WAVE: w1
OWNS:
  - src/flatten.ts        （基线 lib/flatten.js 107 行，零 import）
  - src/i18n.ts           （基线 lib/i18n.js 130 行，仅 node:fs/node:path）
  - src/capabilities.ts   （基线 lib/capabilities.js 416 行，零 import）
  - tests/flatten.test.mjs（8 tests）
  - tests/i18n.test.mjs   （4 tests）
  - tests/capabilities.test.mjs（12 tests）
DEPENDS_ON: 无（三个都是 L0 真叶子）
MUST_NOT_TOUCH: §4.1 全部；另不得改 errors/protocol/config（V0 已迁）
COMMANDS:
  cd "H:/DeepSeek Harness/.study/marvis-v051"
  export PATH="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim:$PATH"
  MARVIS_BUILD_OUT=".v2-out/w1" MARVIS_WAVE="w1" pnpm build:wave
  MARVIS_WAVE="w1" pnpm test
  pnpm typecheck
  node --test --test-reporter=tap tests/flatten.test.mjs tests/i18n.test.mjs tests/capabilities.test.mjs
EXPECTED:
  BUILD_OUT .v2-out/w1
  WAVE w1 ENTRIES 30
  NODE_MODULES_OK 30/30
  ENTRIES_OK 3/3
  CLIENT_WRAPPER_OK
  NO_STATIC_HOST_IMPORTS
  # tests 222 / # pass 221 / # fail 0 / # skipped 1
  TARGETS wave=w1 migrated=6 legacy=25 total=31
  子集：# tests 24 / # pass 23 / # fail 0 / # skipped 1
REPORT:
  SEAT_READY TS1-W1-leaves
  FILES: src/flatten.ts src/i18n.ts src/capabilities.ts tests/flatten.test.mjs tests/i18n.test.mjs tests/capabilities.test.mjs
  TESTS: 222/221/1/0
  BLOCKERS: none
```

失败处置：只允许修自己文件；若失败来自共享构建/影子（如 `NODE_MODULES_OK` 不对），立即 `BLOCKED:<stderr 原样>` 交 lead，不得改 `tsdown.config.ts`、`package.json`、map 来“绕绿”，不得删测试或改断言。

## 5 Q5：cutover 判据

### 5.1 允许 cutover 的必要条件（全部满足，缺一即停）

1. `MIGRATION-MAP.json` 31 个 runtime 模块全部 `ported`；`src/` 存在对应 30 个 node 入口 + `src/client/index.tsx`；`lib/` 仍为 v0.5.1 原样。
2. `.v2-out/cutover` 全量构建成功，31 个模块齐全，client wrapper 正确，node 产物无静态宿主 import。
3. 222 条测试在 `.v2-out/cutover` 上全绿：`# tests 222 / # pass 221 / # fail 0 / # skipped 1`。
4. `check-test-targets --wave cutover` 输出 `migrated=31 legacy=0 total=31`；负向对照仍能失败。
5. `pnpm typecheck` 退出 0。
6. C 在独立副本上复跑同一组命令，输出 `C_RERUN_OK`；C 未通过则不得 promotion。
7. `desktop` profile 全程未被修改；`v0.5.1` tag 存在且可回滚。

### 5.2 cutover 构建与测试（逐字命令）

```bash
cd "$P"
export PATH="$SHIM:$PATH"
( cd "$P" && sha256sum lib/*.js | sort ) > "$A/lib-before-cutover.sha256"
MARVIS_BUILD_OUT=".v2-out/cutover" MARVIS_WAVE="cutover" pnpm build:wave
MARVIS_WAVE="cutover" pnpm test
node scripts/check-test-targets.mjs --wave cutover
pnpm typecheck
```

期望关键输出：

```text
BUILD_OUT .v2-out/cutover
WAVE cutover ENTRIES 30
NODE_MODULES_OK 30/30
RUNTIME_TOTAL 31/31
ENTRIES_OK 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
# tests 222
# pass 221
# fail 0
# skipped 1
TARGETS wave=cutover migrated=31 legacy=0 total=31
```

并核对 `lib/` 未变：

```bash
( cd "$P" && sha256sum -c "$A/lib-before-cutover.sha256" )
```

期望 31 行 `OK`；任何 `FAILED` 停止。

### 5.3 C 独立复跑

C 使用只读副本，不复用 lead 的 `.v2-out`；副本放在仓库外，避免嵌套 worktree 污染：

```bash
C_WT="$P/../c-rerun-v1"
rm -rf "$C_WT"
git -C "$P" worktree add "$C_WT" <candidate-commit>
cd "$C_WT"
export PATH="$SHIM:$PATH"
pnpm install --offline --frozen-lockfile
MARVIS_BUILD_OUT=".v2-out/cutover" MARVIS_WAVE="cutover" pnpm build:wave
MARVIS_WAVE="cutover" pnpm test
node scripts/check-test-targets.mjs --wave cutover
pnpm typecheck
```

期望同 §5.2（`NODE_MODULES_OK 30/30` + `RUNTIME_TOTAL 31/31`），并额外输出 `C_RERUN_OK cutover 31/31 222/221/1/0`。若 `pnpm install --offline` 因缓存缺失失败，C 记录 `RERUN_BLOCKED` 并拒绝；不得改用 lead 的产物或跳过测试来“通过”。

### 5.4 promotion（唯一允许写 lib/ 的步骤）

```bash
node scripts/promote-lib.mjs --from ".v2-out/cutover" --expect 31
# LIB_PROMOTED 31/31
# LIB_BACKUP artifacts/v1/lib-v051-before-cutover.tar
( cd "$P" && sha256sum lib/*.js | sort ) > "$A/lib-after-cutover.sha256"
diff -u "$A/lib-before-cutover.sha256" "$A/lib-after-cutover.sha256" || true
```

`promote-lib.mjs` 必须：先备份现有 `lib/` 到 `$A/lib-v051-before-cutover.tar`；清空 `lib/` 仅一次；复制 31 个 `.js`（30 node + `client.js`）；复算 `MIGRATION-MAP` 的 31 个模块全部存在；失败时从备份恢复并退出非零。`sha256` 必然不同，`diff` 只作留档，不作为失败条件。

promotion 后立刻验证新 `lib/`：

```bash
MARVIS_WAVE="lib" pnpm test
# # tests 222 / # pass 221 / # fail 0 / # skipped 1
node -e "import('./lib/index.js').then(m => console.log('INDEX_LOAD_OK', typeof m.apply === 'function'))"
# INDEX_LOAD_OK true
node lib/bin.js version
# 0.6.0
```

`lib` 测试也必须 222/221/1/0；若失败，从 `$A/lib-v051-before-cutover.tar` 恢复并停止，禁止带着失败产物继续。

### 5.5 回滚与收尾

```bash
RB="$P/../rollback-v051"
rm -rf "$RB"
git -C "$P" rev-parse --verify refs/tags/v0.5.1
# e69ec9d...
git -C "$P" worktree add "$RB" v0.5.1
( cd "$RB" && node --test --test-reporter=tap lib/*.test.mjs )
# # tests 222 / # pass 221 / # fail 0 / # skipped 1
git -C "$P" worktree remove "$RB"
```

回滚验收还必须记录：

- `v0.5.1` tag 手工创建的副本可独立运行测试（上述 worktree）；
- `desktop` 的 `package.json`、`cordis.patch.yml` 前后 sha256 相同（V1 不安装 desktop）；
- `git status --short` 为空，且 `.v2-out/`、`.v2-test/` 未入库；
- 只有在 C 给出 `V1-APPROVED` 后才打 `v0.6.0` tag；打 tag 前保留 `v0.5.1`。

### 5.6 cutover 后构建配置

cutover commit 中由 lead 修改 `tsdown.config.ts` 默认值：

```ts
const OUT = process.env.MARVIS_BUILD_OUT || 'lib'
```

并在 `tsdown` 执行前调用 `assertFullEntrySet()`：读取 `docs/MIGRATION-MAP.json`，要求 `runtimeTotal === 31` 且当前 entry 键数 `=== 31`；否则抛 `REFUSE_CLEAN_LIB_PARTIAL_ENTRY`。只有在守卫通过时 `clean:true` 才允许作用于 `lib/`。此后任何新增模块都必须先入 entry/map，再构建；不允许用 `clean:false` 掩盖缺失 entry。

## 6 执行顺序（B0 → W1 → … → cutover）

1. **B0（lead 工具席位）**：加 `build:wave`/`pretest`/`test`、`assert-wave-out`、`build-test-shadow`、`check-test-targets`、`verify-entry-artifacts --wave`、`promote-lib`；移动 23 个测试并改 import；生成 W1 前 manifest；跑 `MARVIS_BUILD_OUT=.v2-out/b0 MARVIS_WAVE=b0 pnpm build:wave`，期望 `NODE_MODULES_OK 5/5`、`ENTRIES_OK 3/3`；`pnpm test` 仍是 222/221/1/0，且 `TARGETS wave=b0 migrated=3 legacy=28`。
2. **W1**：单席位 TS1 写 6 个 L0（errors/config 已迁，重点 flatten/i18n/capabilities + 对应测试），按 §4.2。
3. **W2–W6**：每波按 §1.2 更新 entry，按 §2.5 更新 manifest；每波必须 `lib` 未变 + 222 全绿；W5 adapter 单独跑一次集成/仿真回归（不替代 222）。
4. **V3 client**：按 `CONTRACTS-V2` §5 拆 panels；client 构建到 `.v2-out/v3`，`client.test.mjs` 指向 `.v2-test/client.js`；浏览器断言沿用 v0.3 的 off/paint 全等与 `exceptions=0`，不因迁移降低。
5. **cutover**：§5.2–§5.6；C 的 `V1-APPROVED` 是唯一放行条。

## 7 证据路径（C 可复跑）

| 证据 | 路径 | 判定 |
|---|---|---|
| 每波构建 | `$P/.v2-out/<wave>/` | 产物存在；`verify-entry-artifacts` 输出 `NODE_MODULES_OK n/n`、`RUNTIME_TOTAL m/31` |
| 每波测试 | `$A/w<wave>-test.tap` | 222/221/1/0 |
| 影子 manifest | `$P/.v2-test/manifest.json` | 31 模块、status 与 map 一致 |
| 目标审计 | `$A/targets-<wave>.json` | `migrated+legacy=31`、无 stale |
| lib 未变 | `$A/lib-before-<wave>.sha256` | `sha256sum -c` 31 行 OK |
| cutover | `$A/cutover-test.tap`、`$A/cutover-build.log` | 222/221/1/0；`NODE_MODULES_OK 30/30`、`RUNTIME_TOTAL 31/31` |
| C 复跑 | `$A/c-rerun/`、`$A/c-rerun.log` | `C_RERUN_OK` |
| 回滚 | `$A/rollback-v051/`、`$A/rollback-test.tap` | 222/221/1/0 |
| desktop 未动 | `$A/desktop-before.sha256`、`after` | 两文件 hash 相同 |

本附录自生效起，任何波次不得以“先写 lib 再修”或“只跑新测试”替代上述流程；违反即按 `GATE0-V2` 的返工条款处理，不以工期为由降级。

V1_MECHANICS_OK 26077
