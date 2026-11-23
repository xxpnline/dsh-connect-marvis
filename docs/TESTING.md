# 测试与证据

所有测试都真实运行：真实 Marvis gateway（`127.0.0.1:10123`）、真实 DSH 0.2.2-rc.5、
真实 headless 问答；没有桩、没有手写输出。证据固定在
`H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/`。

> **关于 `scripts/` 与 npm 包**：本仓库的 `package.json` 的 `files` 只含 `lib`、`docs`、`README.md`、
> `cordis.patch.yml`。`scripts/` 是**仓库内的开发与证据工具**（门禁、仿真、探针），**不随 npm 包分发**。
> 因此通过 npm 安装的使用者无法复跑本文档里的 M2–M5 门禁与仿真命令；要复跑请从源码仓库执行
> （`git clone` 后 `cd dsh-connect-marvis`）。这是有意的取舍：运行时零依赖、包体最小。

## 命令

```bash
cd "H:/DeepSeek Harness/plugins/dsh-connect-marvis"

# 单元：v0.1 70 + v0.2 P1 16 + P2 8 + P3 7 + P5 2 = 103 条（协议 / 错误 / 展平 / 流映射 / 钱包 / token / adapter / CLI / 脚本参数）
node --test --test-reporter=tap lib/*.test.mjs

# M2 门禁：单元 + 真实 chat + 真实 headless
bash scripts/m2-gate.sh

# M3 门禁：5 个 CLI 命令 + badcmd + i18n + 跨进程节流
bash scripts/m3-gate.sh

# M4 门禁：8 个集成用例 + 6 个 E2E 用例
bash scripts/m4-gate.sh

# M5 门禁：文档 / 能力矩阵 / 泄漏扫描 / 回归
bash scripts/m5-gate.sh
```

## 结果（本机实测）

| 层 | 结果 | 证据 |
| --- | --- | --- |
| 单元 | v0.1 70 + P5 后 103 tests / 0 fail | `artifacts/m6-fix/unit.tap`、`artifacts/m6-fix/verify.log` |
| 集成 | `INTEGRATION_PASSES=8/8` | `artifacts/m4/integration.log` |
| E2E | `E2E_PASS 6/6` | `artifacts/m4/e2e.log`、`artifacts/e2e/e2e.json` |
| M2 门禁 | `M2_PASS`（真实回答含“收到”） | `artifacts/m2/m2.log` |
| M3 门禁 | `M3_PASS`（节流两进程同 `requestId`） | `artifacts/m3/m3.log` |
| M4 门禁 | `M4_PASS` | `artifacts/m4/m4.log` |
| M5 门禁 | `M5_PASS` | `artifacts/m5/m5.log` |

### 集成用例（I01–I08）

| 用例 | 断言 | 实测 |
| --- | --- | --- |
| I01 health | `agent_ready:true` | true |
| I02 wallet | `avail/used/total` 可读 | `9878469 / 121531 / 10000000` |
| I03 chat | 文本含“你好”、usage>0、见 message_complete 与 RUN_FINISHED | `你好`，14 帧，~1.05 s |
| I04 auth | 假 token → `MARVIS_AUTH`（≤12 s） | 401，1 ms |
| I05 quota | `minAvail` 极大 → `QUOTA` 且 `socketsOpened=0` | 是 |
| I06 reuse | 同 sessionId 复用同一 conversation | 两个 `conv_4cde…` 相同 |
| I07 purpose | session-title 不复用 | 两个不同 conv |
| I08 cli | 5 命令退出 0，badcmd 退出 1 | 是 |

### E2E 用例（E01–E06）

| 用例 | 断言 | 实测 |
| --- | --- | --- |
| E01 | 从 `profiles/headless` 建 `marvis-e2e`，add 退出 0，dump 含插件 | `add=0 mentions=3` |
| E02 | 安装后 `bin doctor --json` | `ok:true agentReady:true` |
| E03 | headless 真问答含“收到”，钱包前后下降 | `收到`，`9827375→9819791` |
| E04 | remove → dump 0 → 重装 → dump≥1 → 再问答 | `rm=0 empty=0 back=3` |
| E05 | desktop `package.json` / `cordis.patch.yml` sha256 不变 | `1b87b0d6… / b8e3d6ba…` |
| E06 | 删 profile 重建后 add + 问答 | `add=0 mentions=3` |

## 反桩声明

- 没有任何测试用固定字符串替代 gateway/Marvis/DSH 的输出；`CHAT_OK`、`E2E_PASS` 都来自
  真实进程。
- 唯一合成数据是**负控**：假 token（验证 401）、`minAvail=1e9`（验证 QUOTA）、过短超时
  （验证 TIMEOUT），以及泄漏自测里临时植入再删除的合成 UUID。
- 证据文件在写入后不再人工修改；需要脱敏时由脚本本身输出掩码。
