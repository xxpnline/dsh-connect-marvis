# W2 路径裁决（lead 签字）

> 状态：**LEAD_APPROVED**。裁决对象：`MIGRATION-MAP.json` 中 `src/pool.ts` 与 `src/web-routes-util.ts` 的扁平 `to` 路径。
> 输入：`H:/DeepSeek Harness/.plan-review/artifacts/v2/w2-prep.md` §1（194 行，末行 `W2_PREP_OK`）。
> 签字人：lead。签字时间：2026-11-23。此裁决只确认路径，不授权跨波抢跑；W2 编码仍须等 W1 的 C 签字。

## 裁决

**保持 MAP 的 `to` 扁平路径 `src/pool.ts` / `src/web-routes-util.ts` 不变。** `PLAN-V0` 中的 `src/pool/policy.ts` / `src/web-routes/guards.ts` 仅作 V2 架构注记，不进入 W2 迁移。

## 依据（lead 亲自复核，全部命中）

1. 五个构建脚本全部取 `basename(e.to)` 作为产物名（丢弃目录层级）：
   - `tsdown.config.ts:46` `const name = e.to.split('/').pop().replace(/\.tsx?$/, '')`
   - `scripts/build-test-shadow.mjs:49` `const to = basename(entry.to || '')`
   - `scripts/stage-legacy.mjs:35` `const name = entry.to.split('/').pop().replace(/\.tsx?$/, '')`
   - `scripts/verify-entry-artifacts.mjs:69-74` 同款 `split('/').pop()` 名单
   - `scripts/check-test-targets.mjs:32` 同款 `split('/').pop()`
2. consumer 全部 import 扁平产物名：`lib/adapter.js:22`、`lib/web-routes-actions.js:19,25`、`lib/web-routes-console.js:30-31`、`lib/web-routes.js:49` 均为 `./pool.js` / `./web-routes-util.js`。
3. `tests/pool.test.mjs:25` import `../.v2-test/targets/pool.js`；全仓 56 处 targets 引用中 **0** 个 `guards.js` / `policy.js`。

若改成嵌套 `to`，五个脚本会分别产出 `policy.js` / `guards.js`，同时打断 wave 构建、shadow shim、artifact gate 与运行时 import 图——四道防假绿闸全部失效。嵌套布局的唯一安全变体（嵌套实现 + 扁平 re-export shim）本波不采用：它增加一层无测试覆盖的转发，违背"每波单副本"已签字机制。

## 影响面

- W2 八个文件的 `src/*.ts` 落点与 MAP 现状一致，无需改 MAP 路径字段。
- W2 席位任务书以本裁决为权威；`PLAN-V0` 中的嵌套写法标注为已被本裁决覆盖。
- 不改动任何产品代码、测试或构建脚本；仅记录决策。

LEAD_APPROVED
