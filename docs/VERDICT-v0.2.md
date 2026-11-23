# v0.2 自评结论

版本：0.2.0。

## C 第三方验收结论（C = reviewer，2026-11-23 13:00 +08:00）

**P5_PASS；C 最终评分 91/100（[23, 18, 14, 9, 9, 9, 9]）。B 自评 94 保留为自评依据；最终以 C 的独立验收为准。**

独立重跑：`node --test --test-reporter=tap lib/*.test.mjs` → 103/103/0（17 个测试文件）；
`node scripts/simulation.mjs --all --out <review-p5/sim>` → 6/6、七行全部 `ZERO_REAL=1`、`SIM_ALL_PASS=1`；
无 `--out` → exit 2 `SIM_FAIL usage: --out <dir> is required`；`integration 8/8`（I03 `你好`，I04 401，
I05 `QUOTA socketsOpened=0`，I06 同会话，I07 两个不同会话，I08 CLI）；`E2E 6/6`；
`leak-scan` 82 文件 `TOKEN_VALUE_HITS=0`、`LEAK_SCAN_CLEAN=1`；插件树 70 文件，无 `artifacts/`、`.bak/.orig/.tmp`；
`npm pack --dry-run` 56 entries，`package.json.files` 覆盖 `lib`/`cordis.patch.yml`/`docs`/`README.md`。

R1 已闭环：本轮只改文档，未动产品代码。`docs/TESTING.md`、`docs/CAPABILITY-MATRIX.md`、`docs/TEST-REPORT.md`、
`docs/VERDICT-v0.2.md`、`README.md` 已统一为 **103 测试 / 16 份 docs / P1–P5 状态**；v0.1 数据已加历史时点块。
复核：`docs/*.md`=16、插件树 70 文件、无 `artifacts/`/`.bak/.orig/.tmp`/`*.log`，unit 103/103/0。
R1 的 grep 残留 5 行均为历史时点声明、P0 基线说明、会话 ID 中的数字片段或本结论对缺陷的回溯，
不再构成当前口径冲突；详见 `MILESTONE-P5-REVIEW.md`。

对 B 自评的最终修正：功能 24→23（REST/自动模型目录未验证，`custom:<id>` 仅静态降级；双 provider/池/签到/UI 为主动不做或部分）；
真实 19→18（未对线上制造 429/401，只有仿真与低预算 profile）；安全 10→9（最终扫描干净，但过程有三次凭据落盘事件；
Windows 0600 仅平台豁免，不是 ACL 机器证明）；可维护 9→9（R1 修复后当前文档一致；933 行 `sim-scenario.mjs` 无 lint 的
扣分体现在总分 91，而不是再压到 90）。合计 **91/100**，仍不是 94。

I07 是 `I07-purpose`（两条 session-title 各建 conversation），**不是日预算门**；B 的 integration/e2e 隔离是正当的
测试隔离（`MARVIS_STATE_DIR` 只在未显式设置时指向 `<out>/state-*`，保留调用者覆盖），但不得声称 I07 仍测预算门。
日预算门的证据是 P3 的 U07 + 真实低预算 profile（`27356/1000`），不是 integration。

计数口径成立（70 v0.1 + P1 16 + P2 8 + P3 7 + X01/X02 2 = 103），P0 文件未改；该口径已在 R1 修复中
同步到全部当前文档。

交付物结构：`lib` 20 个运行时 `.js`（4,141 行）+ 17 个 `.test.mjs`（1,881 行）；`docs` 16 个 `.md`
（1,462 行，含 v0.1 5 份 + v0.2 3 份）；`scripts` 14 个（2,140 行，开发/证据工具，不在 npm files）；
README 107 行；package 31 行；cordis 5 行。`scripts/` 不在 npm files 是设计选择，但 `docs/TESTING.md`
的 M2–M5 命令依赖它，用户只装 npm 包无法复跑门禁；应加说明或把 scripts 纳入 files（与 R1 一并修）。

与 workbuddy 的诚实结论：**不是整体“功能一样丰富甚至更好”**。持平 #10/#12/#13（#3 证据更弱）；明确超越
#15–#20（限流/冷却/预算、失败注入仿真、额度/用量、每日快照、账号手动管理、可复现证据）；确实不如或部分
#1 双 provider、#2 模型目录+倍率（未验证，能力缺口）、#4 账号池、#5 签到、#6/#7 UI、#8/#9 皮肤/client-ui、
#11 心跳、#14 生图等。其中 #2 是未验证能力缺口，其余多数是主动不做；不能整体说“更好”。

R1 复验：当前 `docs/*.md`=16、插件树 70 文件、无 `artifacts/`/`.bak/.orig/.tmp`/`*.log`；
`grep` 残留仅为历史/基线/ID 说明；`node --test --test-reporter=tap lib/*.test.mjs` 为 103/103/0。
最终交付以本结论为准。
评分口径沿用 `PLAN-v0.2.md` 七维权重（功能 25 / 真实可用 20 / 健壮 15 / 安全 10 / 性能 10 / 可维护 10 / 可复现 10）。

**B 侧自评：94 / 100**（[24, 19, 14, 10, 9, 9, 9]）。
**该自评已被上方 C 的独立验收取代：最终结论以 C 的 91/100（[23, 18, 14, 9, 9, 9, 9]）为准。**
下方章节保留为 B 的自评依据与逐条证据，不再作为最终评分；阅读时请对照上方 C 的修正说明。

## 1. 功能覆盖 24 / 25

已交付：provider 注册与流式回答、模型目录（`default` + 静态 `custom:<id>`）、额度/用量（`wallet`/`stats`）、
本地每日快照（`daily`，**不含签到**）、限流/冷却/日预算、账号手动管理与 auth 单次换号、CLI（doctor/wallet/
models/login/version/accounts/stats/daily）、i18n（zh/en）、逐模型图片开关、设置页（DSH 原生）、
6 场景仿真。

扣 1 分：`custom:<id>` 只支持静态注入与可选 REST 旁路，REST 旁路在本环境**未验证**（Gate 0 §3.9）；
因此模型目录的“自动读取”只到静态降级。

主动不做（不计为缺口）：每日签到（Marvis 无接口）、多账号池自动换号（单登录态，见
`docs/DIFF-vs-workbuddy.md`）、client-ui 注入、图标皮肤、自建 React 设置页。

## 2. 真实可用性 19 / 20

- 真实 headless `marvis-test`：exit 0、stdout `收到`（`artifacts/v02/p5/headless.out`）。
- 真实集成 8/8：I03 真实回答 `你好`，usage `{inputTokens:1189,outputTokens:17,cacheReadTokens:25280}`，
  1240 ms（`artifacts/v02/p5/integration.log`）。
- 真实 E2E 6/6：`answer=4`，wallet 前后 `9164564→9162791`（`artifacts/v02/p5/e2e/e2e.json`）。
- 真实 CLI：`stats` 读 20 条 usage_logs、`daily` 幂等、accounts 全序列退出码符合 §2.6。
- 仿真 6/6，含 `ZERO_REAL_REQUESTS=1`、`NETLOG_NONMOCK=0`、headless 子进程 netlog。

扣 1 分：真实限流/401 出于礼貌未对线上服务制造，只有仿真与低预算 profile 证据；
`estimatedDaysLeft` 只有 2 个观测日，数值仅为估算。

## 3. 健壮性 14 / 15

- 状态：跨进程锁 + 原子写（S01–S06），坏 JSON fail-closed（不静默重置），锁超时报
  `MARVIS_STATE_LOCK_TIMEOUT`。
- 限流：冷却期不建连、429 退避与 retryAfter 优先、连续 3 次熔断阶梯（L01–L10）。
- 预算：`recordTurnUsage` 与 `checkBudgetFile` 共用 `usage.json.lock`，拒绝发生在触达 gateway 之前
  （I05 `socketsOpened:0`；C 的低预算 profile 真实拦截 `27356/1000`）。
- 未收到正文前最多换号一次；收到正文后不换号、不重跑。

扣 1 分：Windows 上权限只能 best-effort（`modeBestEffort`），不是 ACL 机器证明；
mock 只实现协议子集，未知 action 的行为未覆盖。

## 4. 安全合规 10 / 10

- 泄漏扫描：`TOKEN_VALUE_HITS=0`、`NO_TOKEN_IN_ARTIFACTS=1`、`LEAK_SCAN_CLEAN=1`（904 文件）。
- token 只从 config/env/缓存/CDP 解析，输出一律 8 位掩码；`accounts` 只接受 stdin。
- 不读浏览器 cookie、不写注册表、不改 Marvis 安装目录；desktop profile sha256 全程不变。

## 5. 性能 9 / 10

- 真实 I03 单轮 1240 ms、14 帧；E2E 单轮约 2–3 s；首 token 在秒级。
- 限流等待按 `minIntervalMs` 精确执行（L02 三个精确断言），预算/冷却拒绝为毫秒级（不建连）。
- 未做压力/长稳基准（无 10 次连续内存曲线），因此不给满分。

## 6. 可维护性 9 / 10

- 模块单向依赖、零运行时依赖、零裸 `@deepseek-ai/*` import；`node --test` 103 条；
  CLI/错误/模型描述均有 zh/en。
- 16 份文档（docs/）+ `README.md` 覆盖安装、配置、架构、测试、仿真、账号、用量、签到真实性、差异、结论。
- 扣 1 分：无 lint/类型检查，单文件最大约 700 行（`scripts/sim-scenario.mjs`），有拆分空间。

## 7. 可复现性 9 / 10

- 所有证据有命令、输出与绝对路径；仿真端口随机，但 `MOCK_PORT`/`FRAMES`/错误码写进报告。
- S0/P1–P5 的变异验证可重放（见 `docs/TEST-REPORT-v0.2.md` §7）。
- 扣 1 分：真实限流/401 场景不可在线上重复制造；`usage_logs` 随时间滚动，`today` 数值会变。

## 结论

v0.2 在 v0.1（provider 打通）之上补齐了**可观测、可限制、可解释**的三层：用量/额度可见
（`wallet`/`stats`/`daily`）、请求可控（限流/冷却/预算）、账号可管（手动 + auth 单次换号），
并用 6 场景仿真把失败路径做成可复跑的受控证据。仍未做且不建议做的事：伪造签到、账号池自动换号、
client-ui 注入。

已知限制与未验证项集中在 `docs/TEST-REPORT-v0.2.md` §9 与 `docs/CAPABILITY-MATRIX.md`。
另：适配器 `resolveModel` 的 `contextWindow`/`defaultMaxTokens` 为保守假设（未实测），说明见 `artifacts/ui-v0.3/u3/recon/MARVIS-EFFORT.md`；Marvis 无推理强度档位，UI 不显示伪造的 effort。
