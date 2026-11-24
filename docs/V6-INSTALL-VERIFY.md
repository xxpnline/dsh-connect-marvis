# V6 · 独立 profile 真机安装验证（v0.6.0）

- 时间：2026-11-24T01:54Z（北京时间 09:54）
- 前置：C 已改签 `V2-APPROVED`（`docs/V2-REVIEW-R2.md`，93/100，基准 HEAD `b03b120`），本验证在 HEAD `6788031` 上执行
- 隔离：一次性 profile `marvis-v6-verify`（headless 模板副本），**未触碰 desktop profile**
- 环境：CDP 9222 在线（Marvis 1.60.3200.327），插件经 CDP 自动取 gateway token（前缀 27f31972，**不落盘、不打印明文**）
- 脚本与原始输出：`H:/DeepSeek Harness/.plan-review/artifacts/v2/v6-install-verify.sh` 与 `v6-install-verify-console.log`

## 实测结果

| 步骤 | 命令（要点） | 实际输出 | 判定 |
| --- | --- | --- | --- |
| 0 前置 | CDP `/json/version` + `/json/list` | `CDP_OK`、`CDP_PAGES=1`（marvis-client.yyb.qq.com） | PASS |
| 1 建 profile | headless 模板副本，改名 `dsh-profile-marvis-v6-verify` | 无 desktop 改动 | PASS |
| 2 安装 | `dsh plugin --profile marvis-v6-verify add <P>` | `ADD_EXIT=0`，pnpm v10.34.9 | PASS |
| 3 注册 | `dsh --profile ... --dump-config` | `MARVIS_MENTIONS=3`（≥2） | PASS |
| 4 配置 | patch：禁 llm-deepseek/llm-deepseek-account，`agent-default-model={provider:marvis,model:default}` | 无 `reasoningEffort`（marvis 不支持，见踩坑） | PASS |
| 5 真机对话 | `MARVIS_STATE_DIR=<独立目录> dsh --profile ... "只回复两个字：你好"` | **`HEADLESS_EXIT=0`、`HAS_NIHAO=1`、stdout=`你好`** | PASS |
| 5b 记账 | 独立 STATE 目录落盘 | `usage.json`（`budget.usedTokens=27350`，`input=14804/cached=12544/output=2`）+ `limiter.json`；无 token 落盘 | PASS |
| 6 卸载 | `dsh plugin --profile ... remove dsh-connect-marvis` | `REMOVE_EXIT=0`；卸载后 dump `MARVIS_MENTIONS_AFTER=0` | PASS |
| 7 desktop 未动 | `sha256sum desktop/package.json` + 查 marvis 条目 | package.json=`3e9a48cd…`（与基线一致）、desktop patch 中 `dsh-connect-marvis` 条目 0 | PASS |

## 踩坑与处置（已固化进脚本注释）

1. **plugin 子命令顺序**：必须是 `dsh plugin --profile <name> add|remove <dir>`。写成 `dsh --profile <name> plugin add` 会把 `plugin` 当 app 去 boot，触发 headless runner 的 `MISSING_CREDENTIAL: llm-deepseek ...` 而失败。
2. **reasoningEffort**：marvis provider 的 `default` 模型不支持 `reasoningEffort: max`（`UNSUPPORTED_REASONING_EFFORT`），patch 里只写 `provider`/`model` 即可。
3. **remove 后 dump**：卸载后若 patch 仍指 marvis 会 `NO_ADAPTER`；dump 前把 patch 改回 `[]`。
4. **O1（C 报告观察项）**：desktop `cordis.patch.yml` 运行时哈希 `c73ed708…` ≠ cutover 基线 `3a4b11f0…`，是 workbuddy 插件在运行时写入 model catalog/pool 配置（mtime 2026-11-24 08:58，账户切换触发），位于 live profile、非 V2 产品产物、非本次验证改动；package.json 哈希仍与基线一致。此为本机运行态预期写入，重采基线无意义（随时会再变）；若需长期固定应另行关闭 workbuddy 的运行时写回，不属本交付范围。

## 结论

**V6 PASS** — v0.6.0 在完全独立于 desktop 的 profile 上完成真实安装→注册→真机问答→记账→卸载闭环，回答为真实 gateway 返回的"你好"，token 全程只在插件进程内存、未写入状态目录。
