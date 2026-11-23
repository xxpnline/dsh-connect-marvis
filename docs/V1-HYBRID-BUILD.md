# 混合目标失效与"全量混合构建"裁决

日期：2026-11-23
触发：B0 验收实跑 `MARVIS_WAVE=b0 pnpm test` 得 **222 测试 / 14 fail**，非预期的 222/221/1/0。

## 现象

14 个失败集中在同时间接依赖 `errors`/`gateway`/`adapter` 的用例（A06/A08/A10–A12、U48、U66–U69、T16/T23/T28/T45）。典型断言：A06 期望 finish `stop`，实际 `error`；A08 期望 `RATE_LIMIT`，实际 `MARVIS_GATEWAY_ERROR`。

## 根因

`docs/MIGRATION-MAP.json` 在 b0 已把 `errors`/`protocol`/`config` 标记 `ported`。影子生成器据此把测试的 `errors` 指向 `.v2-out/b0/errors.js`，其余仍指向 `lib/*.js`。

于是同一进程里存在**两份 `MarvisError` 类**：

- 测试直接 import 到 `.v2-out/b0/errors.js`（v2 类）
- `lib/adapter.js:84` 等 legacy 模块 `import './errors.js'` 解析到 `lib/errors.js`（v0.5.1 类）

`lib/adapter.js:84` 的判定是 `err instanceof MarvisError`。跨目录的两份类不共享原型链，`instanceof` 恒为 false → 真实错误被降级成通用 `GATEWAY_ERROR`、finish 变成 `error`。这不是测试写错，是**混合目标机制的必然结果**。

## 裁决：每波改为"单副本产物目录"

放弃"每波只编已迁移模块、其余仍读 lib"的做法，改为：

1. **每波产物目录含全部 31 个运行时模块**（30 node + 1 client），每个模块**恰好一份**。
2. **`ported` 模块由 `tsdown` 从 `src/*.ts` 编译**（`tsdown.config.ts` 从 MAP 动态生成 entry，只收 `status==='ported'`；`outputOptions.entryFileNames:'[name].js'` 保证平铺）。
3. **`pending` 模块由 `scripts/stage-legacy.mjs` 从 `lib/*.js` 原样拷贝到同一产物目录**（不经过打包器）。曾试过把 `lib/*.js` 直接作为 tsdown entry，但 pending 的 `lib/adapter.js` 内部 `import './errors.js'` 会被 rolldown 解析成独立模块再打一遍，产出 `.v2-out/<wave>/lib/errors.js` 等**重复副本**——同一目录仍有两份 `errors`，双类问题没解决。改为原样拷贝后，pending 文件里的 `./x.js` 自然解析到**同目录唯一副本**。
4. **影子目标全部指向 `.v2-out/<wave>/<module>.js`**（不再有指向 `lib/` 的目标）。
5. **深度对齐**：产物固定在 `.v2-out/<wave>/`（深度 2，与 `lib/` 同深度）。因 `lib/bin.js:30` 的 `require('../package.json').version` 在深度 2 会解析到 `.v2-out/package.json`，`stage-legacy.mjs` 会把仓库根 `package.json` 拷到 `.v2-out/package.json`，使相对 specifier 与 `lib/` 布局一致。

由此每波的 222 条测试都在"本波新模块 + 其余旧模块"的**完整单副本**上运行，`instanceof`、模块级缓存、单例注册表全部保持一致；到 cutover 时 31 个入口全部来自 `src/`，产物形态与发布一致。

## 与原文的差异（须记录）

- `V1-EXEC-MECHANICS.md` §1.2 的"本波结束时应有的 runtime entry 数"（b0=5、w1=6…）改为**每波恒为 30 个 node 模块 + 1 个 client = 31**；注意"tsdown entry 数"只有 `ported` 的 3 个（b0），其余 27 个由 `stage-legacy.mjs` 拷贝补齐，但产物目录里恒 30 个 node 文件。`RUNTIME_TOTAL 31/31` 每波成立。
- `NODE_MODULES_OK` 的分子分母改为"实际产出的入口数 / 期望入口数（30）"。
- §2.5 的"波次目标对照"中 `legacy` 列语义由"指向 lib"改为"仍取自 lib 源码"，target 列一律为本波产物目录。
- 防假绿的四道闸全部保留：ported 模块 target 指向 `lib/` 仍判 `TARGET_STALE`；import 闸、负向对照、cutover 双跑不变。

## 为什么不是"把 lib 也改成 import v2 产物"

那需要改 `lib/**`，而 `lib/**` 在迁移期是冻结基线（§3.1 所有权表）。全量混合构建在不碰 lib 的前提下达成同一目的。

## 证据边界

本裁决只改构建与影子目标的**组织方式**，不改任何产品行为、不改断言、不降 222 阈值。每波仍必须 222/221/1/0，仍必须 lib/*.js 字节不变，仍必须负向对照能变红。

V1_HYBRID_BUILD_ADJUDICATED
