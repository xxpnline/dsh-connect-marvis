# 与 dsh-connect-workbuddy 的能力对照

对照对象：本机安装的 `dsh-connect-workbuddy@5.31.2`
（`C:/Users/NORMAN/.dsh/profiles/desktop/node_modules/dsh-connect-workbuddy`，README 147129 字节、
`dsh.client.inject` 4 个 UI 包、`peerDependencies` 14 项、`dependencies` 1 项、含 `bin`）。本插件是**双 provider（gateway + cloud）、零运行时依赖、有客户端 UI**
（设置页五面板 + 输入框胶囊，范围仅 gateway provider，见 `CAPABILITIES-v0.7.md` N8）的 Marvis 接入，
边界在 Gate 0 冻结（SPEC 的 12 条 MUST / 6 条 SHOULD / 主动不做）。

> 本文件初稿写于 v0.5（单 provider 时代）。v0.6 增加客户端 UI、v0.7 增加 `marvis-cloud` 后，
> 下表逐行更新过，但**头部这三句直到 R9 才改**——记录在此以免读者以为是同步维护的。

判定口径：**持平** = 同一能力面且本插件达到同等可用性；**超越** = 本插件在某一面做得更实（更少假设、
更多真实运行证据）；**主动不做** = 决策明确、有具体理由，不是遗漏；**未验证** = 协议/上游没有证据，
插件不猜。

| # | 能力面 | workbuddy 的做法 | 本插件 | 判定与理由 |
| --- | --- | --- | --- | --- |
| 1 | 双 provider 注册 | `workbuddy`（国内）+ `workbuddy-global`（国际）两个 provider 并行，按区域登录态列模型 | 只注册 `marvis` 一个 provider | **主动不做**。本机 Marvis 是单一产品、单一登录态，没有第二个区域/网关；注册一个没有模型、点了就失败的 provider 只会污染模型选择器。 |
| 2 | 模型目录 + 积分倍率自动读取 | 每次刷新读上游目录，模型名内嵌倍率（`GLM-5.3 · x0.79`），活动价即时生效 | `default`（省心组合）恒在；`customModels` 静态注入 `custom:<id>`；**倍率未读取** | **未验证 / 部分**。实测协议里只有 `token.wallet` 的总额，没有逐模型倍率；REST 旁路（`yybadaccess.3g.qq.com` + `marvis_list_custom_llm_provider`）需要额外登录态，Gate 0 标为未验证。失败时只保留 `default`，不报错（MUST 6）。 |
| 3 | 逐模型图片开关 | 按核验表（厂商文档 13 条 + 上游自述 2 条）自动勾选，可手动覆盖 | `imageInput` 全局开关 + `customModels[].imageInput` 逐模型覆盖（U56） | **持平（证据更弱）**。机制等价；本插件没有多模态核验表，未知形状的 attachments 直接丢弃而不是猜测。 |
| 4 | 多账号切换 + 账号池自动换号 | 发现本机多账号，勾选入池，失败自动换号，池内排序 | 无账号池；凭据按 config → `MARVIS_GATEWAY_TOKEN` → 缓存 → CDP 四级解析 | **主动不做**，理由见下节「为什么不做多账号池」。 |
| 5 | 每日签到 | 手动一键签到 + 默认关闭的自动签到；企业版席位不显示 | 无签到 | **主动不做**。`FACTS.md` 实测的 gateway 方法表里没有签到接口（有 `token.wallet`、`feature.get`，无 checkin）；没有接口就不伪造按钮点击。 |
| 6 | 积分概览 UI | 设置卡 + 输入框胶囊 + Web 状态页（client-ui） | `dsh-connect-marvis wallet [--json]` + 请求前额度护栏（`QUOTA`，建 socket 之前） | **部分**。三处里做到两处（CLI + 工具侧护栏，MUST 7 要求 ≥2）；没有卡片，因为不注入 client-ui。 |
| 7 | 设置页 | 自建 React 设置页（国内/国际 tab、账号/模型/能力/诊断四栏、草稿保存） | DSH 原生 provider 设置页（`registerConfigurableProviders` + `Config` schema，13 项，含 `quotaGuard`/`customModels`） | **部分**。用宿主原生设置，不重复造 UI（SPEC 主动不做「自建 React 设置页」）；每一项都有默认值且无 token 不崩（MUST 8）。 |
| 8 | 图标皮肤 | 三种图标皮肤，随主题文字颜色切换 | 无图标 | **主动不做**，与 #9 同因。 |
| 9 | client-ui 注入 | `dsh.client.inject` 4 个 UI 包，`lib/client.js` 构建产物 | 无 `dsh.client`，零运行时依赖 | **主动不做**。Gate 0 冻结零裸 import / 零依赖；注入 UI 包会引入版本耦合与构建链，超出「把 Marvis 接成 provider」的目标。 |
| 10 | 中英 locale | `locale/` 目录 + settings `locale.preference` | `lib/i18n.js`：zh-CN/en，`--lang` > config `locale` > settings `locale.preference` > `Intl` | **持平**。文本面（CLI/错误/模型名）双语；没有 UI 文案要翻。 |
| 11 | 宿主心跳 | 进程心跳（`Get-Process` 的 StartTime），清理由写入者负责 | 每个请求前 `GET /health`（10 s 超时）作为存活/就绪心跳，不 spawn 进程、不写锁文件 | **部分**。本插件不管理子进程，没有需要清理的 PID 文件；`doctor` 把 `agentReady` 直接暴露。 |
| 12 | CLI bin | `dsh-connect-workbuddy`（CodeBuddy CLI 路线、设备身份 env） | `dsh-connect-marvis`：`doctor`/`wallet`/`models`/`login`/`version`，`--json`、`--lang`、退出码 0/1/2 | **持平**。命令集按 SPEC MUST 9 固定；不同域（WorkBuddy 走 CLI 路线，Marvis 走 gateway）。 |
| 13 | 隐私 / 会话文档 | `docs/PRIVACY.md`、`ROUTE-B-SESSION-ID.md`、`STABLE-KEY-SEMANTICS.md` | README「安全边界」+ `docs/ARCHITECTURE.md`（帧/会话）+ `docs/CONFIG.md`（缓存与权限）+ 本文件 | **持平**。8 位掩码、无 cookie/注册表/安装目录写入；会话复用按 `sessionId` 映射 `conversation_id`。 |
| 14 | 生图 / busy 探针 / 活动徽标 / 企业版席位 / 设备身份 | 多项额外能力 | 无 | **主动不做**。都依赖未验证的上游写接口或 client-ui；本插件的范围是 LLM provider。 |

## 为什么不做多账号池

1. **单登录态**：Marvis 桌面端一次只登录一个账号。gateway 服务端口来自页面里的
   `window.marvis.getServicePorts()`，返回的是**当前会话**唯一的 `{host, port, token}`；
   `token.wallet` 的应答里也只有一个 `openid`。协议没有「列举账号」「切换账号」的方法。
2. **切换只能动登录态**：换账号意味着让 Marvis 重新登录。能做到的路径是驱动它的登录 UI 或读取
   它的凭据/浏览器 cookie —— 这正是 SPEC MUST 11 与 Gate 0 权限边界禁止的（不读 cookie、不改
   Marvis 安装目录）。即使做了，也是「替用户操作账号」，不是插件该有的能力。
3. **不能用 token 列表伪装成账号池**：不同 Marvis 实例（不同机器/端口）确实可以各有一个 token，
   但这属于「多实例」而不是「多账号」；本插件已支持用 `gatewayHost`/`gatewayPort` 指向另一个实例，
   并在 `docs/CONFIG.md` 说明。把多个 token 轮询重试会掩盖 401 的真实原因（登录过期），
   反而降低可诊断性。

因此多账号池是**主动不做**（与 SPEC「多账号池」条目一致），而不是能力缺口。

## 对照对象 README 声明、本插件明确不做的清单

每日签到与福利领取、账号池/自动换号、积分倍率与活动徽标、busy 探针、生图、CodeBuddy CLI 路线、
企业版席位判定、自建设置页、图标皮肤、client-ui 注入、设备身份环境变量、远端服务器凭据搬运。

## 本插件的差异化实现（只陈述本插件事实）

以下只列本插件自己的实现与证据；对照对象是否具备这些特性未逐项验证，因此本节不做「对方没有」的断言。

- **零运行时依赖、零裸 `@deepseek-ai/*` import**：整包只有 `node:` 内置 + 全局 `fetch`/`WebSocket`，
  可在 0.2.2-rc.5 的 asar 运行时里直接加载（S0 预演与真实 headless 都验证过）。
- **真实的错误分类**：14 个稳定错误码；401/建连失败/ack 超时是鉴权判据，1005 归 `MARVIS_AUTH`，
  其余关闭码归 `MARVIS_TRANSPORT`（U66–U69）；本插件把「没回答」明确判为 `EMPTY_RESPONSE`，不静默成功。
- **建 socket 之前的额度护栏**：`QUOTA` 时 `socketsOpened=0`（I05），不会先花一次请求再发现余额不足。
- **协议证据链**：Gate 0 的 12 帧键矩阵、S0 预演、真实 E2E 与独立复跑都在
  `.dsh-tmp/marvis-plan/artifacts/` 里可追溯。
