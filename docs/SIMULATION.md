# 仿真与失败注入（P4）

本文件说明 `scripts/simulation.mjs` 如何在不碰真实 Marvis gateway 的前提下，证明
v0.2 的限流、冷却、预算、无账号、auth 换号与正常链路都真的接在请求路径上。

## 1. 结构

```
scripts/simulation.mjs       # 编排：--all 时每个场景一个子进程
scripts/sim-scenario.mjs     # 单个场景：mock gateway + net-guard + 真实插件模块
```

每个场景都是**独立进程**（`--all` 用 `spawn` 起子进程），并拿到独立的
`MARVIS_STATE_DIR`（`<out>/state-<scenario>`，启动前清空）。因此 limiter 的冷却、
`accounts.json`、`usage.json` 不会在场景之间串味。

### net-guard 拦的是插件本体

`sim-scenario.mjs` 在任何插件 import **之前**替换 `globalThis.fetch` 与
`globalThis.WebSocket`，然后才动态 `import('../lib/adapter.js')`。插件调用
`checkHealth`、`Gateway.connect`、`agent.run` 时走的都是被替换的入口，所以：

- 允许：`127.0.0.1:<mockPort>`（本场景 mock）与阴性对照的关闭端口；
- 拒绝并记录：其它一切地址（含 `127.0.0.1:10123`）。

这不是"脚本里 if 一下跳过真实调用"——插件自己的 transport 被拦截，报告里的
`net.entries` 就是插件真实发起的 fetch/WS 清单。

### 阴性对照

每个场景在导入插件后立刻对关闭端口发一次请求。guard 必须看到这条 `fetch` 记录并
拿到 `ECONNREFUSED`，之后才把它从"非 mock"统计中剔除。没有这条对照，
`NETLOG_NONMOCK=0` 可能只是 guard 什么都没记。

> 实现细节：Node 的 fetch 把端口 1 列为禁止的 "bad port"（报 `bad port` 而不是
> `ECONNREFUSED`），所以对照端口用 `65534`。这仍然是"一个本机关闭端口"，
> 只是能观察到真实连接拒绝。

### headless 的 guard 装在子进程里

进程内的 guard 看不到 `spawn` 出去的 DSH 子进程的 socket。所以 headless 场景把
`scripts/sim-child-guard.mjs` 通过
`NODE_OPTIONS=--import=file:///.../sim-child-guard.mjs` **预加载进子进程**
（Electron-as-node 会照常处理该选项），只让 `MARVIS_GATEWAY_PORT` 指向的 mock 端口
成为 normal 流量，其它目标单独计数；子进程退出时把 netlog 写到
`<out>/headless-child-netlog.json`。`headless.json` 的 `zeroRealRequests` 直接取自
这份子进程 netlog，而不是父进程的空 netlog。

实测该文件记录了 3 条请求（`fetch /health`、两条 `ws /?token=`），全部命中 mock 端口，
`nonMock=0`、`touched10123=false`。`headless.json` 的 `net` 也直接取自这份子进程
netlog（`net.source='child-netlog'`、`net.total/mock` 与 `childNetlog` 一致）；父进程
的阴性对照单独放在 `parentControl{count,entries}`，不混进 `net`。若 guard 未能预加载，
`zeroReal` 为 `null`，`ZERO_REAL` 显示 `NA` 且场景判 FAIL——不会退化成“父进程没看见
所以算零”。

## 2. 六个场景与注入层

| 场景 | 注入层 | 注入内容 | 期望（Marvis 码 → DSH 码） | 关键断言 |
|---|---|---|---|---|
| `rate-limited` | wire（mock ack） | 前 2 次 `agent.run` 回 `ok:false, error.code=RATE_LIMITED`，第 3 次成功 | `MARVIS_RATE_LIMITED` → `RATE_LIMIT` | 3 次尝试、前两次失败第三次 `你好`、相邻 `agent.run` 间隔 ≥1500ms 且递增 |
| `cooldown` | wire + state | 每次 `agent.run` 都 429；冷却计数由插件 limiter 写 `limiter.json` | `MARVIS_COOLDOWN` → `RATE_LIMIT`（不可重试） | 前 3 次 429 后第 4 次在 `acquire` 阶段被拒：`agentRun=3`、`wsConnections=3`、0 帧 |
| `budget` | state | 预置 `usage.json.budget.usedTokens=5 > budgetDailyTokens=1` | `MARVIS_BUDGET_EXCEEDED` → `QUOTA` | `agentRun=0`、`healthTokens=0`、`wsConnections=0`（触达 gateway 前拒绝） |
| `no-account` | state | `accounts.json` 唯一账号 `benchedUntil` 在未来 | `MARVIS_NO_ACCOUNT` → `INVALID_CREDENTIAL` | `agentRun=0`、`healthTokens=0` |
| `auth-failover` | wire + state | 活动账号坏 token（mock `/health` 401），第二账号好 token | 成功，无错误 | `healthTokens=[bad,good]`、`agentRun=1`、活动账号切到 good、坏账号 `lastError=AUTH`/`lastOkAt=null`/已 bench |
| `normal` | 无（快乐路径） | — | 无 | 帧序完整、`FRAMES=6`、usage 归一形状 `{inputTokens:24113,outputTokens:16,cacheReadTokens:2368}` |
| `headless` | process | 真实 DSH headless + 一次性 `marvis-sim` profile，经 `MARVIS_GATEWAY_*` 指向 mock | 无 | 退出 0、stdout `你好`、mock 收到 `agent.run` 与 ≥6 帧 |

每个场景的 JSON 报告里都有 `injection` 字段，写明注入发生在 wire / state / process
哪一层；`checks` 是逐条布尔断言，`allPass` 要求全部为真且 `zeroReal`。

## 3. 运行

```bash
cd "H:/DeepSeek Harness/plugins/dsh-connect-marvis"
node scripts/simulation.mjs --all \
  --out "H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/v02/sim"
```

成功输出（真实一次运行的形态）：

```text
rate-limited MOCK_PORT=8125 FRAMES=6 EXPECTED_ERROR=MARVIS_RATE_LIMITED ACTUAL_ERROR=MARVIS_RATE_LIMITED ZERO_REAL=1 PASS=1
cooldown MOCK_PORT=2436 FRAMES=0 EXPECTED_ERROR=MARVIS_COOLDOWN ACTUAL_ERROR=MARVIS_COOLDOWN ZERO_REAL=1 PASS=1
budget MOCK_PORT=2442 FRAMES=0 EXPECTED_ERROR=MARVIS_BUDGET_EXCEEDED ACTUAL_ERROR=MARVIS_BUDGET_EXCEEDED ZERO_REAL=1 PASS=1
no-account MOCK_PORT=2444 FRAMES=0 EXPECTED_ERROR=MARVIS_NO_ACCOUNT ACTUAL_ERROR=MARVIS_NO_ACCOUNT ZERO_REAL=1 PASS=1
auth-failover MOCK_PORT=2446 FRAMES=6 EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
normal MOCK_PORT=2450 FRAMES=6 EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
headless MOCK_PORT=2454 FRAMES=6 EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
SIM_PASS 6/6
ZERO_REAL_REQUESTS=1
NETLOG_NONMOCK=0
HEADLESS_ANSWER=你好
SIM_ALL_PASS=1
```

单场景：`node scripts/simulation.mjs --scenario cooldown --out <dir>`。

产物（`<out>` 下）：

- `<scenario>.json`：断言、netlog、mock 帧与 ack、注入层、usage、`allPass`
- `simulation-summary.json`：本次 `--all` 的子进程退出码、耗时、全量输出
- `sim-all.log`：终端摘要
- `headless-child-netlog.json`：headless 子进程自身 guard 的 netlog（`zeroRealRequests` 的证据）
- `state-<scenario>/`：limiter/accounts/usage 状态文件（用于核对冷却、预算、换号）

## 4. 诚实边界

1. **headless 的零真实请求来自子进程自身**。父进程的 guard 看不见子进程，所以
   `scripts/sim-child-guard.mjs` 被 `--import` 预加载进 DSH 子进程，由它记录并断言
   `nonMock=0`；证据是 `<out>/headless-child-netlog.json`。如果预加载失败，该场景的
   `zeroReal` 为 `null`（显示 `ZERO_REAL=NA`，判 FAIL），绝不会用父进程的空 guard
   冒充零。
2. **mock 只实现本项目用到的协议子集**：`/health`、`/?token=` 握手、`agent.run`、
   `conversations.create`、`token.wallet`、`gateway.connected`、6 类 AG-UI 帧。
   字段刻意保持真实 gateway 的字符串形态（`token_usage`、wallet），避免解析器
   只在数字上通过。
3. **六场景都不发真实 LLM 对话**：`TOKEN` 是 `mock-token-*`，端口是随机 mock 端口，
   真实 `127.0.0.1:10123` 在 guard 下不可达。
4. `rate-limited` 的 3 次调用由脚本模拟 DSH 的重试节奏（失败 → 再 `stream()`），
   报告里同样标注了这一点；它证明的是插件对 `RATE_LIMITED` 的映射与 limiter 记账，
   不是 DSH 内部重试器本身。
