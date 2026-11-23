# Marvis Connector v0.6.0（v2）— V0 详细执行计划

> 计划角色：A（计划制定者）。本文件只做计划与验收设计，不含实现代码，不安装任何东西，不改 `plugins/`。
> 执行角色：B（executor）。审核角色：C（reviewer）。
> 上位文件：`PLAN-MARVIS-V2-FINAL.md`（r3，最高标准）、`PLAN-MARVIS-V2.md`（r2 的 P1–P6、G1–G7、测试矩阵、七维验收）、`CONSOLIDATED-REVIEW.md`。
> 用户已定稿三项：**G1–G7 全做；方案 A（tsdown 构建链 + client 物理拆分 + 全量 TS 迁移）；429 换号对齐 workbuddy**。任何“做不到就降级”的路径均不得进入本计划。

## §0 口径、环境前缀与事实基线

### 0.1 口径裁定（先解决“20 / 31 / 32”的矛盾）

本机在 `H:/DeepSeek Harness/.study/marvis-v051`（v0.5.1 tag，`v2-develop` 分支，HEAD `e69ec9d`）实测：

| 口径 | 实测值 | 说明 |
|---|---:|---|
| `lib/*.js` 运行时文件 | **31 个** | `ls lib/*.js \| wc -l` = 31；`git ls-tree v0.5.1 lib \| grep '\.js$'` = 31 |
| `lib/*.js` 总行数 | **9122 行** | `wc -l lib/*.js` 合计 |
| `lib/*.test.mjs` | **23 个** | `node --test lib/*.test.mjs` |
| 测试结果 | **tests 222 / pass 221 / fail 0 / skipped 1** | 2026-11-23 实测 |
| `lib/client.js` | **1996 行** | 浏览器模块，V3 专项拆分 |
| 20 个“核心根模块”合计 | **约 4003 行** | 不含 `accounts/pool/state-store/web-routes-*/index/bin/client` |

- FINAL r3 写的“20 个 JS（4141 行）”与本机实测的 31 个 / 9122 行不一致。**31 是本计划的执行口径**；`client.js` 计入 31，但单独在 V3 迁移。
- `baseline-depgraph.md` 标题写“32 个”，表内只有 31 行。本计划按 31 执行。**C 若坚持 32，必须在 Gate 0 指出第 32 个文件的路径与行数**；否则不得增加、遗漏或合并文件。
- 20 个核心根模块的行数以本机 4003 为准；FINAL 的 4141 不再作为验收数字。
- 本计划的 31 个文件是“V1–V5 全量迁移”的完整集合，不是 V0 一次迁完；V0 只做工具链、脚手架、3 个叶子模块的纵向切片和迁移映射，**不得把 V0 说成已全量迁移**。

### 0.2 每个新会话先执行的环境前缀

```bash
export ELECTRON_RUN_AS_NODE=1
export DSH="H:/deepseek/DeepSeek Harness.exe"
export BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
export P="H:/DeepSeek Harness/.study/marvis-v051"
export DSHHOME="C:/Users/NORMAN/.dsh"
export A="$P/docs/V0-EVIDENCE"
export TOOLS="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-tools"
export SHIM="H:/DeepSeek Harness/.dsh-tmp/marvis-v0-shim"
export V0OUT="$P/.v0-out"
export UIPROFILE="marvis-ui"
export UIPORT="17801"
export PATH="$SHIM:$PATH"
```

前缀自检（不创建目录、不装包）：

```bash
node --version
npm --version
test -f "$DSH" && echo DSH_OK
test -f "$BIN" && echo BIN_OK
cd "$P" && git rev-parse --short HEAD && git status --porcelain | wc -l
```

逐字期望（本机 2026-11-23）：

```text
v26.3.0
11.16.0
DSH_OK
BIN_OK
e69ec9d
0
```

- `git status --porcelain | wc -l` 必须是 `0`；B 开始前若不为 0，先停下记录 `git status --porcelain`，不得覆盖未提交改动。
- `A`、`TOOLS`、`SHIM`、`V0OUT` 由 B 在 V0 创建；A 本轮不创建。
- 所有命令默认在 `$P` 下执行；`$DSH`、`$BIN`、`$DSHHOME` 均为既存路径。

### 0.3 本机工具链事实（2026-11-23 实测）

| 项 | 值 | 证据 |
|---|---|---|
| Node | `v26.3.0` | `node --version` |
| npm | `11.16.0` | `npm --version` |
| npm prefix | `H:\npm-global` | `npm config get prefix` |
| registry | `https://registry.npmmirror.com` | `npm config get registry`；`npm view` 可通 |
| pnpm（PATH） | **无** | `command -v pnpm` 为空 |
| tsdown | **无** | `command -v tsdown` 为空 |
| corepack | **无** | `command -v corepack` 为空 |
| 可选 npm 版本 | pnpm 12.21.0、tsdown 0.23.7、typescript 7.0.2、@types/react 19.3.0 | `npm view <pkg> version` 实测 |

- `toolchain-spike.md` 已验证：本机 npm 本地安装 + tsdown 0.22.2 双入口可构建；该 spike 是可行性证据，不是 V0 交付。
- Spike 的首次失败必须作为硬约束写进实现：`package.json` 若为 `"type":"commonjs"`，`tsdown.config.ts` 的 `export default` 会报 `Failed to load the ES module ... Unexpected token 'export'`，且错误文案伪装成 Node 问题。**V0 的 `package.json` 第一行必须是 `"type":"module"`**。
- Client wrapper 断言不能按单行 `grep`；rolldown 会重排 banner/intro/footer 的换行。必须 `replace(/\s+/g,'')` 后匹配。
- 0.23.7 在 `format:"cjs" + platform:"browser"` 下打印 `browser is ignored` 警告；0.22.2 无此警告。**锁 0.22.2**。

### 0.4 A 本轮实际做过/没做过

- 已读：FINAL、r2、CONSOLIDATED-REVIEW、baseline-depgraph、toolchain-spike、workbuddy tsdown/package/client、基线 31 个 JS 的文件清单与行数。
- 已实测：`node/npm` 版本、npm prefix/registry、`npm view` 版本、基线 `lib/*.js` 数量/行数、`node --test lib/*.test.mjs` 的 222/221/1/0。
- **没有**执行 `pnpm install`、`pnpm build`、`tsc`、`dsh plugin add`、任何 web/浏览器命令；本计划里的判定命令均由 B/C 执行，A 不冒充已跑。
- 本计划中的“期望输出”是判定口径；未知的运行时 JSON 数值只要求结构/字段，不编造具体数字。

## §1 A → B → C 交接顺序与职责

### 1.1 角色

| 角色 | 职责 | 禁止 |
|---|---|---|
| A（计划） | 本文件；定义命令、阈值、证据路径、分工、Gate 0 草案 | 改源码；装包；替 B 宣称通过 |
| B（执行） | 读本文件 → 写 Gate 0 → 等 C 批准 → bootstrap → V0 切片 → 证据 → `V0-REPORT.md` | 在 Gate 0 批准前安装/构建；伪造证据；降级方案；动 desktop |
| C（审核） | 逐条审 Gate 0；复跑 §5 命令；只给 PASS / REWORK（附打回单） | 改 B 的代码/数字；用“看起来可以”代替命令 |

### 1.2 交接顺序（硬顺序）

```text
S0 A 完成 PLAN-V0.md（本文件）
S1 B 读全文 + 跑 §0.2 自检 → 写 docs/GATE0-V2.md（四项断言）
S2 C 写 docs/GATE0-V2-REVIEW.md（每项 APPROVED 或 REJECTED + 理由）
   ├─ 4/4 APPROVED 且 0 REJECTED → S3
   ├─ 任一 REJECTED → B 只改 GATE0-V2.md 对应项 → 回到 S2（不计入代码返工轮次）
   └─ 两轮仍无法达成 → 停止，输出《阻塞报告》，交用户裁定
S3 B 执行 §2 bootstrap（硬出口 E1–E3）
S4 B 执行 V0 纵向切片（errors/protocol/config）与 E4–E8
S5 B 写 docs/V0-EVIDENCE/V0-REPORT.md，交 C
S6 C 从干净会话复跑 E1–E8 → docs/VERDICT-V0.md
   ├─ PASS → 进入 V1（错误分类 + 池 store）
   └─ REWORK → B 按打回单修复；≤3 轮；仍不过 → 《阻塞报告》，不降标
```

### 1.3 Gate 0 文件格式（C 可直接 grep）

`docs/GATE0-V2.md` 必须含四节，标题逐字：

```text
## G0-1 执行标准
## G0-2 真实性
## G0-3 可行性
## G0-4 成功率
```

`docs/GATE0-V2-REVIEW.md` 每项一行，逐字格式：

```text
APPROVED G0-1
APPROVED G0-2
APPROVED G0-3
APPROVED G0-4
```

驳回时用 `REJECTED G0-2: <一句话理由>`。判定命令：

```bash
test -f "$P/docs/GATE0-V2.md" && echo GATE0_FILE_OK
grep -cE '^APPROVED G0-[1-4]$' "$P/docs/GATE0-V2-REVIEW.md"
grep -cE '^REJECTED G0-[1-4]' "$P/docs/GATE0-V2-REVIEW.md" || true
```

逐字期望：

```text
GATE0_FILE_OK
4
0
```

- 第二行必须是 `4`；第三行必须是单行 `0`。`grep -c` 无匹配时自己会打印 `0`；不要写成 `|| echo 0`，否则会多出一行 `0`。
- 4/4 APPROVED 之前，B 不得执行 §2 的任何安装/构建命令，也不得创建 `src/` 文件。

### 1.4 交接产物清单

| 阶段 | B 产出 | C 产出 |
|---|---|---|
| Gate 0 | `docs/GATE0-V2.md` | `docs/GATE0-V2-REVIEW.md` |
| V0 | `docs/V0-EVIDENCE/` 全套、`docs/V0-REPORT.md` | `docs/VERDICT-V0.md` |
| 阻塞 | `docs/BLOCKED-V0.md`（命令、退出码、stderr、已尝试项、用户需裁定的问题） | 复核阻塞是否真实 |

## §2 工具链 bootstrap（V0 硬出口）

### 2.1 目标事实

- 目标目录：`$P`（v0.5.1 基线，**不改 `lib/`**）。
- 新源码：`$P/src/`；构建产物：`$P/.v0-out/`；正式 `lib/` 在 V1 才开始替换。
- 包管理器：pnpm；构建器：tsdown **0.22.2**；类型：TypeScript **5.9.3**；React 类型：React 18 系列（与 workbuddy 对齐）。
- 安装源：`https://registry.npmmirror.com`（已实测可通）；全局 prefix `H:\npm-global`。
- 任何安装失败都不得改用“跳过构建/只写 JS/关闭 client”绕过；按 §6 输出阻塞报告。

### 2.2 安装 pnpm（按顺序尝试，直到 `pnpm --version` 可执行）

**路径 1（推荐）：本地安装 pnpm 10.34.9 + shim**

```bash
mkdir -p "$TOOLS/node" "$SHIM" "$A"
npm install --prefix "$TOOLS/node" pnpm@10.34.9 --registry https://registry.npmmirror.com
cat > "$SHIM/pnpm.cmd" <<'EOF'
@echo off
"H:\NodeJS\node.exe" "H:\DeepSeek Harness\.dsh-tmp\marvis-v0-tools\node\node_modules\pnpm\bin\pnpm.cjs" %*
EOF
cat > "$SHIM/pnpm" <<'EOF'
#!/usr/bin/env bash
exec "H:/NodeJS/node.exe" "H:/DeepSeek Harness/.dsh-tmp/marvis-v0-tools/node/node_modules/pnpm/bin/pnpm.cjs" "$@"
EOF
chmod +x "$SHIM/pnpm"
pnpm --version
```

逐字期望（路径 1）：

```text
10.34.9
```

**路径 2：全局安装（路径 1 失败时；不建 shim，直接使用全局命令）**

```bash
npm install -g pnpm@10.34.9 --registry https://registry.npmmirror.com
pnpm --version
```

**路径 3：本机 DSH runtime pnpm（零下载兜底；版本以实测为准）**

```bash
DSH_PNPM="C:/Users/NORMAN/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.cjs"
test -f "$DSH_PNPM" && "H:/NodeJS/node.exe" "$DSH_PNPM" --version
cat > "$SHIM/pnpm.cmd" <<'EOF'
@echo off
"H:\NodeJS\node.exe" "C:\Users\NORMAN\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs" %*
EOF
cat > "$SHIM/pnpm" <<'EOF'
#!/usr/bin/env bash
exec "H:/NodeJS/node.exe" "C:/Users/NORMAN/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.cjs" "$@"
EOF
chmod +x "$SHIM/pnpm"
pnpm --version
```

- 该路径来自本机 DSH runtime 目录；B 必须先用 `test -f` 证实。若不存在，直接走路径 4。
- 走路径 3 时，`pnpm --version` 的期望是**实际输出的 DSH runtime 版本**（例如 `11.28.5`），不是 `10.34.9`；把版本与路径写进证据。

**路径 4：pnpm 12.21.0（spike 已验证可用，但会打印 build 审批噪音）**

```bash
npm install --prefix "$TOOLS/node" pnpm@12.21.0 --registry https://registry.npmmirror.com
# 把 $SHIM/pnpm.cmd 与 $SHIM/pnpm 指回 $TOOLS/node/node_modules/pnpm/bin/pnpm.cjs 后
pnpm --version
```

- 若走路径 4，必须在 `package.json` 写 `pnpm.onlyBuiltDependencies`（见 §2.3），并在证据中记录 `pnpm 12.21.0` 与 `ERR_PNPM_IGNORED_BUILDS` 是否仍出现；出现即按 §2.3 处理，不得用 `--ignore-scripts` 全局关闭。
- 无论哪条路径，**最终 `pnpm` 必须是 PATH 上可执行的那一个**；`dsh plugin add` 内部 `execa('pnpm')` 依赖 PATH，没有 shim 会报 `spawn pnpm ENOENT`。路径 2 的全局命令已在 PATH，无需 shim；其余路径必须用 `$SHIM`。
- 同时存在多个 pnpm 时，只允许 `$SHIM` 指向最终选中的一个；不得让 `pnpm --version` 与 `$A/01-toolchain.txt` 不一致。

**shim 自检：**

```bash
pnpm --version
pnpm exec node -e "console.log('PNPM_EXEC_OK')"
```

逐字期望：

```text
10.34.9
PNPM_EXEC_OK
```

（仅路径 1/2/4 的第一行是 `10.34.9`；路径 3 替换为实际 DSH runtime 版本，第二行必须始终是 `PNPM_EXEC_OK`。）

### 2.3 依赖、package.json、pnpm 配置

在 `$P` 执行：

```bash
pnpm add -D tsdown@0.22.2 typescript@5.9.3 @types/node@22.20.0 @types/react@18.3.31 @types/react-dom@18.3.7 react@18.3.1 react-dom@18.3.1
```

`package.json` 必须含以下字段（值逐字；`files` 可保留基线已有项）：

```json
{
  "name": "dsh-connect-marvis",
  "version": "0.6.0",
  "type": "module",
  "main": "./lib/index.js",
  "types": "./lib/index.d.ts",
  "bin": { "dsh-connect-marvis": "./lib/bin.js" },
  "exports": {
    ".": { "types": "./lib/index.d.ts", "import": "./lib/index.js" },
    "./client": "./lib/client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/*.json": "./locale/*.json",
    "./package.json": "./package.json"
  },
  "files": ["lib", "locale", "docs", "cordis.patch.yml", "README.md"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-ui-settings",
        "@deepseek-ai/dsh-client-ui-conversation"
      ]
    }
  },
  "scripts": {
    "build": "tsdown && node scripts/verify-entry-artifacts.mjs",
    "verify:entries": "node scripts/verify-entry-artifacts.mjs",
    "typecheck": "tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.client.json --noEmit",
    "test": "node --test lib/*.test.mjs",
    "test:v0": "node --test tests/v0/*.test.mjs",
    "check": "pnpm build && pnpm typecheck && pnpm test"
  },
  "dependencies": {},
  "devDependencies": {
    "@types/node": "22.20.0",
    "@types/react": "18.3.31",
    "@types/react-dom": "18.3.7",
    "react": "18.3.1",
    "react-dom": "18.3.1",
    "tsdown": "0.22.2",
    "typescript": "5.9.3"
  },
  "engines": { "node": "^22.19 || >=24" },
  "pnpm": {
    "onlyBuiltDependencies": ["@rolldown/binding-win32-x64-msvc"]
  }
}
```

- `"type":"module"` 是第一硬约束；不写就是 spike 的 `Unexpected token 'export'`。
- `dependencies` 必须为空；React/ReactDOM 只作为 devDependency 供打包与类型，运行时由宿主提供，走 client externals。
- `dsh.client.inject` 保留基线已实测的两个包名；不要写 `dsh.client.immediately`。
- `pnpm.onlyBuiltDependencies` 的包名如与实际 warning 不符，只允许追加 warning 中真实的包名；不得使用 `--ignore-scripts` 全局关闭。
- 若 `pnpm` 打印 `ERR_PNPM_IGNORED_BUILDS` 且不影响 `pnpm build`，把完整 warning 记入 `$A/01-toolchain.txt`，按 warning 追加到 `onlyBuiltDependencies`，再重跑；仍失败按 §6 处理。
- `.npmrc` 只在必要时加 `verify-deps-before-run=false`；该设置必须写入证据并在 V0 报告中说明，不得静默。

### 2.4 tsdown 双入口配置（`$P/tsdown.config.ts`）

B 按以下键写配置（**不是插件实现代码**，只是构建配置）：

```ts
// 结构示意，不是可粘贴实现
import { defineConfig } from 'tsdown'
const HOST = [
  '@deepseek-ai/schemastery', 'cordis',
  '@deepseek-ai/dsh-atomic-write', '@deepseek-ai/dsh-attachment',
  '@deepseek-ai/dsh-home-paths', '@deepseek-ai/dsh-host-webserver',
  '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-llm-pi-ai',
  '@deepseek-ai/dsh-settings', '@earendil-works/pi-ai',
]
const CLIENT = [
  'react', 'react/jsx-runtime', 'react/jsx-dev-runtime',
  'react-dom', 'react-dom/client',
  'cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-locale/client',
  '@deepseek-ai/dsh-client-ui-settings-plugins/client',
  '@deepseek-ai/dsh-client-ui-primitives',
]
export default defineConfig([
  {
    entry: { index: 'src/index.ts', bin: 'src/bin.ts' },
    outDir: process.env.MARVIS_BUILD_OUT || 'lib',
    format: 'esm', platform: 'node', target: 'es2024',
    fixedExtension: false, clean: true, dts: true,
    unbundle: true, root: 'src',
    define: { __MARVIS_VERSION__: '"0.6.0"' },
    deps: { neverBundle: HOST },
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: process.env.MARVIS_BUILD_OUT || 'lib',
    format: 'cjs', platform: 'browser', target: 'es2022',
    clean: false, dts: false, entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({ id: "dsh-connect-marvis", factory: (require) => {',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
    deps: { neverBundle: CLIENT },
  },
])
```

硬约束：

1. `"type":"module"` 必须先于 `tsdown.config.ts` 的加载；否则报 ES module 加载错误。
2. Client 的 `react-dom` 与 `react-dom/client` **必须在 externals**；漏掉会在浏览器报 `ReferenceError: process is not defined`，整个 client import failed。
3. Node 入口的宿主 peer 必须 `neverBundle`；`bin` 在任何代码路径**静态 import 宿主包都会 LOAD-TIME 崩溃**（workbuddy issue #47）。V1 迁移 bin 时，可达 peer 只能 `await import()`；类型/纯本地模块可静态 import。
4. Node 用 `unbundle:true + root:'src'`，让 `src/*.ts` 镜像输出 `lib/*.js`，测试可继续 `import '../lib/errors.js'`。V0 必须验证镜像；若 0.22.2 实际不镜像，改为**显式全模块 entry 列表**（不是降级），并在 `$A/03-build.log` 记录实际配置。
5. Client 只能 `bundle`（单文件 `client.js`），`clean:false`；Node 的 `clean:true` 只能清 `$V0OUT`，不得清真实 `lib/`。
6. `verify-entry-artifacts.mjs` 必须用 `replace(/\s+/g,'')` 后断言 wrapper；不能单行 grep。

### 2.5 V0 脚手架与 3 个叶子模块的纵向切片

**脚手架（只用于 V0 验证构建，不声称功能）：**

| 文件 | 行数上限 | 职责 |
|---|---:|---|
| `src/index.ts` | 40 | 导出 `name`、`inject=['llm']`、空 `apply(ctx: unknown): void`；引入 pilot 的 config/errors/protocol 让 unbundle 可达 |
| `src/bin.ts` | 30 | 打印 `dsh-connect-marvis v0.6.0`；**零宿主 import** |
| `src/globals.d.ts` | 5 | `declare const __MARVIS_VERSION__: string`，供 `src/bin.ts` 使用 tsdown define |
| `src/client/index.tsx` | 50 | `import * as React from 'react'`、`import { createPortal } from 'react-dom'`；`apply(): void` 空实现；不注册 slot |
| `src/errors.ts` | 同基线 232 行量级 | `lib/errors.js` 的机械迁移，保留导出名 |
| `src/protocol.ts` | 同基线 99 行量级 | `lib/protocol.js` 的机械迁移 |
| `src/config.ts` | 同基线 230 行量级 | `lib/config.js` 的机械迁移 |

- `src/index.ts` 的 pilot 引入只为让 unbundle 产出 `config/errors/protocol`；V1 迁移真实 index 后删除这些临时 re-export。
- V0 的 client 只验证 CJS wrapper 与 externals，**不是 V3 的 UI**；不注册 `settings.section`，不产生任何用户可见 UI。
- 3 个 pilot 模块必须逐行对照基线迁移，不改行为；测试从 `lib/errors.test.mjs`、`lib/protocol.test.mjs`、`lib/config.test.mjs` 复制到 `tests/v0/`，只改 import 路径为 `../../.v0-out/<name>.js`。测试名与断言不得改；V0 记录三份测试的 `# tests/# pass/# fail` 作为迁移基线。
- 若某个 pilot 测试依赖 `lib/` 内部相对路径，允许只改 import 路径；行为断言不变。

### 2.6 验证脚本（`scripts/`）

**`scripts/verify-toolchain.mjs`**：读取并打印实际版本；断言 pnpm 版本与证据一致、`tsdown --version` 含 `0.22.2`、`tsc --version` 含 `5.9.3`、Node 主版本 ≥22。输出：

```text
TOOLCHAIN_OK node=v26.3.0 pnpm=<实际> tsdown=0.22.2 tsc=5.9.3
```

**`scripts/verify-entry-artifacts.mjs`**：

- `OUT = process.env.MARVIS_BUILD_OUT || path.resolve('lib')`。
- 断言 `index.js`、`bin.js`、`client.js` 存在且字节数 > 0。
- 断言 `client.js` 归一化（去所有空白）后同时含：
  - `window.__ModuleLoader__.load({id:"dsh-connect-marvis",factory:(require)=>{`
  - `varmodule={exports:{}};varexports=module.exports;`
  - `returnmodule.exports;}});`
  - `require("react")` 与 `require("react-dom")`
  - 不含 `process.env.NODE_ENV`
- 断言 Node 产物（`index.js`、`bin.js` 及 unbundle 出的所有非 client `.js`）中，没有 `from "@deepseek-ai/...` / `from "cordis` / `from "@earendil-works/...` 的**静态** import；允许 `import type`（已被擦除）与动态 `import()`。
- 断言 pilot 产物 `errors.js`、`protocol.js`、`config.js` 存在。
- 输出：

```text
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
```

**`scripts/verify-migration-map.mjs`**：

- 读取 `docs/MIGRATION-MAP.json`，断言 31 条、`from` 唯一、`to` 唯一、每个 `from` 在 `lib/` 存在、每个 `to` 为允许的 `src/**` 路径。
- 统计 `status: "ported" | "pending" | "deferred"`；V0 期望 `ported=3, pending=27, deferred=1`（client 为 deferred）。
- 输出：

```text
MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1
```

**`tsconfig.node.json` / `tsconfig.client.json`**：

- 两份都 `strict: true`、`noUncheckedIndexedAccess: true`、`noImplicitOverride: true`、`module: "ESNext"`、`moduleResolution: "Bundler"`、`skipLibCheck: true`。
- Node：`target:"ES2024"`、`types:["node"]`、`lib:["ES2024"]`；不含 DOM。
- Client：`target:"ES2022"`、`lib:["ES2022","DOM","DOM.Iterable"]`、`jsx:"react-jsx"`、`types:[]`。
- 禁止在 V0 用 `any`/`as any`/`@ts-ignore`/`@ts-expect-error`；pilot 迁移中如遇基线已有 `any`，改成 `unknown` + 收窄，不得新增。

### 2.7 V0 构建命令与逐字期望

```bash
cd "$P"
mkdir -p "$A" "$V0OUT" "$TOOLS" "$SHIM"
pnpm install
MARVIS_BUILD_OUT="$V0OUT" pnpm build 2>&1 | tee "$A/03-build.log"
MARVIS_BUILD_OUT="$V0OUT" pnpm verify:entries | tee "$A/04-verify-entries.log"
pnpm typecheck 2>&1 | tee "$A/05-typecheck.log"
pnpm test:v0 2>&1 | tee "$A/07-pilot-tests.log"
```

逐字期望（关键行；tsdown 的文件清单可有多行）：

```text
ENTRIES_OK 3/3
PILOT_MODULES 3/3
CLIENT_WRAPPER_OK
NO_STATIC_HOST_IMPORTS
```

`pnpm typecheck` 必须以退出码 0 结束，且 stdout/stderr 不含 `error TS`。`pnpm test:v0` 必须 `# fail 0`。

基线测试（不改 `lib/`，必须仍全绿）：

```bash
pnpm test 2>&1 | tee "$A/06-baseline-tests.log"
```

逐字期望（Node test 汇总口径）：

```text
# tests 222
# pass 221
# fail 0
# skipped 1
```

### 2.8 V0 的 `dsh plugin add` / shim 冒烟

只允许装进**新建一次性 profile** `marvis-v0`，不得用 desktop、headless、marvis-test、marvis-e2e：

```bash
test ! -e "$DSHHOME/profiles/marvis-v0" && echo PROFILE_FREE
"$DSH" "$BIN" plugin --profile marvis-v0 add "$P" 2>&1 | tee "$A/09-plugin-add.log"
"$DSH" "$BIN" --profile marvis-v0 --dump-config > "$A/09-dump-config.txt"
grep -q 'dsh-connect-marvis' "$A/09-dump-config.txt" && echo PLUGIN_REGISTERED
"$DSH" "$BIN" plugin --profile marvis-v0 remove dsh-connect-marvis 2>&1 | tee "$A/09-plugin-remove.log"
```

逐字期望：

```text
PROFILE_FREE
PLUGIN_REGISTERED
```

- `grep -q` 无匹配（`PLUGIN_REGISTERED` 不出现）说明 bundle 没进 profile；按 §6 阻塞，不得手改 cordis.yml 假装安装。实际出现次数（层 + row）记入 `V0-REPORT.md`，但 V0 只要求 ≥1 次。
- `add` 退出码必须 0；pnpm 的 `execa` 依赖 §2.2 的 shim，失败先查 `command -v pnpm`。
- `remove` 退出码必须 0；profile `marvis-v0` 可保留为一次性实验场，V0 报告注明其存在；不得删除/修改其它 profile。
- 该步骤不启动 DSH web，不触发 adapter；只证明 bundle 安装链与 shim。

### 2.9 V0 证据采集（`$A`）

```text
00-gate0.txt                 # Gate0 + C 的 4 行 APPROVED
01-toolchain.txt             # node/npm/pnpm/tsdown/tsc 版本，pnpm 来源路径
02-pnpm-install.log          # npm/pnpm 安装日志
03-build.log                 # tsdown 构建
04-verify-entries.log        # ENTRIES_OK...
05-typecheck.log             # tsc，0 error
06-baseline-tests.log        # 222/221/0/1
07-pilot-tests.log           # tests/v0 三份
08-migration-map.log         # 31/31
09-plugin-add.log            # shim + pnpm add 日志
09-dump-config.txt           # grep=1
09-plugin-remove.log
10-desktop-hash-before.txt
11-desktop-hash-after.txt
12-lib-diff.txt              # git diff --stat -- lib 为空
V0-REPORT.md
```

- 每个证据文件首行写生成命令与时间；禁止手改数字；C 复跑后覆盖为新证据并标注时间。
- `V0-REPORT.md` 必须逐项列 E0–E8 的“命令 / 退出码 / 关键输出 / 证据文件”，并明确 V0 **未**验证 429 真实路径、未验证浏览器 UI、未全量迁移。

## §3 全量 TS 迁移文件级分解（31 个运行时 JS）

### 3.1 目标树

```text
src/
  index.ts  bin.ts  globals.d.ts
  errors.ts  config.ts  flatten.ts  protocol.ts  i18n.ts  capabilities.ts
  state-store.ts  cdp.ts  identity.ts  gateway.ts  stream-map.ts  activity.ts
  tokens.ts  wallet.ts  usage.ts  accounts.ts
  limiter.ts  budget.ts  daily.ts  snapshots.ts  models.ts
  adapter.ts
  pool/
    policy.ts          # 由 lib/pool.js 迁移
    store.ts           # V2 新增
    ranking.ts         # V2 新增
    lifecycle.ts       # V2 新增
    rotate.ts          # V2 新增
  web-routes/
    router.ts  actions.ts  console.ts  views.ts  guards.ts
  client/
    index.tsx  shell.tsx  capsule.tsx  locale.ts  format.ts  types.ts
    panels/{overview,accounts,models,capabilities,diagnostics}.tsx
tests/                   # 由 lib/*.test.mjs 迁移，对应同名
scripts/
  verify-entry-artifacts.mjs  verify-migration-map.mjs  verify-toolchain.mjs
  semantic-hash.mjs
docs/
  PLAN-V0.md  GATE0-V2.md  GATE0-V2-REVIEW.md  V0-EVIDENCE/  V0-REPORT.md
  MIGRATION-MAP.json
tsdown.config.ts  tsconfig.node.json  tsconfig.client.json
```

- `lib/` 的 31 个 JS 在 V0 保持原样；V1 开始按批次用构建产物替换，测试导入路径同步从 `lib/x.js` 指向 `lib/x.js`（产物同名，测试不需要改路径；只有源码在 `src/`）。
- `client.js` 是 31 个之一，但只在 V3 迁移；V0 只放脚手架 `src/client/index.tsx`，不拆真实 1996 行。
- `src/pool/policy.ts` 是 `lib/pool.js` 的机械迁移；`store/ranking/lifecycle/rotate` 是 V2 新增，不在 31 个迁移文件内。
- `src/web-routes/guards.ts` 由 `lib/web-routes-util.js` 迁移；`views.ts` 由 `lib/web-routes-views.js` 迁移；V2 再把 `console.ts`/`views.ts` 合并为 `read.ts`，本表不预判合并。

### 3.2 31 个文件的映射、分组、依赖与并行边界

| # | 基线文件 | 行数 | 目标 | 迁移组 | 依赖（本地） | 层 | 测试 |
|---:|---|---:|---|---|---|---|---|
| 1 | `lib/errors.js` | 232 | `src/errors.ts` | TS1 | 无 | L0 | `tests/errors.test.mjs` |
| 2 | `lib/config.js` | 230 | `src/config.ts` | TS1 | 无 | L0 | `tests/config.test.mjs` |
| 3 | `lib/flatten.js` | 107 | `src/flatten.ts` | TS1 | 无 | L0 | `tests/flatten.test.mjs` |
| 4 | `lib/protocol.js` | 99 | `src/protocol.ts` | TS1 | 无 | L0 | `tests/protocol.test.mjs` |
| 5 | `lib/i18n.js` | 130 | `src/i18n.ts` | TS1 | 无 | L0 | `tests/i18n.test.mjs` |
| 6 | `lib/capabilities.js` | 416 | `src/capabilities.ts` | TS1 | 无 | L0 | `tests/capabilities.test.mjs` |
| 7 | `lib/state-store.js` | 254 | `src/state-store.ts` | TS2 | errors | L1 | `tests/state-store.test.mjs` |
| 8 | `lib/cdp.js` | 132 | `src/cdp.ts` | TS2 | errors | L1 | `tests/identity.test.mjs`（基线无独立 cdp 测试，经 identity 覆盖） |
| 9 | `lib/web-routes-util.js` | 149 | `src/web-routes/guards.ts` | TS2 | errors | L1 | `tests/web-routes.test.mjs`（基线无独立测试） |
| 10 | `lib/identity.js` | 147 | `src/identity.ts` | TS2 | cdp,errors | L2 | `tests/identity.test.mjs` |
| 11 | `lib/gateway.js` | 181 | `src/gateway.ts` | TS2 | errors,protocol | L2 | `tests/gateway.test.mjs` |
| 12 | `lib/stream-map.js` | 168 | `src/stream-map.ts` | TS2 | errors,protocol | L2 | `tests/stream-map.test.mjs` |
| 13 | `lib/pool.js` | 165 | `src/pool/policy.ts` | TS2 | errors,state-store | L2 | `tests/pool.test.mjs` |
| 14 | `lib/activity.js` | 148 | `src/activity.ts` | TS2 | state-store | L2 | `tests/activity.test.mjs` |
| 15 | `lib/tokens.js` | 229 | `src/tokens.ts` | TS3 | cdp,errors,identity | L3 | `tests/tokens.test.mjs` |
| 16 | `lib/wallet.js` | 157 | `src/wallet.ts` | TS3 | errors,gateway | L3 | `tests/wallet.test.mjs` |
| 17 | `lib/usage.js` | 358 | `src/usage.ts` | TS3 | errors,gateway,state-store,wallet | L3 | `tests/usage.test.mjs` |
| 18 | `lib/accounts.js` | 330 | `src/accounts.ts` | TS3 | errors,state-store,tokens | L3 | `tests/accounts.test.mjs` |
| 19 | `lib/limiter.js` | 382 | `src/limiter.ts` | TS4 | errors,state-store,usage | L4 | `tests/limiter.test.mjs` |
| 20 | `lib/budget.js` | 69 | `src/budget.ts` | TS4 | errors,state-store,usage | L4 | `tests/limiter.test.mjs`（基线无独立 budget 测试） |
| 21 | `lib/daily.js` | 80 | `src/daily.ts` | TS4 | state-store,usage | L4 | `tests/usage.test.mjs`（基线无独立 daily 测试） |
| 22 | `lib/snapshots.js` | 121 | `src/snapshots.ts` | TS4 | state-store,usage | L4 | `tests/web-routes.test.mjs`（基线无独立 snapshots 测试） |
| 23 | `lib/models.js` | 85 | `src/models.ts` | TS4 | accounts,wallet | L4 | `tests/accounts.test.mjs`（经 adapter 间接覆盖；无独立 models 测试） |
| 24 | `lib/adapter.js` | 532 | `src/adapter.ts` | TS5 | 全部核心模块 | L5 | `tests/adapter.test.mjs` |
| 25 | `lib/bin.js` | 607 | `src/bin.ts` | TS6 | 14 个模块 | L5 | `tests/bin.test.mjs`、`tests/scripts-args.test.mjs` |
| 26 | `lib/web-routes-actions.js` | 360 | `src/web-routes/actions.ts` | TS6 | 多模块 | L5 | `tests/web-routes.test.mjs`（基线无独立 actions 测试） |
| 27 | `lib/web-routes-console.js` | 401 | `src/web-routes/console.ts` | TS6 | bin 等 | L5 | `tests/capabilities.test.mjs` + `tests/web-routes.test.mjs` |
| 28 | `lib/web-routes-views.js` | 155 | `src/web-routes/views.ts` | TS6 | 5 模块 | L5 | `tests/web-routes.test.mjs`（基线无独立 views 测试） |
| 29 | `lib/web-routes.js` | 583 | `src/web-routes/router.ts` | TS6 | 15 模块 | L6 | `tests/web-routes.test.mjs` |
| 30 | `lib/index.js` | 119 | `src/index.ts` | TS6 | config,adapter,models,i18n,tokens,router | L6 | `tests/index.test.mjs` |
| 31 | `lib/client.js` | 1996 | `src/client/**` | V3 | 浏览器 | — | `tests/client*.test.mjs` + 浏览器 13+ |

合计：31 个文件，9122 行；30 个 Node 模块 + 1 个浏览器模块。TS1 6 个、TS2 8 个、TS3 4 个、TS4 5 个、TS5 1 个、TS6 6 个。

- 基线 23 个测试文件**不是**每源文件一个；没有独立测试的模块由上行测试间接覆盖（表中已注明）。V1 可以为 `cdp/budget/daily/snapshots/models/web-routes-util/actions/console/views` 新增独立测试，但新增数**不得**用来补 222 的缺口；222 是既有测试总量，只能保持，不能替换。

### 3.3 迁移批次与串行/并行边界

| 批次 | 内容 | 前序 | 并行性 |
|---|---|---|---|
| B0 | `package.json`、`tsconfig.*`、`tsdown.config.ts`、3 个 verify 脚本、V0 脚手架 | Gate 0 | 串行，B 独占 |
| B1 | TS1 的 6 个 L0 文件 + 测试 | B0 | 6 个文件互相独立，可由 1 个 TS1 agent 顺序写；不得并行改同一文件 |
| B2 | TS2 的 8 个 L1/L2 文件 + 测试 | B1（errors/state-store） | TS2 内 `state-store` 先于 `cdp/identity/pool/activity`；其余可并行 |
| B3 | TS3 的 4 个 L3 文件 + 测试 | B2（tokens/state-store） | `tokens` 先于 `accounts`；`wallet` 先于 `usage`；可 2 个 agent 分层 |
| B4 | TS4 的 5 个 L4 文件 + 测试 | B3（usage/state-store） | 5 个文件可并行（都依赖 usage） |
| B5 | TS5 adapter | B1–B4 | 串行，最后汇聚 |
| B6 | TS6 bin/console/views/actions/router/index | B5 | 串行为主；`actions/views` 可先，`router/index` 最后 |
| B7 | V3 client 拆分 | B0 + 路由契约冻结 + V2 池契约 | 5 个面板并行，shell/locale 串行先行 |

- 任何 agent 不得跨批次改共享文件；`package.json`、`tsconfig.*`、`tsdown.config.ts`、`scripts/` 由 B0 独占。
- `src/index.ts` 在 B1 之前是 V0 脚手架；B6 才替换为真实注册逻辑，避免 adapter 未迁移时半成品。
- `src/bin.ts` 在 B6 之前是 V0 脚手架；bin 的 607 行迁移必须与 `web-routes-console` 同批，因为 console 依赖 bin 的 action 表。

### 3.4 每个文件的迁移规则（31 个通用）

1. 一个文件一个 PR/提交；只做类型化与 import 路径调整，**不改行为、不改日志文案、不改错误码、不改 JSON 字段**。
2. 导出名保持；默认导出若基线有，保留；不新增公开 API。
3. 导入本地模块时写 `./x.js`（ESM 输出扩展名）还是 `./x` 由 tsconfig `moduleResolution:"Bundler"` 与 tsdown 决定；V0 先按 `./x.js`，构建验证；若 tsdown 解析失败，统一改为无扩展名，**全库一次改**，不得混用。
4. 宿主 peer 的 `import` 只允许出现在**类型位置**或 `await import()`；bin 的静态宿主 import 直接判失败。
5. 不使用 `any`/`as any`/`@ts-ignore`/`@ts-expect-error`；基线已有的 `any` 改 `unknown` 并收窄，确实无法收窄时在 PR 说明并请 C 裁决，不得静默。
6. 测试文件同步迁移到 `tests/`，断言、测试名、`skip` 数量保持不变；只改 import 前缀。
7. `lib/` 原文件在对应批次通过 C 复跑前不删除；删除动作由 B 在批次末尾统一执行，且 `git diff` 必须能对应上表。
8. 每批结束必须跑：`pnpm typecheck`、该批测试、全量 `pnpm test`；任一红，停批修复，不进入下一批。

### 3.5 测试迁移（23 个 test 文件，222 个测试）

- 23 个 `lib/*.test.mjs` 按同名迁到 `tests/`；`scripts-args.test.mjs` 也按同名保留，映射到 `src/bin.ts` 的参数解析。
- 23 个文件与 222 个测试是**基线总量**；迁移后必须仍是 23 个文件、222 个测试、221 pass、1 skip、0 fail。任何新增测试另计，不得用新增测试掩盖被删测试。
- 测试 import 从 `../lib/x.js` 改为 `../lib/x.js`（产物同名）或 `../src/x.ts`？**V1 统一 import 构建产物 `../lib/x.js`**，保证测试的是发布形态；只有类型测试可直接 import `src`。V0 pilot 测试 import `../../.v0-out/x.js`，证明 unbundle 产物可加载。
- 额外守卫测试（V1 起）：
  - `tests/host-peers.test.mjs`：扫描 `lib/index.js`、`lib/bin.js` 的静态宿主 import 为空。
  - `tests/client-runtime-imports.test.mjs`：扫描 `lib/client.js` 只 `require` 允许的 externals。
  - `tests/build-artifacts.test.mjs`：三件套存在 + wrapper 归一化断言。
- 这 3 个守卫测试不计入 222，单独列在 `V0-REPORT`/`TEST-REPORT-V2`，避免“用新增测试充数”。

### 3.6 V3 client 物理拆分（V0 只定契约）

- `lib/client.js` 1996 行拆为：`index.tsx`（注册/加载，≤200）、`shell.tsx`（设置面板与胶囊共用外壳，≤220）、`capsule.tsx`（≤180）、`locale.ts`（≤180）、`format.ts`（≤120）、`types.ts`（≤120）、5 个 panel 各 ≤220。
- 五个面板：Overview（额度/预算/模型强度）、Accounts（账号池）、Models（目录/容量）、Capabilities（能力真验证）、Diagnostics（限流/冷却/路由/健康状况）。
- 不变式：非 marvis 的 `model.label` 必须渲染宿主等效 `model.name`（禁止 null）；胶囊只在 marvis selected 时显示；面板固定在 `document.body` portal；关闭设置=注销；volatile 数据现读；`ctx.slots.register` 的 `name` 必须是真实槽位键，`id` 才是贡献身份。
- V0 不为 client 拆分写实现；B 在 V0 只需让脚手架 client 通过 wrapper 断言。

## §4 Gate 0 四项书面共识（B 起草，C 批准/驳回）

### 4.0 判定格式

- `docs/GATE0-V2.md` 每节以“B 的断言 / 证据 / C 批准条件”三段写；每节末尾一行 `APPROVED` 候选，由 C 在 review 文件写最终结论。
- C 只写 `APPROVED G0-n` 或 `REJECTED G0-n: 理由`；不得写“基本同意”。
- 4/4 APPROVED 前，B 不进入 §2。

### 4.1 G0-1 执行标准（断言）

B 断言：

1. V0 只执行本文件 §2、§5 的命令；E1–E3 是硬出口，E4–E8 是 PASS 条件。
2. V0 的 31 个文件迁移映射以 §3.2 表为准；V0 只迁移 errors/protocol/config 三个 pilot，另外 28 个状态为 pending/deferred，不得声称全量完成。
3. 每个判定命令必须有“命令 / 退出码 / 阈值 / 证据路径”四项；证据落在 `$A`，首行写命令与时间；禁止手改数字、禁止用截图代替日志。
4. V0 不安装 desktop、不修改 `lib/`、不改 `plugins/`；`marvis-v0` 之外不改任何 profile。
5. 任一命令失败，B 停在该命令，输出 `BLOCKED-V0-*`，不得跳过后面的证据。

C 批准条件：逐条可复跑；缺一项即 `REJECTED G0-1`。

### 4.2 G0-2 真实性（断言）

B 断言：

1. pnpm/tsdown/tsc 的版本与路径来自实际命令；pnpm 来源（DSH runtime / 本地 / 全局）写进 `$A/01-toolchain.txt`，不得写“已安装”而无路径。
2. `pnpm build` 的三件套来自 tsdown 实际产物；`ENTRIES_OK 3/3`、`CLIENT_WRAPPER_OK`、`NO_STATIC_HOST_IMPORTS` 由脚本打印，不是手写。
3. 基线 222/221/1/0 是**改动前**实测；迁移 pilot 后 `lib/` 未动，必须仍相同；若不同，先查是否动了 `lib/`。
4. **429/402 的真实 gateway 行为仍未观测**；401 只观测到“无 token/坏 token”的 AUTH 失败，未观测到真实账号失效后的换号链路；502 未观测。V0 只用 mock/状态机描述，不写“已真实验证”。V1 才做真实 429/402 取证。
5. client 的浏览器渲染、截图、DOM 断言属于 V3；V0 只验证 bundle 可构建、wrapper 正确、externals 正确；不得把“bundle 能下载”写成“UI 已通过”。
6. 若引用了 spike 的结果（0.22.2 三件套、type=module 报错、whitespace 坑），必须同时引用 `$A` 中 V0 自己产生的构建日志；spike 只作可行性依据，不作 V0 通过证据。

C 批准条件：抽查任意一条证据的命令与输出能对上；发现编造即 `REJECTED G0-2`。

### 4.3 G0-3 可行性（断言）

B 断言：

1. `toolchain-spike.md` 已证明 tsdown 0.22.2 双入口、type=module、react-dom external、whitespace 归一化在本机可行；V0 只需复现并固化脚本。
2. V0 范围是 3 个叶子模块 + 脚手架 + 3 个 verify 脚本 + 迁移映射，约 3 个工作日；全量 V1–V6 按 FINAL 的 36 个工作日，不在 V0 承诺。
3. 31 个文件的依赖无环（`usage→wallet→gateway`、`web-routes-console→bin` 均为单向）；可分层迁移。
4. 本机 npm registry 可通、npm prefix 可写、Node 26.3 满足 engines；若权限/代理阻断，按 §6 报告，不改架构。

C 批准条件：上述每条有命令或文件依据；仅“相信 B”不构成批准。

### 4.4 G0-4 预期成功率（断言，按因子相乘）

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
| P_client | 0.93 | 1996 行拆分量大；5 面板 + 胶囊 + 5 槽已实测可用 | 物理拆分后 slot/portal 回归；DOM off/paint 不等 |
| P_regression | 0.96 | 222 测试基线全绿；迁移只改类型/路径 | 迁移导致测试数下降；`lib/` 被误改 |
| P_gate | 0.94 | C 严格按 7 维；证据链可复跑 | Gate 0 被驳回两次以上；关键证据缺失 |

- **阈值：`P_total < 0.70` 时先改方案，不得开工**；`0.70 ≤ P_total < 0.85` 允许开工但 C 必须把“低于 85”写入风险；`P_total ≥ 0.85` 才可宣称高置信。
- 本算式是 **全量 v2** 的成功率；V0 单独的成功率（build bootstrap + 3 个 pilot + 映射 + 隔离）为 **0.94**，不得把 0.94 当成全量成功率。
- 每个因子的理由必须能指向命令/文档；C 若认为某因子无依据，写 `REJECTED G0-4` 并给重算要求。

## §5 V0 出口判据（命令 + 阈值 + 证据路径）

### 5.1 判据表

| ID | 命令（在 `$P` 下） | 阈值/逐字期望 | 证据 |
|---|---|---|---|
| E0 | `test -f docs/GATE0-V2.md && echo GATE0_FILE_OK`；`grep -cE '^APPROVED G0-[1-4]$' docs/GATE0-V2-REVIEW.md`；`grep -cE '^REJECTED G0-[1-4]' docs/GATE0-V2-REVIEW.md \|\| true` | `GATE0_FILE_OK`；`4`；单行 `0` | `$A/00-gate0.txt` |
| E1 | `pnpm --version`；`pnpm exec tsdown --version`；`pnpm exec tsc --version` | 实际 pnpm 版本与证据一致；含 `0.22.2`；含 `5.9.3` | `$A/01-toolchain.txt` |
| E2 | `MARVIS_BUILD_OUT="$V0OUT" pnpm build` | 退出 0；`ENTRIES_OK 3/3`；`PILOT_MODULES 3/3`；`CLIENT_WRAPPER_OK`；`NO_STATIC_HOST_IMPORTS` | `$A/03-build.log`、`$A/04-verify-entries.log` |
| E3 | `pnpm typecheck` | 退出 0；无 `error TS` | `$A/05-typecheck.log` |
| E4 | `node --test lib/*.test.mjs` | `# tests 222`、`# pass 221`、`# fail 0`、`# skipped 1` | `$A/06-baseline-tests.log` |
| E5 | `node --test tests/v0/*.test.mjs` | `# fail 0`；三份 pilot 测试全部存在 | `$A/07-pilot-tests.log` |
| E6 | `node scripts/verify-migration-map.mjs` | `MIGRATION_MAP 31/31 ported=3 pending=27 deferred=1` | `$A/08-migration-map.log` |
| E7 | `test ! -e "$DSHHOME/profiles/marvis-v0" && echo PROFILE_FREE`；`"$DSH" "$BIN" plugin --profile marvis-v0 add "$P"`；`grep -q dsh-connect-marvis "$A/09-dump-config.txt" && echo PLUGIN_REGISTERED`；`"$DSH" "$BIN" plugin --profile marvis-v0 remove dsh-connect-marvis` | `PROFILE_FREE`；add 退出 0；`PLUGIN_REGISTERED`；remove 退出 0 | `$A/09-*` |
| E8 | `git diff --stat -- lib/`；`node scripts/semantic-hash.mjs "$DSHHOME/profiles/desktop"` 前后对比 | `lib/` diff 为空；desktop 语义 hash 相同 | `$A/10-*`、`$A/11-*`、`$A/12-lib-diff.txt` |

### 5.2 硬出口与 PASS 条件

- **硬出口**：E1、E2、E3 任一失败，V0 不得进入 V1；不存在“先跳过构建”的路径。
- **V0 PASS**：E0–E8 全部满足；其中 E4 的 222/221/1/0 必须是 `lib/` 未动情况下的结果。
- **V0 REWORK**：任一项不满足，C 写打回单（ID、命令、实际输出、期望、最小修复面）；B 只修该项。
- **BLOCKED**：环境级失败（registry 不可达、权限拒绝、desktop 被误改且无法复原），B 输出 `docs/BLOCKED-V0.md`，交用户裁定；不得以“功能降级”换通过。

### 5.3 证据完整性

```bash
find "$A" -maxdepth 1 -type f | wc -l
```

- V0 PASS 时至少包含 §2.9 的 13 类文件；`V0-REPORT.md` 逐行对应 E0–E8。
- 证据里若出现 token/access token/openid 明文，V0 直接 REWORK；C 用 `grep -RInE 'mv_[A-Za-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-' "$A"` 抽查，命中即打回。

## §6 风险与回退（只允许“报告交用户裁定”，禁止功能降级）

| # | 风险 | 检测 | 处置（唯一允许动作） |
|---:|---|---|---|
| 1 | pnpm 装不上/权限拒绝/registry 断 | `pnpm --version` 失败；`npm install` 非 0 | 停，写 `BLOCKED-V0-TOOLCHAIN`，列命令/退出码/stderr，交用户裁定；不得跳过构建 |
| 2 | `type=module` 遗漏导致 tsdown 加载失败 | `Unexpected token 'export'` | 修 `package.json` 为 `"type":"module"` 后重跑；不得改回 CJS |
| 3 | tsdown 0.22.2 的 `unbundle` 不镜像 | `lib/errors.js` 等 pilot 产物缺失、测试 import 失败 | 改显式全模块 entry 列表并重跑；仍失败写 `BLOCKED-V0-BUILD`；不得单文件 bundle 吞模块 |
| 4 | Client externals 漏 `react-dom` | 浏览器 `process is not defined` / `require is not defined` | 补 externals 重跑；不得把 React 打进来 |
| 5 | wrapper 断言单行 grep 误判 | `ENTRIES_OK` 缺失但产物看似存在 | 用 `replace(/\s+/g,'')` 归一化；不得放宽断言 |
| 6 | TS strict 大量报错 | `pnpm typecheck` 非 0 | 逐文件修类型；不得 `any`/`@ts-ignore`/改 tsconfig 放宽（除非 C 书面批准） |
| 7 | 31 vs 32 文件口径冲突 | `verify-migration-map` 与 depgraph 标题不一致 | 以 31 执行；把“32 的差 1”写入 `GATE0`；C 若坚持 32，必须指出第 32 个文件；不得悄悄补/删 |
| 8 | 基线测试迁移后数量下降 | `# tests` < 222 或新增 skip | 回滚该批，恢复测试；不得删测试/加 skip |
| 9 | desktop / 其它 profile 被改 | 语义 hash 不等；profile 目录出现新文件 | 立即停，记录 hash，交用户裁定；不得继续安装“验证一下” |
| 10 | 429 真实行为未观测 | 只有 mock 证据 | V0 只写“未真实取证”；V1 按 Gate0 计划取证；不得把 mock 写成真实 |
| 11 | client 拆分超 500 行/文件 | `wc -l` 超限 | 继续拆文件；不得合并面板或关功能 |
| 12 | V0 工期超 3 天 | 每日 `V0-REPORT` 记录 | 写 `BLOCKED-V0-TIME`，列已完成/剩余，交用户裁定；不得砍 E1–E8 |
| 13 | C 判定 <85 或单维 <80 | `VERDICT-V0.md` | 按打回单修；≤3 轮；仍不过写《阻塞报告》，不得自降标准 |

**阻塞报告格式（`docs/BLOCKED-V0.md`）：**

```text
BLOCKED-V0-<TOOLCHAIN|BUILD|ENV|TIME|SCOPE>
命令：
退出码：
stderr（前 20 行）：
已尝试：
未违反的约束：未改 desktop / 未降级 / 未伪造证据
需要用户裁定：
```

## §7 多智能体并行编排（15 个席位 + 串行门）

### 7.1 原则

- **15 个并行席位** = 6 个 TS 迁移席位 + 4 个 pool 席位 + 5 个 client 面板席位；S0 构建/S1 汇合由 B 串行承担，不占席位。
- 峰值并发 8；不超过 8 个 agent 同时写代码，避免合并冲突。
- 每个席位独占文件；共享文件（`package.json`、`tsconfig.*`、`tsdown.config.ts`、`scripts/`、`src/index.ts`、`src/bin.ts`、`src/web-routes/router.ts`）只能由指定席位或 B 改。
- 每一席位的输出：patch + 该文件测试 + `pnpm typecheck` 该范围 + 变更说明；不得把多文件塞进同一提交。
- agent 之间不直接改对方文件；接口变更走 `docs/CONTRACTS-V2.md`，由 B 裁决。

### 7.2 15 个席位

| # | 席位 | 负责文件 | 依赖 | 批次 |
|---:|---|---|---|---|
| 1 | TS1 核心叶子 | errors, config, flatten, protocol, i18n, capabilities（6） | B0 | V1-B1 |
| 2 | TS2 传输/状态 | state-store, cdp, web-routes-util, identity, gateway, stream-map, pool/policy, activity（8） | TS1 | V1-B2 |
| 3 | TS3 凭据/用量 | tokens, wallet, usage, accounts（4） | TS2 | V1-B3 |
| 4 | TS4 运行态 | limiter, budget, daily, snapshots, models（5） | TS3（usage） | V1-B4 |
| 5 | TS5 适配器 | adapter.ts（1） | TS1–TS4 | V1-B5 |
| 6 | TS6 Web/入口 | bin, web-routes/actions, console, views, router, index（6） | TS5 | V1-B6 |
| 7 | Pool-1 store | `src/pool/store.ts`（V2 新增） | TS3 accounts | V2 |
| 8 | Pool-2 ranking | `src/pool/ranking.ts`（V2 新增） | Pool-1 | V2 |
| 9 | Pool-3 lifecycle | `src/pool/lifecycle.ts`（V2 新增） | Pool-1/2 | V2 |
| 10 | Pool-4 rotate | `src/pool/rotate.ts`（V2 新增） | Pool-1/2/3 | V2 |
| 11 | Client-shell | `src/client/index.tsx`, `shell.tsx`, `locale.ts`, `format.ts`, `types.ts` | B0 + 路由契约 | V3（串行先行） |
| 12 | Client-Overview | `panels/overview.tsx` | Client-shell | V3 |
| 13 | Client-Accounts | `panels/accounts.tsx` | Client-shell + Pool-1 | V3 |
| 14 | Client-Models | `panels/models.tsx` | Client-shell | V3 |
| 15 | Client-Capabilities | `panels/capabilities.tsx` | Client-shell | V3 |
| — | Client-Diagnostics | `panels/diagnostics.tsx` | 由 Client-shell 席位兼做（第 11 席） | V3 |

- 5 个 client 面板 = Overview/Accounts/Models/Capabilities/Diagnostics；其中 Diagnostics 由 shell 席位兼做，保持 15 席。
- 4 个 pool 席位只负责 V2 新增文件，不迁移 `lib/pool.js`；`policy.ts` 在 TS2。
- 15 席不是 15 个同时开工：按批次串行推进，峰值 8。

### 7.3 波次与串行门

```text
W0（串行，B）：Gate0 → B0 构建/脚手架/3 verify
W1：TS1（1）+ Client-shell 设计（不写面板，只冻结 props/路由契约）
W2：TS2（1）+ Pool-1（1，可与 TS2 并行，因 pool 只依赖 state-store/errors）
W3：TS3（1）+ Pool-2/3（2）
W4：TS4（1）+ Pool-4（1）
W5：TS5（1）
W6：TS6（1）+ Client-shell 实现（1）
W7：Client-Overview/Accounts/Models/Capabilities（4）
W8：汇合、全量测试、浏览器、证据（B + C）
```

- 硬串行：B0 → TS1 → TS5 → TS6 → 汇合；`adapter` 不能早于其依赖；`index/bin` 不能早于 adapter；`router` 不能与 `index` 并行改注册表。
- 可并行：TS1 的 6 个叶子（同一 agent 内顺序写，不拆 6 个 agent）；TS2 内部在 state-store 之后；TS4 的 5 个文件；4 个 pool；5 个 client 面板。
- Client 面板必须等 `docs/CONTRACTS-V2.md` 的 `/plugins/...` 路由 schema 与池字段冻结；否则返工。

### 7.4 合并、审核、证据

- 每个席位在自己的 worktree 工作；B 负责按批次合并，不合并不通过 `pnpm typecheck` 的分支。
- 每个席位提交前跑：`pnpm typecheck`、该文件测试、`git diff --stat`；B 合并后跑全量 `pnpm test`。
- C 在每批后抽 1–2 个文件复跑测试；V0 结束时全量复跑 §5；V3 结束时跑浏览器 13+ 断言与 off/paint。
- 证据：每个席位在 `$A/agents/<seat>.md` 写“文件/命令/退出码/测试数/未做项”；B 汇总进 `V0-REPORT.md`；C 抽查。
- 禁止：agent 互改文件；把未跑的命令写成 PASS；用 `git checkout` 覆盖别人未提交改动；在 `main` 直接开发。

### 7.5 V0 与后续里程碑的边界

- V0 只交付：工具链、脚手架、3 个 pilot、迁移映射、E0–E8 证据。**不交付** 429 真实取证、pool 状态机、client 拆分、能力目录真验证、上线。
- V1 起按 FINAL 的里程碑推进；V0 的 31 文件映射和 15 席位表是全量计划的骨架，不是 V0 完成度。
- 任何“V0 先全量迁移、以后再说”的写法都是把 V0 与 V1 混为一谈，C 应驳回。

---

计划结束。B 从 §1.2 的 S1 开始；未得到 C 的 4 个 APPROVED 前不得安装、构建或改 `src/`。

PLAN_V0_OK 50581
