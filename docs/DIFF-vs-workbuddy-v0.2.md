# v0.2 与 dsh-connect-workbuddy 的能力对照

对照对象：本机安装的 `dsh-connect-workbuddy@5.25.2`
（`C:/Users/NORMAN/.dsh/profiles/desktop/node_modules/dsh-connect-workbuddy`，README 147129 字节、
`dsh.client.inject` 4 个 UI 包、`peerDependencies` 14 项、`dependencies` 1 项、含 `bin`）。
本插件：`dsh-connect-marvis@0.2.0`，单 provider、零依赖、无客户端 UI。

判定只用四个词：**持平**（同一能力面且达到同等可用性）、**超越**（本插件做得更实：更少假设、
更多真实运行证据）、**主动不做**（决策明确、有理由）、**未验证对照**（对方是否具备未逐项核实，
不作断言）。v0.1 的对照表见 `docs/DIFF-vs-workbuddy.md`，本文件只做 v0.2 增量与全部能力面的收口。

## 1. 能力表

| # | 能力面 | workbuddy 5.25.2 | 本插件 0.2.0 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | 双 provider 注册 | `workbuddy` + `workbuddy-global` 两个 provider | 只注册 `marvis` | **主动不做**：本机 Marvis 单一产品/单一登录态，没有第二个区域网关；注册空 provider 只会污染模型选择器。 |
| 2 | 模型目录 + 积分倍率 | 读上游目录，模型名内嵌倍率 | `default` 恒在；`customModels` 静态注入 `custom:<id>`；倍率未读取 | **未验证对照 / 部分**：协议里只有 `token.wallet` 总额，无逐模型倍率；REST 旁路需要额外登录态，Gate 0 标未验证。 |
| 3 | 逐模型图片开关 | 核验表自动勾选 + 手动覆盖 | `imageInput` 全局 + `customModels[].imageInput` 逐模型覆盖（U56） | **持平（证据更弱）**：没有多模态核验表，未知形状 attachments 直接丢弃。 |
| 4 | 多账号切换 + 账号池 | 发现本机多账号、勾选入池、失败自动换号 | 手动 `accounts add/list/use/remove/test`；auth 失败**只切一次**并 bench 30 min；无池、无自动轮换 | **部分**（v0.2 新增）：见 §2，池仍主动不做。 |
| 5 | 每日签到 | 手动/自动签到 | 无签到 | **主动不做**：`token.checkin`/`token.signin`/`user.checkin` 实测均 `invalid_action`；31 个 action 中 `hasCheckin=false`。`daily` 只写本地快照，`checkin.supported=false`。 |
| 6 | 积分概览 UI | 设置卡 + 输入框胶囊 + Web 状态页 | `wallet` / `stats --json --days 7` + 请求前额度护栏；无卡片 | **部分**：CLI + 护栏两处（MUST 7 ≥2），不注入 client-ui。 |
| 7 | 设置页 | 自建 React 设置页（多 tab） | DSH 原生 provider 设置页（`registerConfigurableProviders` + Config schema） | **部分**：用宿主原生设置，不重复造 UI。 |
| 8 | 图标皮肤 | 三种皮肤随主题切换 | 无 | **主动不做**（同 #9）。 |
| 9 | client-ui 注入 | 4 个 UI 包 | 无 `dsh.client`、零依赖 | **主动不做**：Gate 0 冻结零裸 import/零依赖；UI 注入带来版本耦合与构建链。 |
| 10 | 中英 locale | `locale/` + settings `locale.preference` | `--lang` > config `locale` > settings `locale.preference` > `Intl` | **持平**。 |
| 11 | 宿主心跳 | 进程心跳（StartTime），写入者清理 | 每请求前 `GET /health`（10 s）作存活/就绪心跳；无子进程/无 PID 文件 | **部分**：本插件不管理子进程；`doctor` 暴露 `agentReady`。 |
| 12 | CLI bin | `dsh-connect-workbuddy` | `dsh-connect-marvis`：doctor/wallet/models/login/version/accounts/stats/daily | **持平**（命令面不同；v0.2 新增 accounts/stats/daily 属本插件实现）。 |
| 13 | 隐私 / 会话文档 | `PRIVACY.md`、`ROUTE-B-SESSION-ID.md` 等 | README 安全边界 + ARCHITECTURE/CONFIG/ACCOUNTS/CHECKIN-REALITY + 本文件 | **持平**。 |
| 14 | 生图 / busy 探针 / 活动徽标 / 企业版席位 / 设备身份 | 多项 | 无 | **主动不做**：依赖未验证写接口或 client-ui，超出 LLM provider 范围。 |
| 15 | 限流 / 冷却 / 日预算 | **未验证对照** | 串行并发=1、最小间隔 1500 ms + 抖动、RPM 20、429 退避与 retryAfter、3 次熔断（60/300/900 s）、日预算 fail-closed；拒绝发生在建连前 | **超越（就本插件证据面）**：10 条单测 + 6 场景仿真 + 真实低预算 profile 拦截（`27356/1000`）。不声称对方没有。 |
| 16 | 失败注入仿真 | **未验证对照** | `simulation --all`：6 场景独立进程、mock gateway、net-guard 拦插件本体、每场景阴性对照、`ZERO_REAL_REQUESTS=1` | **超越（就本插件证据面）**：`docs/SIMULATION.md` 与 `artifacts/v02/sim*`。不声称对方没有。 |
| 17 | 额度 / 用量查询 | **未验证对照** | `wallet`（混合类型逐字段归一、丢 openid）、`stats`（today/last7/byAgentTag/observedDays/estimatedDaysLeft/remainingPct/source） | **超越（就本插件证据面）**：真实 20 条 usage_logs / 6 天。 |
| 18 | 每日快照 | **未验证对照** | `daily` 写 `~/.dsh/marvis/daily/<date>.json`，第二次 `created:false` 且 mtime 不变；`checkin.supported=false` | **超越（就本插件证据面）**：不伪造签到。 |
| 19 | 账号手动管理 | **未验证对照** | `accounts` 子命令 + 0600 best-effort + 掩码 + A01–A08；auth 单次换号、quota/429 不换号 | **超越（就本插件证据面）**：与 #4 的“池”区分。 |
| 20 | 可复现测试 | **未验证对照** | 103 单测、8 集成、6 E2E、6 仿真；P1–P5 变异验证 | **超越（就本插件证据面）**：`docs/TEST-REPORT-v0.2.md`。 |

## 2. 多账号：做到哪、为什么不做池

v0.2 做了**手动多账号**：`accounts add --label --host --port --token-stdin`（host 只允许
127.0.0.1/localhost）、`list`（掩码）、`use`、`remove --force`、`test`（health→wallet，失败只写
`lastError` 不写 `lastOkAt`）。auth 失败时**只切一次**、bench 30 min；quota 默认不切、429 永不切
（`failoverOnRateLimit` 在 normalize 恒 false）。

池（自动发现/排序/轮换）仍**主动不做**，理由不是“安全边界”四个字：

1. Marvis 桌面端一次只登录一个账号；`window.marvis.getServicePorts()` 返回**当前会话**唯一的
   `{host, port, token}`，`token.wallet` 只有一个 `openid`。协议没有“列举账号/切换账号”方法。
2. 换号只能让 Marvis 重新登录：驱动其登录 UI 或读取凭据/cookie，正是 MUST 11 与 Gate 0 权限边界
   禁止的。即使做了，也是“替用户操作账号”，不是插件能力。
3. 多个 token 轮询会掩盖 401 的真实原因（登录过期），降低可诊断性；不同实例的多 token 是
   “多实例”，已支持用 `gatewayHost`/`gatewayPort` 指向另一实例。

## 3. 本插件 v0.2 的差异化实现（只陈述本插件事实）

- 零运行时依赖、零裸 `@deepseek-ai/*` import，可在 DSH 0.2.2-rc.5 asar 运行时直接加载。
- 限流/冷却/预算三层护栏，拒绝发生在触达 gateway 之前（`socketsOpened:0`）。
- 6 场景仿真：net-guard 拦插件 `Gateway` 本体（import 前替换 fetch/WebSocket），每场景阴性对照，
  headless 子进程 netlog 判 `ZERO_REAL`。
- 额度/用量：`wallet` 混合类型归一、`stats` 三态 source（`usage_logs`/`wallet_delta`/`none`）、
  `estimatedDaysLeft` 观测不足 2 天返回 `null`。
- `daily` 幂等快照；**不伪造签到**。
- 状态文件：跨进程锁 + tmp/fsync/rename 原子写；Windows 报 `modeBestEffort:true` 并如实写进文档。

## 4. 明确不做的清单

每日签到与福利领取、账号池/自动换号、积分倍率与活动徽标、busy 探针、生图、CodeBuddy CLI 路线、
企业版席位判定、自建设置页、图标皮肤、client-ui 注入、设备身份环境变量、远端服务器凭据搬运。
