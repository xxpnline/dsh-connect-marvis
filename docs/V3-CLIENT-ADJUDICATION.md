# V3 client 拆分前置裁决（lead 签字）

> 依据：`$A/v3-client-prep.md`（43425 B，末行 `V3_CLIENT_PREP_OK 43425`）、`docs/CONTRACTS-V2.md` §5、`lib/client.js` 原文（1996 行）。
> 裁决人：lead。原则：**契约 FROZEN 优先于口头简报；机械迁移优先于夹带行为变更；任何偏差必须显式记录，不得偷偷改标准也不得偷偷改行为。**

## R1 —— `model.label` 非 marvis 行：保持 host-fallback，禁止 null【已裁决】

**冲突**：我在 V3 prep 任务简报里写了"model.label single 槽的非 marvis 返回 null 分支"，这与 FROZEN 契约 **C-C12（docs/CONTRACTS-V2.md:741-756）** 直接冲突。

**核实**：
- `docs/CONTRACTS-V2.md:749-755`：非 marvis 行"**禁止 `return null`**；必须渲染宿主等效的 `model.name`……返回 null 会让别人的模型名整块消失（三态实验 `null` 列已证伪）"。
- `lib/client.js:617-624` 实际 `labelText`：非 marvis 行返回 `model.name`（或空串），**从不返回 null**。
- 契约还写明"不得用'C 要求 null'作为辩解；U4 已定稿 host-fallback，null 选项删除"。

**裁决**：**以 C-C12 为准，保持 host-fallback（`model.name`），禁止 null。** 任务简报中"返回 null"一句是我措辞错误，在此更正并作废。Marvis 行恒渲染 `Marvis · <model.name>`（缺失回退 `Marvis`），不显示推理强度（gateway 无 effort 字段，C-C14）。V3 验收必须做 C-C12 的 off/paint DOM 文字逐项全等断言，截图不算。

## R3 —— C-C16 拉取时点偏差：机械迁移保行为，偏差显式记账【已裁决】

**冲突**：FROZEN **C-C16（docs/CONTRACTS-V2.md:778-784）** 要求"打开时立即 `/marvis/summary`（`fresh=1`），之后每 5 分钟一次；关闭即停"。v0.5.1 原版行为不同：
- `lib/client.js:427` `readAll()` 用的是 `SUMMARY_PATH + '?fresh=0'`，不是 `fresh=1`。
- `lib/client.js:1727` `Pill` 挂载即调 `useMarvisData()`；`SettingsPage`（`:1548`）各自持一个 poller（v3-prep R7 的双 5 分钟定时器）。`useEffect`（`:664-695`）里 `poller.tick()` 立即拉一次、5 分钟 setInterval、`stopped` + `poller.stop()` 清理——poller 生命周期跟着**组件挂载/卸载**，不跟面板 open/close。

**裁决**：**V3 是机械迁移，保持 v0.5.1 现有行为（fresh=0、双 poller、随组件挂载启停），不擅自改成 fresh=1/close 即停。** 理由：① 整个 V1–V6 + V3 迁移方案的不变量是"零行为变更"，夹带行为修正会让运行时等价对拍失效、破坏 C 已签的 222 基线；② C-C16 的描述与已发布 v0.5.1 行为不符属**既存契约偏差**，不是迁移引入；③ 用户原则是"不降标"，但"降标"指降验收标准，不等于允许在无证据、无升版的情况下偷改行为。

**处置**：v3-prep 的 R3 记为**已知偏差**，写入 V3 报告的"已知限制"，交 C 在 V3 验收时裁定：要么维持现状并把 C-C16 修订为与实现一致（需 C 签字升版），要么单独立项做行为变更（不在机械迁移内）。V3 阶段不得单方面改任一侧。

## R10 / MAP —— client 目录级 glob 协调【lead 记账，非阻断】

`docs/MIGRATION-MAP.json:158-161` 为 `{"from":"lib/client.js","to":"src/client/*.tsx","status":"deferred"}`（目录级 glob，tsdown.config.ts:44 跳过通配符，client 走独立入口 `src/client/index.tsx`）。glob 覆盖不到顶层 `.ts`（types.ts/format.ts/data.ts）与 `panels/*.tsx` 子目录。**V3 不改 MAP**；由 lead（MAP owner）在 V3 集成时协调：保留单条 glob 作语义指向、V3 完成时把 status 翻 `ported`，不新增逐文件条目（避免与 cutover 的 31 runtime 计数冲突）。

## 拆分方案确认

- 采用 v3-prep 推荐的 **19 文件**（PLAN-V0 §3.6 基线 11 + 8 内部模块），各文件 ≤220 行；`COPY` 278 行拆 `copy-zh.ts`/`copy-en.ts`，`AccountsTab` 297 行拆 `accounts-parts.ts`，shell 拆 `data.ts`/`selection.ts`/`ui.ts`/`styles.ts`/`charts.ts`。
- 最终产物仍是**单个 client.js**；wrapper/intro/footer、externals、无 NODE_ENV、无静态宿主 import、factory 无副作用五项守卫全部保留（C-C02）。
- client 入口 `src/client/index.tsx` 由 V3 独占，与 W6 就地替换的 `src/index.ts`/`src/bin.ts` **不是同一文件**，无撞车。
- V3 启动前需补：`scripts/verify-entry-artifacts.mjs:44` 当前跳过 client.js 的手工 grep 守卫（v3-prep §7.4 模板）。

## 结论

R1 按 C-C12 保持 host-fallback（简报措辞作废）；R3 机械迁移保行为、偏差记账交 C 裁定；R10 lead 记账。三项均不构成 V3 开工硬阻塞。

V3_ADJUDICATED
