# 使用与排错

## 1. 在 DSH 里使用

插件把 `marvis` 注册为一个 LLM provider，并暴露模型：

| 模型 id | 名称 | 说明 |
| --- | --- | --- |
| `default` | 省心组合 / Smart mix | 由 Marvis 自动选择底层模型（`model_config` 省略） |
| `custom:<id>` | 自定义 provider | 仅当配置里写了 `customModels` 时出现；底层 id 透传给 Marvis |

真实 headless 验证：

```bash
"$DSH" "$BIN" --profile marvis-test "只回复两个字：收到"
# 收到
```

> E2E 用的独立 profile 是 `marvis-e2e`（脚本自动从 `profiles/headless` 重建，幂等）。

## 2. 设置页

插件通过 `registerConfigurableProviders({ provider:'marvis', displayName, settingsNs:'marvis',
settingsPath: [] })` 把自己挂进 DSH 的 provider 设置与模型目录；插件本身的 `Config`
（见 [CONFIG.md](CONFIG.md)）由 DSH 设置系统按 `marvis` 命名空间校验并保存。当前语言跟随
settings 的 `locale.preference`（`zh` → `zh-CN`，`en` → `en`），也可用 `--lang` 临时覆盖。

## 3. CLI

```bash
node lib/bin.js doctor [--json] [--lang zh|en]
node lib/bin.js wallet [--json] [--fresh]
node lib/bin.js models [--json]
node lib/bin.js login  [--json]
node lib/bin.js accounts list|add|use|remove|test|refresh|export
node lib/bin.js stats [--json] [--days 7]
node lib/bin.js daily [--json]
node lib/bin.js version
node lib/bin.js help
```

- `doctor`：解析 token → `GET /health` → 报告 `reachable` / `agentReady` / `authSource` /
  `maskedToken`；失败时 `ok:false` 且 `errors[]` 带错误码。
- `wallet`：`token.wallet` 的额度与积分；默认 60s 节流（磁盘缓存，两个 CLI 进程共享同一
  gateway 请求，`cached:true` 且 `requestId` 相同）；`--fresh` 强制刷新。
- `stats`：读 `token.usage_logs`（真实数据是 20 条 item / 6 个日期，稀疏），与本地
  `usage.json` 合并后输出 `today` / `last7` / `byAgentTag` / `source` /
  `estimatedDaysLeft`。`source` 三值：`usage_logs`（gateway 有当天行）、
  `wallet_delta`（用钱包 used 差值兜底）、`none`（两者都没有）。`estimatedDaysLeft`
  只在窗口内观测到 ≥2 天时给数字，否则 `null`（不外推）。
- `daily`：把当天钱包 + 用量写成 `<stateDir>/daily/<YYYY-MM-DD>.json`；同一天第二次
  运行返回 `created:false` 且不改文件。`checkin.supported` 恒为 `false`（Marvis 无签到
  接口，见 [CHECKIN-REALITY.md](CHECKIN-REALITY.md)），这是如实标注，不是签到成功。
- `login`：CDP 重新发现 gateway token 并写缓存，输出脱敏 token。
- 退出码：0 成功，1 运行期失败，2 用法错误（未知命令/未知 flag），3 限流/冷却，
  4 预算，5 无可用账号，6 状态锁/损坏。

## 4. 错误码对照

| code | 触发 | 处理建议 |
| --- | --- | --- |
| `MARVIS_AUTH` | HTTP 401/403、token 失效 | 打开 Marvis 后跑 `login`，或重启 Marvis |
| `MARVIS_UNREACHABLE` | 端口不通/连接被拒 | 确认 Marvis 正在运行、gateway 端口正确 |
| `MARVIS_AGENT_NOT_READY` | `/health` 返回 `agent_ready:false` | 等 Marvis 登录/初始化完成再试 |
| `MARVIS_TRANSPORT` | WS 中途断开/帧损坏 | 重试；持续出现则看 Marvis 日志 |
| `MARVIS_TIMEOUT` | ack 超时（15s）或 idle 超时（60s） | 重试；长任务可调大 `ackTimeoutMs` |
| `MARVIS_GATEWAY_ERROR` | gateway ack `ok:false` | 按 ack 内的 `error.code/message` 处理 |
| `MARVIS_RUN_ERROR` | `RUN_ERROR` 事件 | 读 `detail`；不自动重试 |
| `QUOTA` | 额度低于 `quotaGuard.minAvail` | 充值/换账号；请求在开 socket 前被拒 |
| `CONTEXT_WINDOW_EXCEEDED` | 展平后 > 3×上下文窗口 | 缩短历史；正常历史由展平自动截断 |
| `MARVIS_CONFIG` | 配置非法/未知命令 | 看 `message` 修正 |
| `EMPTY_RESPONSE` | 流结束但无任何文本 | 重试；极端情况下 Marvis 返回空 |
| `ABORTED` | 调用方中断 | 正常中断，不是错误 |

## 5. 排错

1. `node lib/bin.js doctor --json`：先看 `gateway.reachable` / `agentReady`。
2. `agentReady:false`：Marvis 客户端未登录或 agent-core 未起来；打开 Marvis 主窗口后重试。
3. `MARVIS_AUTH`：`login` 重新从 CDP 拿 token；若 CDP 也变了，确认 Marvis 启动参数仍带
   `--remote-debugging-port=9222`。
4. DSH 里报 `NO_ADAPTER`：profile 没装插件，或 `cordis.patch.yml` 里缺 `insert`；用
   `--dump-config | grep -c dsh-connect-marvis` 应 ≥2。
5. 想确认没有桩数据：所有 E2E/integration 都是真实 gateway 调用，日志在
   `../.dsh-tmp/marvis-plan/artifacts/m{2,3,4}/`。
