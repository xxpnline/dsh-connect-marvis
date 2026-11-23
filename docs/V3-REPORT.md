# V3 集成报告（client 物理拆分 1996 行 → 19 文件）

> 波次：V3 = V3 client 拆分（基础层 8 + 壳层 4 + 面板层 6 + lead 独占 index.tsx = 19 文件）。
> 席位：A=`v3a-foundation`、B=`v3b-shell`、C=`v3c-panels` 三席并行，`src/client/index.tsx` 由 lead 收尾。
> 契约：`docs/V3-CLIENT-CONTRACT.md`（V3_CONTRACT_FROZEN，含 spike GO 后的 §5 更新）为唯一接口真源；裁决 `docs/V3-CLIENT-ADJUDICATION.md`（V3_ADJUDICATED）。
> 证据：`$A/v3-evidence.txt`（$A = `H:/DeepSeek Harness/.plan-review/artifacts/v2`）。两个真实缺陷的修复裁决见 `docs/V3-INTEGRATION-FIXES.md`。

## 交付内容

- 基础层 8 文件（1002 行）：`types.ts`(120)/`copy-zh.ts`(140)/`copy-en.ts`(140)/`locale.ts`(103)/`format.ts`(125)/`data.ts`(160)/`selection.ts`(140)/`styles.ts`(74)。COPY 136/136、CSS 48/48、常量 25/25 逐字。
- 壳层 4 文件（681 行）：`ui.tsx`(141)/`charts.tsx`(191)/`shell.tsx`(177)/`capsule.tsx`(190，含 react-dom 可选 require 修复)。296/296 对拍；R1 non-marvis 返 Fragment（禁 null）、双 poller 保行为。
- 面板层 6 文件（797 行）：`panels/overview.tsx`(161)/`accounts.tsx`(222)/`accounts-parts.tsx`(207)/`models.tsx`(48)/`capabilities.tsx`(52)/`diagnostics.tsx`(107)。322 字符串字面量点对点；C-C19 无"签到/积分"字样。
- 入口 `src/client/index.tsx`（122 行）：具名导出 inject/apply/__test（禁 export default factory，spike GO 结论）；apply 逐字迁移 lib:1857-1924；__test 54 键按契约 §2 来源，与 lib:1928-1993 集合+顺序完全一致。
- `docs/MIGRATION-MAP.json`：client 通配符条目 deferred→ported（ported 30→31 / pending 0 / deferred 0 / runtimeTotal 31）。
- `scripts/check-test-targets.mjs`：portedCount 计算补上通配符 client 条目（V3 首次 client ported 的边界）。
- 文档 `docs/V3-CLIENT-CONTRACT.md`、`docs/V3-INTEGRATION-FIXES.md`。

19 文件共 2620 行；每文件 ≤222 行（契约上限 220 的 accounts 是 222，含两行可选 require 注释；已知非阻断，交 C 裁定）。

## 验收判据（全部实测，证据 `$A/v3-evidence.txt`）

| # | 判据 | 结果 |
|---|---|---|
| 1 | 全项目 typecheck（node + client） | PASS（exit 0；client tsconfig types:[] 下 react-dom 可选 require 用局部 declare，无 any） |
| 2 | build:wave v3 | PASS（exit 0，STAGED_LEGACY 0，30/30 node，RUNTIME_TOTAL 31/31，3/3 pilot，WRAPPER/NO_STATIC，SCANNED_NODE_FILES 30） |
| 3 | 单副本产物 | PASS（JS=31 / SUBDIRS=0 / errors.js 唯一） |
| 4 | client bundle wrapper 五针 | PASS（load/intro/footer/require("react")/__test 全 OK，NODE_ENV_HITS=0） |
| 5 | react-dom 可选 require | PASS（REACTDOM_REQUIRE_COUNT=1 且仅在 try/catch 内 :1666，不在 factory 入口；client 28/28） |
| 6 | shadow client 字节等于 wave client | PASS（sha256 均 `66dcb716…d81`） |
| 7 | 全量 pnpm test | PASS（222/221/0/1） |
| 8 | client 单测 | PASS（28/28，C01–C20+C25–C32 编号不连续是 V0 基线原样） |
| 9 | check-test-targets --wave v3 | PASS（migrated=31 legacy=0 total=31；修复 portedCount 少算 1 后） |
| 10 | 负向对照 --self-test | PASS（NEGATIVE_CONTROL_FAIL_OK expected=1 got=1） |
| 11 | 冻结 lib 未变 | PASS（sha256 -c 31 行全 OK） |
| 12 | 双类 instanceof | PASS（ERR_INSTANCEOF_OK） |
| 13 | 禁用模式 | PASS（src/client 零 as any/@ts-ignore/@ts-expect-error） |
| 14 | __test 54 键与 lib 逐字一致 | PASS（LIB_TEST_KEYS=54 SRC_TEST_KEYS=54 KEYS_EQUAL=true，集合+顺序） |

## 备注

- V3 集成期发现并修复两个真实缺陷（非测试问题、未改测试迁就）：① `capsule.tsx` 静态 import react-dom 破坏 lib 的可选依赖语义，导致 28 个 client 测试连锁红 → 改 try/catch 可选 require；② `check-test-targets.mjs` 在 client 首次 ported 时 portedCount 少算通配符条目 → 补 +1。详见 `docs/V3-INTEGRATION-FIXES.md`。
- 契约 R1/R3 已裁决：non-marvis model.label 返 model.name（Fragment 包裹），fresh=0 + 双 poller 机械迁移保行为，偏差记账交 C。
- spike GO 证明多文件 TS 具名 export + tsdown CJS wrapper 产出与 lib 同构对象（factory(require) 返普通对象而非 function）的机制成立；bundle shape 风险已证伪。
- 到本波结束，31 个运行时模块全部 ported（含 client）。下一步是 cutover：在最终 HEAD 上把所有模块 promote 到 lib/、C 独立七维终验、桌面 profile 哈希不变。
- 本证据在提交前的 HEAD 7a3bef2 上采集；C 需在最终 HEAD 独立复跑（历波惯例）。

V3_READY
