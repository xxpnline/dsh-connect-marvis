# 验收结论

> **历史时点**：本文件是 **v0.1.0** 的验收结论，其中的单元测试数（`101`，实为 v0.1 的 `70` 加 v0.2 P1–P3
> 追加后的时点值）、文档份数与评分均为**当时状态**，不代表 `0.2.0` 现状。
> `0.2.0` 的现行结论见 [`VERDICT-v0.2.md`](VERDICT-v0.2.md)（unit `103`、docs 16 份、C 终评 91/100）。

范围：DSH 0.2.2-rc.5 上的 `dsh-connect-marvis@0.1.0`（provider `marvis`）。
判定依据：SPEC 的 12 条 MUST / 6 条 SHOULD / 主动不做，PLAN 的 M0–M5 与七维权重，Gate 0 冻结的契约，
以及 `docs/TEST-REPORT.md` 中的真实运行记录。

## 12 条 MUST

| # | 结论 | 关键证据 | 备注 |
| --- | --- | --- | --- |
| 1 | 通过 | `artifacts/m1/m1.log`（add exit 0、dump ≥2、headless `MARVIS_NOT_IMPLEMENTED`）；E01/E04 | bundle 三件套齐全，安装/卸载幂等 |
| 2 | 通过 | `lib/index.js` 三个 handle + `ctx.effect(() => disposeAll)`；`lib/index.test.mjs` U57–U59 断言三个 disposer 均被调用；E02 | 卸载不再只移除 bundle，运行时注册也被释放 |
| 3 | 通过 | I03：14 帧、`你好`、`TEXT_MESSAGE_END.rawEvent.token_usage` → `input=9073/cache=17408/out=17`；U07/U40 | reasoning 默认不入正文，`showReasoning` 才单独成块 |
| 4 | 通过 | 14 个错误码（`lib/errors.js`）；I04（假 token → `MARVIS_AUTH` 401，3 ms）、I05（`QUOTA`，`socketsOpened=0`）、U66–U69（1005→AUTH，其余关闭码→TRANSPORT） | 鉴权判据 = HTTP 401 / 建连失败 / ack 超时；关闭码 1005 兜底 |
| 5 | 通过 | U60–U63（mask / config > env > cache > CDP）、8 位掩码 `fb18396d****(36)`、token 缓存 0600；全仓 UUID 扫描 0 | 日志/JSON 无明文 token；不读 cookie / 不写注册表 |
| 6 | 部分达成（静态 fallback 全绿；REST 未验证） | `models.js`：`default` 恒在；`customModels` 静态注入；失败不抛错；U46、M3 `models` | 可读 REST 时并入 `custom:<id>` 的路径标为未验证（D14） |
| 7 | 通过（三处中两处） | CLI `wallet --json`（M3）+ 请求前 `assertQuota`（I05 `socketsOpened=0`）；60 s 挡板：第二次调用 `cached:true` 且 `requestId` 相同 | 没有卡片 UI（无 client-ui 注入） |
| 8 | 通过 | `Config` 13 项默认值；无 token 启动不崩（M3 `wallet` 仍能报错退出）；DSH 原生 provider 设置页由 `registerConfigurableProviders` 提供 | 参数校验走 Standard Schema（D3） |
| 9 | 通过 | `doctor`/`wallet`/`models`/`version`/`login` 退出 0，`badcmd` 退出 1；`--json`、`--lang zh\|en`、`timeout 20` 包裹 | 退出码 0 成功 / 1 运行错误 / 2 用法错误 |
| 10 | 通过 | i18n 单测 + 真实 CLI：`zh`、`en`、`auto`（跟随 settings `locale.preference` → `Intl`） | 不依赖不存在的 `DSH_LOCALE`（D5） |
| 11 | 通过 | `artifacts/leak-check.log` 植入-检出（1 → 0）；全 artifacts 非零 UUID = 0；desktop 两文件 sha256 未变；无 Marvis 安装目录写入 | 掩码 `fb18396d****(36)` 在文档/日志统一 |
| 12 | 通过 | 单测 70/70、集成 8/8、E2E 6/6、真实 headless `收到`；证据落 `artifacts/m2`–`m6-fix` | E2E 用幂等 `marvis-e2e`，可重复执行 |

结论：11 条 MUST 全绿 + MUST 6 部分达成（静态 fallback 已实现并通过；可读 REST 的 `custom:<id>` 分支未验证，见 D14）。对外只按「11 条全绿 + 1 条部分达成」表述。

## 6 条 SHOULD

| SHOULD | 状态 | 说明 |
| --- | --- | --- |
| 会话复用（同 sessionId） | 已实现 | I06：两次调用共用一个 `conversation_id`；`purpose` 请求不复用（I07） |
| 展平带角色标记 / 工具降级 / 超长截断 | 已实现 | `flatten.js`；48000 字节从最旧截断 + `[历史已截断]`（U52 实测） |
| 重连退避（RUN_ERROR 不重试） | 已实现 | `RUN_ERROR` 直接上抛并清会话映射；`maxRetries` 默认 1 |
| 额度护栏 | 已实现 | `quotaGuard.minAvail` 默认 1000；`QUOTA` 在建立 socket 之前（I05） |
| 只读状态路由 | 已实现 | `doctor`/`wallet`/`models` 只读，不写账号状态 |
| 图片 attachments | 已实现（协议部分未验证） | `imageInput` 逐模型开关；未知 shape 丢弃（不猜字段） |

## 七维自评

| 维度 | 权重 | 自评 | 依据 |
| --- | ---: | ---: | --- |
| 功能覆盖 | 25 | 24 | 12 MUST 全达标；REST 模型目录为未验证分支 |
| 真实可用 | 20 | 19 | 单测/集成/E2E/真实 headless/独立复跑均为真运行，无桩 |
| 健壮性 | 15 | 14 | 14 错误码、超时、abort、额度护栏、注册释放、1005 分支；帧归属过滤有单测 |
| 安全合规 | 10 | 10 | 0 token/cookie/openid 泄漏；desktop 未变；0 依赖、0 裸 import |
| 性能 | 10 | 9 | 首字 1.1–1.4 s，总 1.1–1.5 s，14 帧；未做 10 次内存曲线（见 TEST-REPORT） |
| 可维护性 | 10 | 9 | 单文件 ≤500 行、JSDoc、i18n、5+ 份文档、101 单测（v0.1 70 + P1 16 + P2 8 + P3 7）；无 lint 配置 |
| 可复现性 | 10 | 9 | 全部脚本可复跑；E2E 会重建 `marvis-e2e`；需要本机 Marvis 登录态 |

## 与 workbuddy 的对照（摘要）

完整逐项表见 [DIFF-vs-workbuddy.md](DIFF-vs-workbuddy.md)。一句话：workbuddy 是**双 provider + 账号池 +
积分 UI** 的重型客户端插件；本插件是**单 provider、零依赖、无 UI** 的 Marvis 接入，优势在协议证据链、
错误分类与安全边界。多账号池、签到、图标皮肤、client-ui 注入为**主动不做**，原因逐项写在对照表
（账号池的具体理由：Marvis 单登录态 + 协议无列举/切换账号接口，切换只能驱动登录 UI 或读凭据，
触碰 MUST 11）。

## 已知限制（不是缺陷）

1. 本机 Marvis 未登录 / gateway 未启动时只能得到 `MARVIS_AUTH` / `MARVIS_UNREACHABLE`，插件不会替你登录。
2. 逐模型积分倍率、REST 自定义模型目录、图片帧形状：协议未验证，插件不猜（D14）。
3. 没有客户端 UI：额度概览在 CLI 与护栏处，不在 DSH 界面。
4. E2E 依赖本机已登录的 Marvis；CI 里只能跑到安装/卸载与单测。
5. `dsh plugin add` 在裸 `bin.js` 路径下需要 PATH 上有 pnpm（README/INSTALL 提供 shim）。

## 结论

交付级。R1（注册释放）、R2（1005 分类 + 三处文档统一）、R3（补 `VERDICT.md` / `DIFF-vs-workbuddy.md` /
`TEST-REPORT.md`、修正 14 个错误码与字号）均已落实并在 `docs/TEST-REPORT.md` 记录复跑输出；
`docs/CAPABILITY-MATRIX.md` 的证据不再用「remove 后 dump=0」冒充注册释放。
