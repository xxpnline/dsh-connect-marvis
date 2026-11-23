V3-APPROVED

# V3 独立验收报告（reviewer C / 审核端）

> 对象：`dsh-connect-marvis` v0.6.0/v2，V3 波次（client 物理拆分，1996 行 → 19 个 TS 文件）。
> 审核人：reviewer-v3（独立审核端 C），与执行端 lead 完全独立；**所有判据均亲手复跑，未复用 lead 数字**。
> 项目根 P=`H:/DeepSeek Harness/.study/marvis-v051`，分支 `v2-develop`。
> 证据目录 A=`H:/DeepSeek Harness/.plan-review/artifacts/v2`，本报告复跑日志命名 `v3-review-*`。
> 环境：`pnpm --version` = **10.34.9**（PATH shim 用 MSYS 路径 `/h/DeepSeek Harness/.dsh-tmp/marvis-v0-shim`）；`node` = v26.3.0；构建/测试环境 `export MARVIS_BUILD_OUT=.v2-out/v3 && export MARVIS_WAVE=v3`。
> HEAD：`5622c2e6a6adc25e94a0ad0ec2bb22c7771ef8f2`（与 lead 报告一致；无后续新提交）。执行前 `git status --porcelain` 为空（clean），执行全程未改任何产品代码。
> 说明：`docs/V3-REPORT.md:45` 称证据在 HEAD `7a3bef2` 上采集；`7a3bef2` 是 V3 前一提交，lead 的证据文件确在 V3 commit 之前生成。本次独立复跑在 V3 commit `5622c2e` 上完成，证据有效，不影响结论。

## 14 条判据（全部独立复跑）

| # | 判据 | 结果 | 关键实际输出（本次复跑） |
|---|---|---|---|
| 1 | HEAD 与工作区 | PASS | `git rev-parse HEAD` = `5622c2e6a6adc25e94a0ad0ec2bb22c7771ef8f2`；`git status --porcelain` 空（0 行）。证据 `A/v3-review-env.log`、`A/v3-review-head-final.log`。 |
| 2 | typecheck | PASS | `pnpm typecheck` → exit 0（`tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.client.json --noEmit`）。证据 `A/v3-review-typecheck.log`。 |
| 3 | build:wave v3 | PASS | `pnpm build:wave` → exit 0；输出含 `STAGED_LEGACY 0` / `WAVE v3 ENTRIES 30` / `NODE_MODULES_OK 30/30` / `RUNTIME_TOTAL 31/31` / `ENTRIES_OK 3/3` / `PILOT_MODULES 3/3` / `CLIENT_WRAPPER_OK` / `NO_STATIC_HOST_IMPORTS` / `SCANNED_NODE_FILES 30`。证据 `A/v3-review-build.log`。 |
| 4 | 单副本产物 | PASS | `.v2-out/v3/` 下顶层 `.js` **31** 个、`0` 子目录、`errors.js` **1** 份（61 个顶层文件含 30 个 .d.ts）。证据 `A/v3-review-artifacts.log`。 |
| 5 | client wrapper 五针 | PASS | 对 `client.js`（76624 B）空白归一后：`load-intro=true`（`window.__ModuleLoader__.load({id:"dsh-connect-marvis",factory:(require)=>{`）、`intro-module=true`（`varmodule={exports:{}};`）、`footer-return=true`（`returnmodule.exports;}});`）、`require-react=true`、`__test=true`；`NODE_ENV_HITS=0`。证据 `A/v3-review-wrapper-check.mjs`、`A/v3-review-wrapper.log`。 |
| 6 | react-dom 可选性（重点行为判据） | PASS | 产物中 `react-dom` 仅 1 处：`L1666: ReactDOM = require("react-dom") || null;`，位于 `try{}catch{}` 内（L1663–1669 `//#region src/client/capsule.tsx` → `var ReactDOM=null; try {...} catch {ReactDOM=null}`），factory 入口无无条件 require。`node --test --test-reporter=tap tests/client.test.mjs` → **28/28 pass / 0 fail**（mock require 只放行 react）。独立 vm 探针（factory 只给 react 不给 react-dom）：`FACTORY_DID_NOT_THROW=true`、`ID=dsh-connect-marvis`、`RETURN_TYPE=object`、`HAS_INJECT=true`、`HAS_APPLY=true`、`HAS_TEST=true`。证据 `A/v3-review-wrapper.log`、`A/v3-review-client-test.tap`、`A/v3-review-vm-probe.mjs`、`A/v3-review-vm-probe.log`；产物行号 `.v2-out/v3/client.js:1664-1669`。 |
| 7 | shadow 字节一致 | PASS | `node scripts/build-test-shadow.mjs --from-env` → `SHADOW_READY wave=v3 modules=31 client=ported`；`sha256sum .v2-test/client.js .v2-out/v3/client.js` 均为 `66dcb71635b62a7ec8e8a10eda17f3154e1674bf671261ffafb94b8937371d81`。证据 `A/v3-review-shadow.log`。 |
| 8 | 全量测试 | PASS | `pnpm test`（带必填 env）→ `# tests 222 / # pass 221 / # fail 0 / # skipped 1 / # todo 0`，`not ok` 0 行。证据 `A/v3-review-full-test.tap`。 |
| 9 | targets 闸 | PASS | `node scripts/check-test-targets.mjs --wave v3` → `TARGETS wave=v3 migrated=31 legacy=0 total=31`（exit 0）；`--self-test` → `NEGATIVE_CONTROL_FAIL_OK expected=1 got=1`（exit 0，闸有牙）。证据 `A/v3-review-targets.log`。 |
| 10 | 冻结源码未动 | PASS | `sha256sum -c $A/lib-before-b0.sha256` → 31 行全 `OK`，`FAILED=0`。证据 `A/v3-review-libsha.log`。 |
| 11 | 单副本类身份 | PASS | `node $A/check-instanceof-b0.mjs` → `SAME_CTOR true` / `ERR_INSTANCEOF true` / `CODES_AUTH MARVIS_AUTH` / `ERR_INSTANCEOF_OK`（exit 0）。证据 `A/v3-review-instanceof.log`。 |
| 12 | 禁用模式 | PASS | `src/client/**` 19 文件中 `as any` / `@ts-ignore` / `@ts-expect-error` 匹配 **0** 处（注释里提及不算；复跑 grep `matchedObserved=0`）。证据 `A/v3-review-forbidden.log`。 |
| 13 | `__test` 54 键逐字一致 | PASS | 独立 vm 分别 load `lib/client.js` 与 `.v2-out/v3/client.js`（factory 只给 react）→ `LIB_TEST_KEYS=54` / `SRC_TEST_KEYS=54` / `KEYS_EQUAL=true`，集合+顺序完全相同。证据 `A/v3-review-testkeys.mjs`、`A/v3-review-testkeys.log`。 |
| 14 | 19 文件与逐字对拍（抽样） | PASS | `src/client/**` 恰 **19** 个 `.ts/.tsx`。自写解析器抽取字符串字面量逐项对拍：`COPY_ZH_VALUES=true (136 vs 136)`、`COPY_EN_VALUES=true (136 vs 136)`、`CSS_LITERALS=true (49 vs 49)`，中文示例 `poolPolicyTitle: "自动换号策略"` 逐字一致无乱码。证据 `A/v3-review-filecount.log`、`A/v3-review-verbatim.mjs`、`A/v3-review-verbatim.log`。 |

**通过数：14/14；打回数：0。**

## 额外裁定项表态（非阻断）

1. **`accounts.tsx` 222 行 vs 契约上限 220（超 2 行）——判定：非阻断。** 理由：契约 `docs/V3-CLIENT-CONTRACT.md` §6.5 规定每文件 ≤220 行且"超了必须向 lead 报备拆分，不得默默超限"；lead 已在 `docs/V3-REPORT.md:18` 明确报备："accounts 是 222，含两行可选 require 注释；已知非阻断，交 C 裁定"。实际核查 `src/client/panels/accounts.tsx` 222 行中并无 react-dom 可选 require（那段在 `capsule.tsx`），超出部分仅是类型别名/import 排列等排版性内容，不含行为逻辑，且 `accounts-parts.tsx`（207 行）已承接辅助渲染，超过的 2 行未构成"默默超限"。报备义务已尽，2 行排版性超出不改变行为、不影响任何验收判据（typecheck/build/54 键/222 测试全绿），故判非阻断、接受现状。若后续 cutover 要求严格 ≤220，可由 lead 在不动行为前提下去掉两行类型别名换行（本文不修改产品代码）。作为非阻断观察记入报告。
2. **R1/R3 偏差是否与 `docs/CONTRACTS-V2.md` §5 FROZEN 冲突 / 裁决是否已覆盖——判定：R1 不冲突且已覆盖；R3 是既存契约偏差，已显式记账并由裁决文档覆盖，非 V3 引入。**
   - R1（host-fallback 返 `model.name`）：`docs/CONTRACTS-V2.md` C-C12（:741-753）FROZEN 明确"非 marvis 行禁止 return null、必须渲染宿主等效 `model.name`"。实跑 `src/client/selection.ts:117-122` 的 `labelText` 非 marvis 分支返回 `model.name`（或空串），与 `lib/client.js:617-624` 逐字一致，与 C-C12 同向、无冲突。`docs/V3-CLIENT-ADJUDICATION.md` R1 已裁决"以 C-C12 为准，保持 host-fallback，简报'返 null'措辞作废"；`tests/client.test.mjs` C07 含 off/paint DOM 文字逐项全等断言（28/28 全绿）。裁决完全覆盖。
   - R3（fresh=0 双 poller）：C-C16（:778-784）FROZEN 要求"打开时 `/marvis/summary?fresh=1`、关闭即停"，而 `lib/client.js:433` 实为 `fresh=0`、双 poller（`:1548` SettingsPage + `:1727` Pill 各持一个）。这是 v0.5.1 既存行为与契约描述不符的既存偏差，非 V3 迁移引入；`docs/V3-CLIENT-ADJUDICATION.md` R3 已明确"机械迁移保行为、偏差显式记账、交 C 裁定"，`docs/V3-CLIENT-CONTRACT.md` §3 R3 记账、`docs/V3-REPORT.md` 备注均覆盖。独立复跑确认 `src/client/data.ts:59` 保持 `?fresh=0`，`useMarvisData()` 仍两处（capsule.tsx:91 / shell.tsx:63），机械迁移零行为变更。**裁定：接受 R3 现状，认定为已裁决/已记账的既存契约偏差，不构成 V3 阻断。** 建议（非强制、非本波范围）：后续单独立项由契约 owner 修订 C-C16 与实现对齐（需签字升版），或单独立项做行为变更，不并入 cutover。
3. **两个集成修复是否"改测试迁就实现"——判定：否，两个修复均针对真实产品缺陷、未改测试。**
   - 修复 1（react-dom 可选 require）：根因是 `capsule.tsx` 静态 `import * as ReactDOM` 被 tsdown 编译成 factory 入口无条件 `require("react-dom")`，破坏 `lib/client.js:20-25` 的可选依赖语义（宿主无 react-dom 时 factory 直接抛）。本次独立复跑验证：产物仅 try/catch 内一处 require（`:1666`），vm factory 只给 react 时不抛并返回 inject/apply/__test（判据 6）。修复改的是产品代码 `src/client/capsule.tsx`，恢复 lib 语义；`tests/client.test.mjs` 的 mock require 只放行 react 是早已存在的、正确复现"宿主未装 react-dom"场景的测试夹具，未改动。
   - 修复 2（portedCount +1）：根因是 `docs/MIGRATION-MAP.json:158-161` 的 client 条目是目录级通配符 `src/client/*.tsx`，`scripts/check-test-targets.mjs` 原 `portedCount` 显式排除通配符条目，在 client 首次 ported 时少算 1（`migrated=31` vs `portedCount=30`）。修复只补全闸的计数语义（ported 的通配符条目 +1），`checkManifest` 其余不变式原样保留，且 `--self-test` 负向对照仍 `expected=1 got=1`（判据 9），证明闸没有被放松。未改任何测试断言。
   - commit 核验（判据 1 附带）：HEAD `5622c2e` 变更文件清单中**不含 `tests/**`**（仅 `docs/MIGRATION-MAP.json`、4 个 V3 文档、`scripts/check-test-targets.mjs`、`src/client/**`）。冻结 lib 31 行 sha 全 OK（判据 10）。两修复均未触碰测试与冻结源码。证据 `A/v3-review-extras.log`、`A/v3-review-extra2.log`。

## 已知限制 / 非阻断观察

- `docs/V3-REPORT.md:45` 记录的证据采集 HEAD（`7a3bef2`）与最终 V3 commit（`5622c2e`）不同——lead 证据生成早于最终 commit；本次独立复跑已在最终 HEAD 完成，覆盖该时序差。
- `accounts.tsx` 222 行（契约上限 220），已报备、判非阻断（见额外裁定项 1）。
- C-C16 既存契约偏差（fresh=0 双 poller）按裁决 R3 保持机械迁移行为，交 cutover 之后由契约 owner 决定是否升版修订（见额外裁定项 2）。
- C-C13（非 marvis badge 等价）仍为 `[TBD-EVIDENCE]`，不在 V3 FROZEN 验收范围，未做判定。
- 全量测试 1 个 skip 属 222 基线固有（非 V3 引入），判据 8 按 221 pass / 0 fail / 1 skip 接受。

## 结论

14 条判据全部 PASS，三项额外裁定均无阻断项。V3 波次（client 物理拆分）独立验收通过，可进入 cutover。

V3_REVIEW_DONE
