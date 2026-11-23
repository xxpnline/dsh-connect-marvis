# V3 client 物理拆分——接口冻结契约

本文件是 V3 三个编码席位 + lead 集成的**唯一接口真源**。它把 `lib/client.js`（1996 行单文件 IIFE）拆成 19 个 `src/client/**` 文件的接口面**逐项冻结**。任何席位不得自行改动本文冻结的导出名、槽 spec、常量值或模块归属；如需变更，必须先改本文件并经 lead 签字。

- 机械迁移基线：`lib/client.js`（revision `53f31fbc…`，86708 B），32 个 client 测试 `tests/client.test.mjs`（843 行，C01–C32）。
- 上游契约：`docs/CONTRACTS-V2.md` §5（C-C01…C-C20，FROZEN）、`docs/V3-CLIENT-ADJUDICATION.md`（R1/R3/R10，V3_ADJUDICATED）。本文与之冲突时以上游为准，并回报 lead。
- 侦察依据：`H:/DeepSeek Harness/.plan-review/artifacts/v2/v3-client-prep.md`（V3_CLIENT_PREP_OK）。
- 状态：**接口冻结（除 §5 等 bundle spike 结论）**。末行 `V3_CONTRACT_FROZEN`。

---

## §1 文件清单与模块归属（19 文件，FROZEN）

每个文件 = 一个逻辑节；行号指 `lib/client.js`。所有文件放在 `src/client/`（面板在 `src/client/panels/`）。**除 index.tsx 外每个文件都是内部模块**，只被 index 或其它内部模块静态 import；不得新增 tsdown entry，不得动态 `import()`。

### 席位 A：基础层（8 文件，先交付）

| 文件 | 源行号 | 冻结的具名导出（模块对外可见符号） |
|---|---|---|
| `types.ts` | 27-56 | 常量 `PACKAGE_ID, SECTION_SLOT, ICON_SLOT, SECTION_ORDER=34, PILL_SLOT, LABEL_SLOT, PILL_ORDER=4, REFRESH_MS=300000, MODEL_LABEL_OFF`；全部 GET/action 路径常量（`SUMMARY_PATH, SNAPSHOTS_PATH, USAGE_PATH, MODELS_PATH, CAPABILITIES_PATH, DIAGNOSTICS_PATH, ACTION_USE, ACTION_REMOVE, ACTION_TEST, ACTION_REFRESH, ACTION_BATCH, ACTION_EXPORT, ACTION_IMPORT, ACTION_REDETECT, ACTIVITY_PATH, POOL_PATH, ACTION_POOL`）；`inject = ['slots']`；类型/守卫 `LocaleId, Copy, ClientContext, SlotSpec, isRecord` 及各组件 props interface |
| `copy-zh.ts` | 60-198 | `COPY_ZH`（逐字，140 键左右；含所有中文标记 `[历史已截断]`/`[图片]`/`(图片输入开启)`） |
| `copy-en.ts` | 199-337 | `COPY_EN`（逐字，与 zh 同键集） |
| `locale.ts` | 340-380 | `COPY`（= `{zh:COPY_ZH, en:COPY_EN}`）、`readLocaleService(ctx)`、`hostLanguage()`、`localeId()`、`copy()`、`copyKeys(locale)`、`copyValue(locale,key)`、可变单例 `hostLocale` 的 setter `setHostLocale(v)`（apply 内 `hostLocale=readLocaleService(ctx)` 改走 setter，行为等价） |
| `format.ts` | 383-407,461-485,581-611,705-723,1081-1094 | `dash, formatBalance, formatPercent, formatDays, formatCompact, formatFull, connectionText, shortDate, relativeTime, usageDays` |
| `data.ts` | 409-456,630-703 | `fetchJson(path)`、`postJson(path,body)`、`readAll()`、`createPoller(options)`、`useMarvisData()` |
| `selection.ts` | 497-578,613-624,1801-1809 | `recordModelSelection(props)`、`modelNameOf(props)`、`modelEffortOf(props)`、`liveSelection()`、`activeSelection()`、`shouldShowPill()`、`providerIdOf(props)`、`subscribeSelection(listener)`、`labelText(props)`、`modelCardHint(selection,text)`、`modelLabelTitle(props)`、`resetSelection()`（模块级选择态归此文件单一实例） |
| `styles.ts` | 48,1661-1710,1825-1841 | `STYLE_ID`（= `PACKAGE_ID+'-settings-styles'`）、`CSS`、`installStyles()` |

### 席位 B：壳层（4 文件，依赖 A）

| 文件 | 源行号 | 冻结的具名导出 |
|---|---|---|
| `ui.tsx` | 894-980,1097-1111 | `Card, TabBar, Row, Section, ActionResult` |
| `charts.tsx` | 737-892 | `UsageTrend, ProgressBar, Sparkline` |
| `shell.tsx` | 1539-1659 | `TABS`（5 项，顺序 overview/accounts/models/capabilities/diagnostics）、`SettingsPage` |
| `capsule.tsx` | 599-611,1714-1823,1843-1850 | `pillText, pillTitle, Pill, PillPanel, ModelLabel, SectionIcon, neighbourOrder` |

### 席位 C：面板层（6 文件，依赖 A 的 types/format/ui/charts）

| 文件 | 源行号 | 冻结的具名导出 |
|---|---|---|
| `panels/overview.tsx` | 982-1078 | `OverviewTab` |
| `panels/accounts.tsx` | 1113-1410 | `AccountsTab`（超长，辅助渲染下沉到 accounts-parts） |
| `panels/accounts-parts.tsx` | 1113-1410 拆出 | accounts 内部 helper/子渲染（仅被 accounts.tsx import，不进 `__test`） |
| `panels/models.tsx` | 1412-1437 | `ModelsTab` |
| `panels/capabilities.tsx` | 1439-1469 | `CapabilitiesTab` |
| `panels/diagnostics.tsx` | 1471-1537 | `DiagnosticsTab` |

### lead 独占：`src/client/index.tsx`（替换 24 行 V0 脚手架）

负责：`apply(ctx)` 装配（1857-1924）、4 槽注册、`ctx.effect` 清理、`__test` 54 键汇总、最终导出。lead 在三席交付后独占收尾，席位 B/C 不写 index.tsx（避免跨席位末端依赖）。

---

## §2 `__test` 面 54 键逐项来源（FROZEN，防 tree-shaking）

`lib/client.js:1928-1993` 的 54 个键必须全部出现在产物的 `module.exports.__test`。下表冻结每个键的**来源模块**；index.tsx 按此表 import 并汇总。缺一即视为契约违约（C01–C32 有断言）。

| 键 | 来源模块 | 键 | 来源模块 |
|---|---|---|---|
| `formatBalance` | format | `resetSelection` | selection |
| `formatPercent` | format | `labelText` | selection |
| `formatDays` | format | `providerIdOf` | selection |
| `copyKeys` | locale | `createPoller` | data |
| `copyValue` | locale | `TabBar` | ui |
| `connectionText` | format | `Card` | ui |
| `COPY` | locale | `Row` | ui |
| `SUMMARY_PATH` | types | `Section` | ui |
| `MODELS_PATH` | types | `OverviewTab` | panels/overview |
| `CAPABILITIES_PATH` | types | `AccountsTab` | panels/accounts |
| `DIAGNOSTICS_PATH` | types | `ModelsTab` | panels/models |
| `TABS` | shell | `CapabilitiesTab` | panels/capabilities |
| `SECTION_SLOT` | types | `DiagnosticsTab` | panels/diagnostics |
| `ICON_SLOT` | types | `SettingsPage` | shell |
| `CSS` | styles | `UsageTrend` | charts |
| `STYLE_ID` | styles | `ProgressBar` | charts |
| `modelCardHint` | selection | `Sparkline` | charts |
| `modelLabelTitle` | selection | `ActionResult` | ui |
| `refreshMs` | types（=REFRESH_MS） | `Pill` | capsule |
| `PILL_SLOT` | types | `PillPanel` | capsule |
| `LABEL_SLOT` | types | `ModelLabel` | capsule |
| `pillText` | capsule | `relativeTime` | format |
| `pillTitle` | capsule | `usageDays` | format |
| `formatFull` | format | `shortDate` | format |
| `formatCompact` | format | | |
| `shouldShowPill` | selection | | |
| `recordModelSelection` | selection | | |
| `activeSelection` | selection | | |
| `liveSelection` | selection | | |
| `subscribeSelection` | selection | | |

共 54 键（逐字对照 `lib/client.js:1928-1993`）。另 `exports.apply` / `exports.inject` 在 index.tsx 导出。

---

## §3 四槽注册 spec（逐字冻结，来源 `lib/client.js:1879-1923`）

统一形：`var dispose = ctx.slots.inject(name, () => ctx.slots.register(spec, Component)); if (dispose) disposers.push(dispose)`；try/catch 内，失败仅 `console.warn('[dsh-connect-marvis] '+name+' registration failed:', error)`（1885-1891）。

| slot | spec | Component |
|---|---|---|
| `settings.section` | `{name:SECTION_SLOT, id:PACKAGE_ID, order:neighbourOrder(SECTION_ORDER)=34, label:()=>copy().nav, inject:()=>({copy:copy(), surface:'settings'})}` | `SettingsPage` |
| `settings.section.icon` | `{name:ICON_SLOT, id:PACKAGE_ID}`（无 order/label/inject） | `SectionIcon` |
| `conversation.input.right` | `{name:PILL_SLOT, id:PACKAGE_ID+'-pill', order:PILL_ORDER=4}` | `Pill`（空 props） |
| `conversation.input.model.label` | `{name:LABEL_SLOT, id:PACKAGE_ID+'-model-label', priority:-1}`（single 槽，无 order/label），由 `if(!MODEL_LABEL_OFF)` 守护 | `ModelLabel` |

清理：4 个 disposer 入栈；`ctx.effect(() => disposeAll)`；`disposeAll` 逆序调用 + try/catch + 移除 style node（1862-1877,1919-1923）。

**R1 冻结（V3-CLIENT-ADJUDICATION）**：`labelText` 非 marvis 必须返回宿主等效 `model.name`（`lib/client.js:617-624`），**禁止 return null**（C-C12 FROZEN）。任何席位不得按过期的"非 marvis 返回 null"措辞改写。

**R3 记账**：机械迁移保持 `readAll()` `fresh=0`（`lib/client.js:431`）与双 poller（`SettingsPage` :1548 + `Pill` :1727 各持一个 `useMarvisData()`）行为；不合并成单例，不改为 fresh=1。契约 C-C16 的偏差已记账，交 C 裁定，不在 V3 隐式改。

---

## §4 跨文件模块级单例（单 chunk 内联后仍是同一实例）

- `selection.ts` 持有选择态（activeProviderId/activeModelName/activeEffort/selectionListeners）；`Pill`、`ModelLabel`、`SettingsPage`/`OverviewTab` 全部从**同一** `./selection.js` import，不得复制副本。
- `locale.ts` 持有 `hostLocale`；apply 通过 `setHostLocale()` 写入，`copy()`/`localeId()` 读。
- `styles.ts` 持有 `STYLE_ID`/`CSS`；apply 调 `installStyles()`，清理调 disposeAll 移除 style。
- 三者若出现两份物理副本（不同路径/复制粘贴），会导致选择态分裂或样式重复注入——验收须 grep 确认各常量只在一处定义。

---

## §5 bundle shape（spike 已定：GO，FROZEN）

头号风险已证伪：`v3-bundle-spike`（`A/v3-bundle-probe/RESULT.md`，末行 `V3_BUNDLE_SPIKE_DONE GO`）实测——多文件 TS 具名 export + 静态 import，在 tsdown 固定 banner/intro/footer 的 CJS 配置下，产物 `factory(require)` 返回与 lib/client.js **同构的普通对象**（含 `inject`/`apply`/`__test`，非 function）。

- **index.tsx 唯一正确写法（FROZEN）**：具名 export `export const inject = ['slots']` / `export function apply(ctx){...}` / `export const __test = {...}`。**禁止 `export default factory`**（V0 脚手架写法会让 factory 返回 function，32 测试全红）。
- 产物证据（probe out/client.js，单文件 571B）：intro `var module = { exports: {} }; var exports = module.exports;`、`exports.__test = {...}` / `exports.apply = apply` / `exports.inject = inject`、`return module.exports; } });` 逐字在；无 `module.exports = factory` 覆盖。vm 断言 PASS：definition.id 正确、返回 object、`inject=['slots']`、`apply` 函数、`__test.hello/add` 可读；连续两次构建均 PASS。
- 三席内部模块一律用具名 export（它们是 index 的内部静态 import，rolldown 内联为单 chunk），写法不受本条影响。
- 注意（非阻塞）：带空格的绝对路径传给 `tsdown --config` 会被按空白拆词报错，构建用相对路径调用（详见 RESULT.md）。

---

## §6 全局不变式（所有席位）

1. 零 `any` / `as any` / `@ts-ignore` / `@ts-expect-error`（注释中出现"any"字样不算）。
2. 所有相对 import 用扁平 `./x.js`（面板用 `../x.js`），不带扩展名歧义；不新增 tsdown entry；不动态 `import()`。
3. factory 无副作用：fetch/timer/DOM 只在组件 effect 或 apply() 内；顶层只读 `globalThis.__DCM_MODEL_LABEL_OFF__`。
4. `react`/`react-dom` 只能以 **external** 形式引用：内部模块可直接 `import * as React from 'react'`（值 import；或具名 `import { useState, useRef } from 'react'`）——tsdown `deps.neverBundle: CLIENT_EXTERNALS`（`tsdown.config.ts:18-23,94`）会把它保留为 `require('react')`，与 `lib/client.js:19 var React=require('react')` **完全等价**，单 chunk 内多文件的 react import 会去重为一次 require。原措辞"不静态 import 宿主包"本意是 react 不打进 bundle，**import 值 + neverBundle 正是该意图的正确实现**（歧义已澄清）。**禁止**把 react/react-dom 打进 bundle；**禁止** import `@deepseek-ai/*` 等宿主内部包。组件实现优先 `React.createElement` 风格（与 lib 原文一致）；若用 JSX 语法也可，`react/jsx-runtime`/`jsx-dev-runtime` 已在 CLIENT_EXTERNALS，产物等价。
5. 每个文件 ≤220 行（超了必须向 lead 报备拆分，不得默默超限）。
6. 禁碰：`docs/MIGRATION-MAP.json`、package.json、tests/、docs/、lib/、其它 src 文件；禁 git add/commit。
7. 例外：`src/client/index.tsx` 由 lead 独占；席位 A/B/C 不写它。
8. **props 局部类型化（并行解耦关键）**：组件 props 一律各文件局部 `interface` / `type`（必要时 `unknown` + 守卫收窄），**不跨文件 import 类型**；跨文件只 import 值（组件、常量、纯函数），名字按 §1/§2 冻结。这样跨席文件即使尚未落盘，本席内部类型仍自洽；集成时 lead 统一跑全量 `tsc`。§2 表是每个 `__test` 键来源的权威；若 §1 行号段与 §2 表冲突，以 §2 表为准。

---

## §7 验收门禁（lead 集成时逐条跑）

- `tsc -p tsconfig.client.json --noEmit` exit 0。
- `MARVIS_BUILD_OUT=<wave> pnpm build:wave` → 单 `client.js`，`CLIENT_WRAPPER_OK` + `NO_STATIC_HOST_IMPORTS`（banner/intro/footer 三 needle 在，无 `NODE_ENV`）。
- 32 测试 `tests/client.test.mjs` 全绿（C01–C32，读 `.v2-test/client.js`，lead 生成影子 target 指向新产物）。
- `__test` 面 54 键逐项存在（对拍 §2 表）。
- 4 槽 spec 逐字一致（§3），slot 名真实、priority:-1、无 return null、C-C19 无"签到"字样。
- 全量 222（node 侧不受影响）、typecheck 0、负向对照真变红、lib sha 未变、instanceof OK。

---

V3_CONTRACT_FROZEN
