# v0.2 测试报告

范围：v0.2.0（P1–P5）。每条证据都标注 **真实** 或 **仿真**；两者不混写。

- **真实**：走真实 Marvis gateway（127.0.0.1:10123）或真实 DSH 进程。
- **仿真**：走 `scripts/sim-scenario.mjs` 的进程内 mock（RFC 6455 实现 + 假 host/port），只证明插件在受控 mock 下的行为，**不是端到端**。

环境：Windows 11，DSH 0.2.2-rc.5（Electron-as-node），Node v24.21.0（Electron）/ v26.3.0（PATH），
Marvis 1.60.3200.327。证据目录 `H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/v02/p5/`（下称 `$A`）。

## 1. 单元测试（真实：纯进程内逻辑）

命令：

```bash
node --test --test-reporter=tap lib/*.test.mjs
```

结果：`# tests 103 / # pass 103 / # fail 0`，`# cancelled 0 / # skipped 0`（`$A/unit.tap`）。

分模块：

| 模块 | 数量 | 覆盖 |
| --- | --- | --- |
| v0.1 基线（protocol/flatten/i18n/config/errors/stream-map/wallet/tokens/adapter/bin/index/gateway） | 70 | v0.1 冻结契约 |
| `lib/limiter.test.mjs` | 10 | L01–L10：并发、最小间隔+抖动、RPM、指数退避、retryAfter、熔断、冷却阶梯、冷却不建连、日预算、状态损坏/锁超时 |
| `lib/state-store.test.mjs` | 6 | S01–S06：跨进程锁+原子写、写序、坏 JSON fail-closed、锁超时、chmod best-effort、rename 失败 |
| `lib/accounts.test.mjs` | 8 | A01–A08：校验/白名单、脱敏、use、remove、test 失败只写 lastError、auth 只切一次、quota 不切、429 不切 |
| `lib/usage.test.mjs` | 7 | U01–U07：归一化、稀疏窗口、byAgentTag、记账、estimatedDaysLeft、daily 幂等、预算 fail-closed |
| `lib/scripts-args.test.mjs` | 2 | X01/X02：`--out` 缺失退 2，且不在插件目录产生 `artifacts/` |

P0 基线写的是 `# tests 101`（70+16+8+7）。P5 为 `--out` 回归新增 2 条，实际为 103；
P0 文件（`PLAN-v0.2.md`、`GATE0-v0.2.md`）保持不动，差异在本报告说明。

## 2. 集成测试（真实 gateway，8 个用例）

命令：`node scripts/integration.mjs --out <dir>`，结果 `INTEGRATION_PASS`（`$A/integration.log`）：

| 用例 | 实际输出 |
| --- | --- |
| I01-health | `{"agentReady":true,"code":0}` |
| I02-wallet | `{"avail":9167453,"used":832547,"total":10000000,"requestId":"3f270876-…"}` |
| I03-chat | `conv_f09c9fc7bbc541e091abb10187a82537`，文本 `你好`，usage `{inputTokens:1189,outputTokens:17,cacheReadTokens:25280}`，14 帧，1240 ms |
| I04-auth | 假 token → `MARVIS_AUTH`，status 401，2 ms |
| I05-quota | 额度不足 → `QUOTA`，`socketsOpened:0` |
| I06-reuse | 同 sessionId 两轮同一 conversation |
| I07-purpose | 两条 session-title 各建 conversation |
| I08-cli | doctor/wallet/models/version exit 0，badcmd exit 1 |

集成脚本在未显式设置 `MARVIS_STATE_DIR` 时改用 `<out>/state-integration`（每次清空），
避免默认 `~/.dsh/marvis/usage.json` 的当日预算把最后一个用例拦在预算门（首次运行的真实失败原因，已修）。

## 3. E2E（真实 DSH headless + 真实 gateway）

命令：`node scripts/e2e.mjs` → `E2E_PASS 6/6`（`$A/e2e.log`、`$A/e2e/e2e.json`）：

| 用例 | 实际输出 |
| --- | --- |
| E01 | 建 `marvis-e2e` profile、`plugin add` exit 0、dump mentions=3 |
| E02 | 装后 `bin doctor` exit 0 |
| E03 | 真实提问 → `answer=4`，wallet `9164564→9162791` |
| E04 | remove 后 dump 无插件、重装后又出现、复跑 E03 |
| E05 | desktop `package.json`/`cordis.patch.yml` sha256 不变（`1b87b0d6,b8e3d6ba`） |
| E06 | 删 profile 重建后复跑，add=0 mentions=3 |

E2E 同样使用隔离的 `MARVIS_STATE_DIR`（`<A>/state-e2e`，默认清空），理由同 §2。

## 4. 仿真（**仿真，不是端到端**）

命令：`node scripts/simulation.mjs --all --out <dir>` → `SIM_PASS 6/6`（`$A/sim-all.log`）：

```
rate-limited MOCK_PORT=2853 FRAMES=6 FRAMES_SOURCE=client EXPECTED_ERROR=MARVIS_RATE_LIMITED ACTUAL_ERROR=MARVIS_RATE_LIMITED ZERO_REAL=1 PASS=1
cooldown MOCK_PORT=7044 FRAMES=0 FRAMES_SOURCE=client EXPECTED_ERROR=MARVIS_COOLDOWN ACTUAL_ERROR=MARVIS_COOLDOWN ZERO_REAL=1 PASS=1
budget MOCK_PORT=7050 FRAMES=0 FRAMES_SOURCE=client EXPECTED_ERROR=MARVIS_BUDGET_EXCEEDED ACTUAL_ERROR=MARVIS_BUDGET_EXCEEDED ZERO_REAL=1 PASS=1
no-account MOCK_PORT=7052 FRAMES=0 FRAMES_SOURCE=client EXPECTED_ERROR=MARVIS_NO_ACCOUNT ACTUAL_ERROR=MARVIS_NO_ACCOUNT ZERO_REAL=1 PASS=1
auth-failover MOCK_PORT=7054 FRAMES=6 FRAMES_SOURCE=client EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
normal MOCK_PORT=7058 FRAMES=6 FRAMES_SOURCE=client EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
headless MOCK_PORT=7063 FRAMES=6 FRAMES_SOURCE=mock EXPECTED_ERROR=none ACTUAL_ERROR=none ZERO_REAL=1 PASS=1
SIM_PASS 6/6
ZERO_REAL_REQUESTS=1
NETLOG_NONMOCK=0
HEADLESS_ANSWER=你好
SIM_ALL_PASS=1
```

- 每个场景独立进程、独立 `MARVIS_STATE_DIR`；net-guard 在 import 插件**之前**替换 `fetch`/`WebSocket`，
  拦截的是插件 `Gateway` 本体。每场景带阴性对照（`fetch('http://127.0.0.1:65534/health')` → 记录
  `ECONNREFUSED` 后剔除），证明 guard 能看见流量。
- `FRAMES_SOURCE=client` 是客户端 chunk 数；`headless` 的 `FRAMES_SOURCE=mock` 是 mock 服务端帧数，
  两者不同源，标签已区分。
- headless 场景的子进程 guard 见 `scripts/sim-child-guard.mjs`；`headless.json` 的 `net` 是
  `childNetlog` 的别名视图，canonical 为 `childNetlog`。**headless 那一条是真实 DSH 进程 + mock gateway**，
  证明装配链路，不证明真实 LLM。

## 5. 真实 CLI（真实 gateway）

| 命令 | 实际输出 | 证据 |
| --- | --- | --- |
| `node lib/bin.js version` | `dsh-connect-marvis 0.2.0`，exit 0 | `$A/cli-version-doctor.log` |
| `node lib/bin.js version --json` | `{"ok":true,"name":"dsh-connect-marvis","version":"0.2.0"}` | 同上 |
| `node lib/bin.js doctor --json` | exit 0，`ok:true`，`stateDir=C:\Users\NORMAN\.dsh\marvis`，含 limiter/budget/gateway/errors | `$A/doctor-p5.json` |
| `node lib/bin.js stats --json --days 7` | exit 0，`source:"usage_logs"`，`today:4860972`，`last7:4950588`，`observedDays:2`，`items:20`，`wallet.avail:9193333`，`estimatedDaysLeft:13`，`remainingPct:91.93` | `$A/stats.json` |
| `node lib/bin.js daily` ×2 | 第一次 `created:true`，第二次 `created:false`、`samePath:true`；`checkin.supported:false` | `$A/daily-1.json`、`$A/daily-2.json` |
| `accounts add/list/use/test/remove` | ADD=0、LIST=0（token `mock-tok****(24)`）、USE=0、TEST=1（假 token → `MARVIS_AUTH` 401，只写 lastError）、REMOVE=0；删空后 test → `NO_ACCOUNT_EXIT=5` | `$A/cli-accounts.log` |
| 真实 headless（`--profile marvis-test`） | exit 0，stdout `收到`（`MARVIS_STATE_DIR` 隔离） | `$A/headless.out` |

## 6. 仿真与真实的分界

| 能力 | 真实证据 | 仿真证据 |
| --- | --- | --- |
| provider 注册/流式回答 | `marvis-test` headless、I03、E03 | normal 场景 |
| 限流/冷却 | 无（不主动对真实服务制造 429） | rate-limited、cooldown |
| 预算门 | 真实 headless 一次（隔离目录）+ C 的低预算 profile | budget |
| 账号 failover | 无（不主动制造真实 401） | auth-failover |
| 额度/用量 | I02、`stats`、`daily` | mock wallet |

因此：**仿真证明的是插件在受控 mock 下的行为，不是端到端**；端到端证据只有真实 headless/E2E/I03。

## 7. 变异验证汇总

| 里程碑 | 变异 | 结果 | 证据 |
| --- | --- | --- | --- |
| P1 | `limiter` 的 jitter 表达式改成 0 | 16 测试 1 红（L02） | `artifacts/v02/unit/p1-mutation.tap` |
| P2 | `markError` 里清空 `lastOkAt` | 8 测试 1 红（A05） | `artifacts/v02/unit/p2-accounts-mutation.tap` |
| P3 | `budgetFailClosed` 判断反转 | 7 测试 1 红（U07） | `artifacts/v02/unit/p3-mutation.tap` |
| P4 | 无单测（脚本级仿真） | — | — |
| P5 | `--out` 守卫改回默认路径 | 2 测试 1 红（X02） | `artifacts/v02/unit/p5-guard-mutation.tap` |

## 8. 泄漏与安全

- repo-wide 扫描：`FILES_SCANNED=904`、`TOKEN_VALUE_HITS=0`、`NO_TOKEN_IN_ARTIFACTS=1`、
  `LEAK_SCAN_CLEAN=1`（`$A/leak-scan.log`）。
- 账号文件权限口径（原样）：Windows 上 POSIX mode 无法执行或证明；`writeState()` 返回
  `modeBestEffort: true`，但 store 文件本身不携带权限元数据，扫描器报 `modeBestEffort=absent`；
  `ACCOUNT_STORE_MODE_OK=1` 只表示平台豁免，**不是** ACL 或写路径的机器证明，写路径保证来自代码审查。
- 未读取浏览器 cookie、未写注册表、未改 Marvis 安装目录、未改 desktop profile。

## 9. 已知限制

- `token.usage_logs` 只有 20 条 / 6 天，`estimatedDaysLeft` 需要 ≥2 个观测日，否则为 `null`。
- mock 只实现协议子集（health/WS/conversations.create/agent.run/token.wallet）；其他 action 未覆盖。
- 真实限流/401 出于礼貌不主动对线上服务制造，因此这两条只有仿真与低预算 profile 证据。
- Windows 权限只能做到 best-effort（见 §8）。

## 10. 签到能力（原样口径）

`token.checkin`/`token.signin`/`user.checkin` 实测均返回 `invalid_action: Unknown action`；gateway 白名单 31 个 action 中 `hasCheckin=false`。**Marvis 没有任何签到/积分体系**，其“积分”即 token 额度（`token.wallet`）。本插件**主动不做**签到，`daily` 只写本地快照、`checkin.supported=false`，不伪造签到结果。
