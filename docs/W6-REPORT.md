# W6 集成报告（Web 路由 + CLI/入口最后一波运行时模块）

> 波次：W6 = 6 个 Web/入口运行时模块（bin / web-routes-console / web-routes-actions / web-routes-views / web-routes / index）。
> 席位：A=`w6a-bin-console`、B=`w6b-actions-views`、C=`w6c-router` 三席并行，`index.ts` 由 lead 收尾（依赖 W5 adapter 与 C 席 router）。
> 证据：`$A/w6-*.log`、`$A/w6-evidence.txt`（$A = `H:/DeepSeek Harness/.plan-review/artifacts/v2`）。

## 交付内容

- `src/bin.ts`（694 行，7 导出 VERSION/parseArgs/loadConfig/main/exitCodeFor/runAccounts/doctorReport）：就地替换 V0 脚手架，VERSION 用 createRequire('../package.json').version；退出码 0–6 逐字映射；`DoctorReport` 接口 export（修 TS4058，纯类型）。
- `src/web-routes-console.ts`（427 行，11 导出）：静态 import doctorReport from './bin.js'，与 bin 同批；10 checks 文案一致。
- `src/web-routes-actions.ts`（461 行，7 导出）/ `src/web-routes-views.ts`（220 行，4 导出）：ACTION_PATHS 9 键顺序 lib==src；编译回 JS 规范化比对 NORMALIZED_EQUAL=true（actions 10742==10742、views 4342==4342 字符）。
- `src/web-routes.ts`（629 行，5 导出 WEB_ROUTE_PREFIX/ROUTE_PATHS/resetSummaryInflight/createWebRoutes/registerWebRoutes）：ROUTE_PATHS 18/18 顺序一致（6 GET→9 POST→activity/pool→pool-policy→routes 末位），19 条路由（18 exact + 1 prefix）；403 先于 method、405+Allow、单飞 key `${host}:${port}:${token.slice(0,8)}`、webServer 可选注入 LIFO 回滚。
- `src/index.ts`（141 行，7 导出 name/inject/Config/PROVIDER_ID/SETTINGS_NAMESPACE/apply/describe）：就地替换 V0 脚手架，移除 pilot-only 的 ConfigSchema/CODES/gatewayUrl；webServer 走可选 `ctx.inject(['webServer'],...)` 不进顶层 inject（headless 安全）；局部类型用 `ConstructorParameters`/`Parameters` 派生精确对齐（纯类型层，零行为变更）。
- `docs/MIGRATION-MAP.json`：六条 W6 条目 pending→ported（ported 24→30 / pending 6→0 / deferred 1 / runtimeTotal 31）。

## 验收判据（全部实测）

| # | 判据 | 结果 |
|---|---|---|
| 1 | 交付仅 6 个 src 文件 + MAP，未碰禁区 | PASS（git status 仅 M docs/MIGRATION-MAP.json、M src/bin.ts、M src/index.ts、4 个 ?? src/web-routes*.ts） |
| 2 | 全项目 typecheck | PASS（tsc -p tsconfig.node.json exit 0；index 6 个局部类型错误已用 typeof/Parameters 派生修复，bin DoctorReport 已 export 修 TS4058） |
| 3 | 禁用模式 grep | PASS（index/bin 零 as any/@ts-ignore/@ts-expect-error） |
| 4 | 导出名逐字一致 | PASS（bin 7 / console 11 / actions 7 / views 4 / router 5 / index 7） |
| 5 | bin 独立运行时对拍 | PASS（version/help/models-json/no-args exit 0/0/0/2，exitCodeFor 21 码全一致，$A/w6a-bin-diff.log） |
| 6 | actions/views JS 规范化比对 | PASS（NORMALIZED_EQUAL=true，$A/w6b-diff-summary.txt） |
| 7 | index 运行时对拍 | PASS（lib 版 4/4、src 版 4/4，$A/w6-index-diff.log；首轮 sed 缺 ./ 前缀报 ERR_INVALID_MODULE_SPECIFIER 属 harness 问题，修正后通过） |
| 8 | build:wave w6 | PASS（exit 0，STAGED_LEGACY 0，WAVE w6 ENTRIES 30 / NODE_MODULES_OK 30/30 / RUNTIME_TOTAL 31/31 / ENTRIES_OK 3/3 / PILOT_MODULES 3/3 / CLIENT_WRAPPER_OK / NO_STATIC_HOST_IMPORTS / SCANNED_NODE_FILES 30） |
| 9 | 单副本产物 | PASS（JS=31 / SUBDIRS=0 / errors.js 唯一） |
| 10 | 全量 pnpm test | PASS（# tests 222 / # pass 221 / # fail 0 / # skipped 1） |
| 11 | check-test-targets --wave w6 | PASS（migrated=30 legacy=1 total=31） |
| 12 | 负向对照 --self-test | PASS（NEGATIVE_CONTROL_FAIL_OK expected=1 got=1；正确调用是 --self-test 单独，不带 --wave） |
| 13 | lib/ 字节未变 | PASS（sha256 -c 31 行全 OK） |
| 14 | 双类 instanceof | PASS（ERR_INSTANCEOF_OK） |

## 备注

- W6 是 V1（31 个运行时模块 TS 迁移）的最后一波：ported 30/31，唯一 deferred 是 client（V3 目录级拆分，MAP glob `src/client/*.tsx` 不随 V1 翻 ported）。
- 本波把 V0 脚手架的 `src/bin.ts`/`src/index.ts` 就地替换为 v0.5.1 真实实现，7 导出与 lib 逐字一致；各波产物的 `index.js`/`bin.js` 仍来自冻结 lib 直到 cutover。
- 类型层纯修正不属行为变更：DoctorReport export（解决 DTS 无法命名）、index 的 `AdapterCtorOptions`/`NormalizeInput`/`RegisterWebCtx`/Handle.dispose 可选——均不改运行时逻辑。
- 对拍与三席交付为 lead 独立二手证据；C 需在最终 HEAD 独立复跑 14 条判据并做自己的等价对拍。
- 下一波 V3 client 拆分（1996 行 → index/shell/capsule/locale/format/types + 5 面板）→ cutover → C 七维验收 → 用户签核。

W6_READY
