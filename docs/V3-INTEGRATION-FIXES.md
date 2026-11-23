# V3 集成期两个真实缺陷的修复裁决

本文件记录 V3 client 集成（三席交付后 lead 落地 index.tsx、构建产物、跑全量门禁）期间发现并修复的两个真实缺陷。两者都不是测试问题，也没有改测试迁就实现。

## 修复 1：react-dom 静态 import 破坏可选依赖语义

### 现象

`build:wave v3` 全绿（wrapper 三针、require("react")、__test 均在，NODE_ENV=0），但全量测试 `222 tests / 193 pass / 28 fail / 1 skip`。28 个失败全部来自 `tests/client.test.mjs`，首个 C01 报 `unexpected require(react-dom)`，factory 一调用即抛，连锁全红。

### 根因（已实证）

- `src/client/capsule.tsx:2` 原为 `import * as ReactDOM from 'react-dom'`（v3b 席按"内部模块可直接 import react/react-dom"的 React external 裁决实现）。
- tsdown 把静态 external import 编译成 factory 入口的**无条件** `require("react-dom")`。
- 而 `lib/client.js:20-25` 的真实语义是**可选依赖**：`var ReactDOM = null; try { ReactDOM = require('react-dom') } catch { ReactDOM = null }`；PillPanel（lib:1797-1798）在 `ReactDOM.createPortal` 不可用时的兜底是返回内联 panel。
- `tests/client.test.mjs:61-63` 的 mock require **只放行 `react`**，其它 id 一律抛 `unexpected require(${id})`——精确复现"宿主没装 react-dom"这一真实部署场景。
- 这是 V3 产物的**行为退化**，不是测试过严。构建期 wrapper 静态检查（require("react") 存在）检测不到"多了一个不该有的 require"。

### 修复（只改 `src/client/capsule.tsx`，产品行为恢复 lib 语义）

1. 删除静态 `import * as ReactDOM from 'react-dom'`。
2. 在模块顶部复现 lib 的可选 require（裸 `require` 即 CJS factory 参数）：
   ```ts
   declare const require: (id: string) => unknown
   interface ReactDOMPortal {
     createPortal?: (children: React.ReactNode, container: Element, key?: string | null) => React.ReactPortal
   }
   var ReactDOM: ReactDOMPortal | null = null
   try {
     var reactDomCandidate = require('react-dom') as ReactDOMPortal | null | undefined
     ReactDOM = reactDomCandidate || null
   } catch {
     ReactDOM = null
   }
   ```
3. PillPanel 的 portal 分支改为窄化判空（`if (ReactDOM && ReactDOM.createPortal) return ReactDOM.createPortal(panel, document.body); return panel`），与 lib:1797-1798 等价。
4. **没有**改 tests、没有改契约 §6.4（该裁决允许 react；本修复针对的是 react-dom 的可选性，与 react 静态 import 无关）。tsconfig.client types:[] 下用 `declare const require` 局部声明，未引入 @types/node、未用 any/as any/ts-ignore。

### 修复后实证

- `tsc -p tsconfig.client.json --noEmit` → 0。
- `build:wave v3` → 全绿；产物 `client.js` 中 `require("react-dom")` 从入口处消失，只剩 try/catch 内一处 `:1666 ReactDOM = require("react-dom") || null`。
- client.js 76624 B，sha256 `66dcb716…d81`（修复前 76617 B / `61794e42…`）。
- 全量 `222/221/0/1` 恢复；client 单测 28/28（C01–C20 + C25–C32，编号不连续是 V0 基线原样；全量 222 与历波一致，无遗漏）。
- 重建 shadow 后 `.v2-test/client.js` 与 `.v2-out/v3/client.js` sha256 一致。

## 修复 2：check-test-targets 在 client ported 后 portedCount 少算 1

### 现象

V3 全量测试已全绿，但 `node scripts/check-test-targets.mjs --wave v3` 报 `MIGRATED_MISMATCH expected=30 got=31`。

### 根因

`docs/MIGRATION-MAP.json` 的 client 条目是**目录级通配符** `src/client/*.tsx`。`scripts/check-test-targets.mjs:34` 的 `portedCount` 显式 `!e.to.includes('*')` 排除了它（历波 client 一直 deferred/legacy，此前正确）。V3 首次把 client 翻成 ported，manifest 里 client 也计为 1 个 ported 模块，于是 migrated=31 vs portedCount=30。

### 修复（只改 `scripts/check-test-targets.mjs`，测试闸语义补全）

`portedCount` 计算在排除通配符条目后，若该通配符条目的 `status === 'ported'` 则 `+1`。`checkManifest` 的其余不变式（每模块 target 必须本波目录、status 与 MAP 一致、MANIFEST_INCOMPLETE）原样保留。

### 修复后实证

- `check-test-targets --wave v3` → `TARGETS wave=v3 migrated=31 legacy=0 total=31` exit 0。
- 负向对照 `check-test-targets --self-test`（把某 ported target 改回 lib/）→ `NEGATIVE_CONTROL_FAIL_OK expected=1 got=1` exit 0，闸仍有牙。

## 不变式复核（两个修复均未触碰）

- `lib/*.js` 31 行 sha256 与 `lib-before-b0.sha256` 全 OK（冻结源码一字未改）。
- 单副本类身份 `SAME_CTOR true / ERR_INSTANCEOF true / ERR_INSTANCEOF_OK`。
- `pnpm typecheck`（node + client 两个 tsconfig）exit 0。

V3_INTEGRATION_FIXES_OK
