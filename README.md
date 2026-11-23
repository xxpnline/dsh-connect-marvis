# dsh-connect-marvis

把本机的 **Marvis** 注册为 DeepSeek Harness 的 LLM provider（`marvis`）。Provider 通过
Marvis 桌面端本地 gateway（默认 `ws://127.0.0.1:10123/?token=…`）走真实的
`conversations.create` / `agent.run` 协议，流式回传 ag_ui 事件；token 由 CDP 自动发现并缓存。

- 零运行时依赖：只用 `node:` 内置模块 + 全局 `fetch`/`WebSocket`，没有任何
  `@deepseek-ai/*` 裸 import，因此不受 profile 里 peer 版本漂移影响。
- 适配器实现运行中 DSH（0.2.2-rc.5）实际调用的 `prepareCall()` / `stream()` 契约，
  `model.context = { contextWindow }`。
- 真实运行证据：`../.dsh-tmp/marvis-plan/artifacts/`（M1–M5、E2E、gateway 探针）。

## 客户端 UI（v0.4 控制台）

安装到 web profile 后（`dsh.client` + `exports["./client"]`），设置页多出「Marvis」面板，
分五个 tab：**总览 / 账号池 / 模型 / 能力 / 诊断**。

- 总览：当前登录账号（昵称、登录方式、openid 掩码）、剩余 token 额度与占比、今日已用与
  预算余量、预估可用天数（标注基于几天真实用量）、账号池、限流状态、模型与推理强度，
  加每日用量趋势与「每日额度快照（**非签到**）」。
- 账号池：`测试 / 设为当前 / 刷新额度 / 移除`，每个按钮都打真实 POST 路由（默认拒绝
  非回环请求），结果带成功/失败着色，**永不回显明文 token**。
- 模型 / 能力 / 诊断：`default` + `custom:<id>`；31 条已验证 gateway action 按 7 条 lane
  分组并标注 tier；诊断直接跑 `doctorReport()`，含脱敏 token 与真实错误列表。
- 数字一律完整千分位（`9,012,291`），不用 `9M` 这种约数；只有图表轴用紧凑写法。
- 输入框右侧胶囊：只在**当前选中的 provider 是 marvis** 时出现（`MB · 9,012,291`），
  点击弹明细面板（portal 到 `<body>`，Esc 关闭），5 分钟刷新、失败保留上次值。
- 输入框模型标签：marvis 行显示 `Marvis · <模型名>`，title 说明「Marvis 未提供推理强度
  （该服务没有 effort 档位）」；非 marvis 行渲染宿主原模型名（绝不返回 null）。
- 数据路由：`GET /marvis/{summary,snapshots,usage-days,models,capabilities,diagnostics,routes}`
  + `POST /marvis/{account-use,account-remove,account-test,account-refresh}`
  （GET/POST 分离，405/403/400 有明确响应，不吐 token/openid）。

**自动识别本机登录账号**：插件的 token 发现顺序是 config → env → 缓存 → CDP。缓存命中时
还会比对存档里的 openid 指纹：本机换了账号就重新走 CDP 取新 token 并刷新缓存；Marvis 关了
（CDP 不可达）则继续用缓存，不会因此把插件拖挂。`node lib/bin.js identity`（别名 `whoami`）
打印昵称 / 登录方式 / openid 掩码 / token 到期；`doctor` 与设置页第一张卡用的是同一份数据。

TODO（未做，见下）：`docs/UI.md` §9 记录了本次全量验收方式；`scripts/ui-browser.mjs` 仍是
v0.3 的六卡断言，v0.4 的浏览器验收脚本 `scripts/ui-tabs-check.mjs` 由并行任务引入、尚未合并。


验收脚本（固定 `marvis-ui` + 17801 + headless Chrome，见 [docs/UI.md](docs/UI.md) §7）：

```bash
node scripts/ui-route-server.mjs --out "$A/u4"
node scripts/ui-verify.mjs --base http://127.0.0.1:17801 --token <token> --out "$A/u4"
node scripts/ui-browser.mjs --base http://127.0.0.1:17801 --token <token> --out "$A/u4"
# 期望：UI_ROUTE_SERVER_PASS 8/8、UI_VERIFY_PASS 8/8、UI_BROWSER_PASS 7/7
```

## 安装

```bash
# 在装有 DSH Desktop 的机器上（Electron 作为 Node 运行 CLI）
export ELECTRON_RUN_AS_NODE=1
DSH="H:/deepseek/DeepSeek Harness.exe"
BIN="H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"
P="H:/DeepSeek Harness/plugins/dsh-connect-marvis"
SHIM="H:/DeepSeek Harness/.dsh-tmp/marvis-gate0/pnpm-shim"
export PATH="$SHIM:$PATH"   # bare `bin.js` CLI 不会注入 Desktop 的 pnpm，需自带 shim

"$DSH" "$BIN" --profile your-profile plugin add "$P"
```

安装后 profile 的 `dsh.profile.bundles` 会多出 `dsh-connect-marvis`，`cordis.patch.yml`
里的 `- insert:` 条目把插件挂到 `llm` 服务上。卸载：

```bash
"$DSH" "$BIN" --profile your-profile plugin remove dsh-connect-marvis
```

首次使用前把默认模型指到 Marvis（profile 的 `cordis.patch.yml`）：

```yaml
- id: llm-deepseek
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: marvis
    model: default
```

## 使用

安装后直接在 DSH 里提问即可（模型目录里出现 `default` = Marvis「省心组合」）：

```bash
"$DSH" "$BIN" --profile your-profile "只回复两个字：收到"
# 收到
```

CLI（不依赖 DSH 进程）：

```bash
node lib/bin.js doctor --json     # 健康检查：agent_ready / 鉴权来源 / 脱敏 token / 登录账号
node lib/bin.js identity --json   # 本机登录账号：昵称、登录方式、openid 掩码、token 到期
node lib/bin.js wallet --json     # 额度与积分概览（60s 节流，跨进程共享）
node lib/bin.js models --json     # default + custom:<id>
node lib/bin.js login --json      # 通过 CDP 重新发现 token 并写入缓存
node lib/bin.js accounts list     # 多账号：list / add --token-stdin / use / test / remove
node lib/bin.js version
```

`doctor` / `wallet` / `models` / `login` / `accounts` 成功退出码 0，运行期失败 1，用法错误 2；
`accounts` 还按 PLAN §2.6 使用 3（限流/冷却）、4（预算）、5（无账号）、6（状态锁/损坏）。
`--lang zh|en` 强制语言；默认跟随 DSH settings `locale.preference`，再退到 `Intl`。

## 安全边界

- 不修改 Marvis 安装目录、不写注册表、不读浏览器 cookie。
- token 只出现在内存与用户级缓存 `<DSH_HOME>/marvis-token.json`（0600）；日志/JSON 一律
  8 位前缀掩码（形如 `fb18396d****(36)`），截图与文档同规则。
- 鉴权失败判据：HTTP 401、WS 建连失败、ack 超时（≥10s）。关闭码只作兜底：1005（服务端
  无状态拒绝握手）归 `MARVIS_AUTH`，其余关闭码（含正常收尾的 1006）归 `MARVIS_TRANSPORT`；
  实测坏 token 根本没建连，好 token 关闭码为 1006。
- 额度护栏在建立任何 socket 之前检查（`socketsOpened=0`），不足时直接 `QUOTA`。

## 文档

- [安装与升级](docs/INSTALL.md)
- [使用与排错](docs/USAGE.md)
- [配置项](docs/CONFIG.md)
- [架构与帧映射](docs/ARCHITECTURE.md)
- [测试与证据](docs/TESTING.md)
- [多账号与轮换](docs/ACCOUNTS.md)
- [签到能力真实性（无签到接口）](docs/CHECKIN-REALITY.md)
- [仿真与失败注入（6 场景）](docs/SIMULATION.md)
- [客户端 UI：设置页与槽位](docs/UI.md)
- [控制台说明（五 tab / 路由 / 守卫 / 活动日志）](docs/CONSOLE.md)
- [v0.5 产品需求（账号池对齐，含不可行项证据）](docs/PRD-v0.5.md)
- [发版检查（8 项闸门）](docs/RELEASE.md)
- [验收结论 v0.3（UI MUST/SHOULD + 七维）](docs/VERDICT-v0.3.md)
- [测试报告（真实输出）](docs/TEST-REPORT.md)
- [能力矩阵](docs/CAPABILITY-MATRIX.md)
- [验收结论](docs/VERDICT.md)
- [与 workbuddy 的能力对照](docs/DIFF-vs-workbuddy.md)
- [测试报告 v0.2（真实/仿真分界）](docs/TEST-REPORT-v0.2.md)
- [验收结论 v0.2（七维自评）](docs/VERDICT-v0.2.md)
- [与 workbuddy 的 v0.2 能力对照](docs/DIFF-vs-workbuddy-v0.2.md)
- [与 PLAN / GATE0 的偏差](docs/DIFF.md)

## 状态

v0.1 的 M1–M6 全绿（unit 70）；v0.2 的 P1–P5 已全部合入（限流/预算/状态文件、多账号与 auth 单次换号、
用量/快照、6 场景仿真、`--out` 必填与帧数来源标注）；v0.3 的 U1–U4 已全部合入（三条只读路由、
输入框胶囊、模型标签替换槽、每日额度快照与 SVG 趋势、浏览器级验收脚本）；v0.4 已合入五 tab 控制台、
10 条读写路由、主题 token 修复、本机登录账号识别（`identity` / `whoami`）；v0.5 已合入账号池控制台
（勾选 / 全选 / 批量测试 / 重新检测本机账号 / 导出导入 / 活动记录）；v0.5.1 把换号从硬编码规则升级为可编辑策略
（`autoSwitch`、`switchOnAuth` / `switchOnQuota` / `switchOnRateLimit`、`maxSwitchesPerCall`、按错误码 bench 时长），
预检阶段最多换 N 次、收到第一帧后永不换号，每次切换写入活动记录；路由增至 19 条（7 读 + 9 写 + 元路由 + 404）。
当前版本 `0.5.1`，unit `222` 通过 / `0` 失败（v0.1 基线 70 + v0.2 的 33 + v0.3 的 31 + v0.4 的 47 + v0.5 的 21 + v0.5.1 的 20），
E2E `6/6`，integration `8/8`，仿真 `SIM_PASS 6/6`。
MUST 6 的 REST 分支未验证，按 SPEC 允许的静态 fallback 交付；Marvis 无推理强度（不建议伪造），
详见 `docs/VERDICT-v0.3.md` 的已知限制。
实现状态总表见 `../.dsh-tmp/marvis-plan/STATUS.md`。
