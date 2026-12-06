# 上下文超窗：3000101 的真实根因与修复

> 适用版本：v1.24.38 起。本文记录 `MARVIS_GATEWAY_ERROR [3000101: invalid parameter]` 的排查过程、实测证据、修复边界，以及给其他 provider 插件的通用排查清单。

## 症状

长会话（尤其是中文会话）在 `marvis-cloud` / `deepseek-v4-pro-external` 上突然失败：

```text
重试延迟：470 毫秒
失败原因：Marvis gateway 对该请求返回了错误。 [3000101: invalid parameter]
MARVIS_GATEWAY_ERROR
```

DSH 会重试一次（约 500 ms），再次失败；用户看不到“上下文超窗”，也看不到可行动的建议。

## TL;DR

- `3000101 invalid parameter` 不是鉴权、不是额度、不是消息条数、也不是 body 字节数超限；它是**上游 prompt tokens 超过模型约 1,000,000 的窗口**。
- 修复前，`classifyCloudError` 只把 `3000100` 当作超窗，`3000101` 落到 `codeForStatus(400)` → `GATEWAY_ERROR`，而 `GATEWAY_ERROR` 在 `RETRYABLE_CODES` 里，于是 DSH 做了一次注定失败的重试。
- DSH 自带的 token 估算按 `Math.ceil(text.length / 4)` 计算；中文长会话会被低估近 2 倍，DSH 认为“还没超”，上游已经拒绝。实测自然中文约 **0.64 token/字符**（30k 混合文本整体 0.53，纯单字重复是最坏的 1.0）。
- 本 profile 启用了 `billion-context`，它显式关闭了 DSH 原生 compaction（`compaction-basic.auto: false`、`command-compact.disabled: true`），所以**不能依赖 DSH 自动压缩**来兜底。
- v1.24.33 在插件内加了发送前估算：超窗请求在本地以 `CONTEXT_WINDOW_EXCEEDED` 失败，不发网络请求；残留的 `3000101` 也映射为同一错误，不再重试。v1.24.34 又把估算器从“所有 ASCII 一个密度”改成按字符类计价（见下），修掉混合中文被低估 14% 的问题。**不做自动裁剪历史**。
- v1.24.35 补上最容易漏的一步：**提醒必须发生在还能发消息的时候**。超窗错误一旦出现，模型这一轮已经跑不起来，用户再发“把最早对话压缩到 60 万 token 以下”也没有任何一轮能接住。因此新增 `contextWarnRatio`（默认 0.85，0 关闭），在估算达到窗口 85% 时向该会话注入一次 `[上下文提醒]`，并把超窗报错改成明确说明“本会话已无法继续（包括压缩指令），请新开会话”。

## 实测证据

全部请求发往 `https://yybadaccess.3g.qq.com/v1/chat/completions`，模型 `deepseek-v4-pro-external`，`max_completion_tokens: 16`，非流式。

| 输入 | body 大小 | 结果 | prompt_tokens |
| --- | --- | --- | --- |
| 152 字符（对照） | ~0.5 KB | 200 | 38 |
| 2,601 条小消息 | ~87 KB | 200 | 7,838 |
| 1,000,000 字符 / 2,001 条 | ~1 MB | 200 | 280,038 |
| 2,000,000 字符 / 2,001 条 | ~2 MB | 200 | 562,038 |
| 3,000,000 字符 / 2,001 条 | ~3 MB | 200 | 844,038 |
| 3,900,000 字符（单条） | ~3.9 MB | **400 / 3000101** | —（≈1.09M） |
| 30,000 中文字符 | ~90 KB | 200 | 15,921（0.5307/字） |
| 1,300,000 中文字符 | 2,982,516 B | 200 | 688,274 |
| 1,700,000 中文字符 | 3,900,168 B | 200 | 900,039 |

结论：

1. 边界是 prompt tokens 约 1,000,000，而不是消息条数或 body 字节数。3.9 MB body / 900,039 tokens 可以通过；3.9 MB body / ≈1.09M tokens 被拒。
2. ASCII 字母约 3.6 字符/token，数字约 3 字符/token，英文单词约 5 字符/token；自然中文约 0.64 token/字符（30k 混合文本整体 0.53，纯单字重复 1.0 是最坏情况）。
3. 失败会话是中文密集的：按 `length / 4` 估算严重偏低，DSH 的显示值不能作为“是否超窗”的依据。

## 为什么 DSH 没有自动压缩

- `H:/AI-Work/dsh-home/profiles/desktop/node_modules/billion-context/dsh.bundle.patch.yml`：
  - `compaction-basic` → `config.auto: false`
  - `command-compact` → `disabled: true`
  - 注入 `biliBasicCompactionPolicy` 到各 preset
- 其 `dist/agent/dsh-compaction-gate.js` 会在运行时禁用 DSH 原生 compaction / command-compact，且**没有**处理 `CONTEXT_WINDOW_EXCEEDED` 或 `agent/request-error` 的恢复逻辑。
- bili 的压缩是模型主动调用 `compress` 工具，不是“请求失败后自动压缩”。
- 因此：正确返回 `CONTEXT_WINDOW_EXCEEDED` 只能让错误变清晰、停止重试；要让已经超大的会话继续，仍需用户/模型执行 `compress` 或新开会话。

## 修复内容（v1.24.33，v1.24.34 校准，v1.24.35 提前提醒）

1. `src/cloud-client.ts` 新增 `estimateCloudTokens(messages, tools)`：
   - ASCII 字母：`/3.6`
   - ASCII 数字：`/3`
   - 其他 ASCII：`/3`
   - 非 ASCII：按 code point `×0.64`
   - 每条消息固定开销 `4`
   - 图片 `1100`/张
   - tools JSON schema 按数字类计价（JSON 标点更密）
   - 总乘安全系数 `1.03`，向上取整
   - v1.24.34 校准：30k 混合中文估 16,269（实测 15,921，+2.2%）；1.7M 估 921,590（实测 900,039）；2.0M 估 1,084,222（拒绝）；3.9M ASCII 估 1,115,838（拒绝）。
2. `src/cloud-adapter.ts` 在 `#buildMessages` / `toCloudTools` 之后、任何网络/限速/账号切换之前预检：
   - `estimate + maxTokens > model.contextWindow` → `CONTEXT_WINDOW_EXCEEDED`
   - detail 给出估算值、窗口、预留输出、模型 id，并明确“本会话的模型请求已无法继续（包括压缩指令）——请新开会话；下次在窗口接近上限时先输入 `/acp`（或调用 `acp_status`）确认当前用量和可压缩区间，再用 `compress` 从最旧区间开始折叠，每压一段重新看用量，直到低于窗口的 60%（1M 约 60 万）；保留最近 10 轮和当前任务”
3. `src/cloud-client.ts` 的 `classifyCloudError`：
   - `3000100` 和 `3000101` 都映射为 `CONTEXT_WINDOW_EXCEEDED`
   - 保留原始 `3000101: invalid parameter` 到 detail
   - 该码不可重试，DSH 不再白重试
4. 修正 `#buildMessages` 注释：3000101 是窗口拒绝，不是“两个 system 回合”的形状问题；`4100406` 才是 system persona 的折叠路径。
5. `src/config.ts` 新增 `contextWarnRatio`（默认 `0.85`，范围 0–0.99，0 关闭）；`src/cloud-adapter.ts` 在该会话第一次请求估算达到比例时，通过 `#foldSystemPrefix` 注入一条 `[上下文提醒]` system note：
   - 只在 `estimate + 256 + maxOutput <= contextWindow` 时注入，确保这条提醒本身还能发出去
   - 每个会话只提醒一次（`#warnedSessions`）
   - 提醒文本要求模型告诉用户：先输入 `/acp`（或调用 `acp_status`）看当前用量和可压缩区间，再用 `compress` 从最旧区间开始折叠，每压一段重新看用量，直到低于窗口的 60%（1M 约 60 万）；保留最近 10 轮和当前任务，不要一次全压
   - 裸配置（测试/其他调用方不传 config）回退为 0，避免无意中改变请求
   - `contextOverflowDetail` / `contextWarningDetail` 放在 `src/errors.ts`，本地与服务端共用同一套可行动文案
6. v1.24.36 增加设置页「上下文提醒」tab 与 `POST /marvis/context-warn`，保存走 DSH settings；v1.24.37 的 20 轮检修又修掉四个“看起来能用”的边界：
   - `contextWarnRatio` 为 `null`/`''`/`true`/`[]` 时回退 0.85，不再被 `Number()` 静默解释成 0 或 0.99；
   - action 拒绝空串/空白/数组/null/布尔/NaN/越界，错误码 `MARVIS_CONFIG`；
   - `createWebRoutes` 每个请求重建 context，保存后的 `/summary` 和后续请求无需重启即可看到新值；
   - 设置页输入按字符串保存草稿（`0.` 不再跳成 0），保存后当前值立即刷新。
6. v1.24.36 把比例做成后台可管理的字段：
   - 设置页第五个 tab「上下文提醒」，显示当前值 + 预设（0/0.70/0.80/0.85/0.90/0.95）+ 0–0.99 输入；
   - `POST /marvis/context-warn` 校验后调用 DSH settings 服务，下一条消息生效，无需重启；
   - 页面小字说明默认 0.85、0=关闭、建议 0.80–0.90、每会话一次、只影响 `marvis-cloud`、不自动裁剪，以及“超过 100% 后连压缩指令都发不出去”；
   - 失败时明确报错，不假装保存成功。

### 为什么提醒必须提前（v1.24.35 / v1.24.38）

`CONTEXT_WINDOW_EXCEEDED` 是**请求级**失败：DSH 把这一轮标成失败，模型没有机会运行，也就不会调用任何工具。用户此时再发一句话“请把最早对话压缩到 60 万 token 以下”，这句话本身仍然要作为一次新的模型请求发出——而它同样会超窗。所以“报错后再让模型压缩”在顺序上是不可能的。

还有一层：bili 的 `compress` 没有“目标 token”参数，它按**消息区间**折叠；报告当前用量和可压缩区间的是 `acp_status`。所以“60 万”只能作为目标，动作必须是“先看用量 → 按区间压 → 再复测”。

正确顺序只有两种：

1. **接近窗口时提前压缩**：`contextWarnRatio` 在 85% 时注入 `[上下文提醒]`，模型在还能跑的一轮里提示用户：先输入 `/acp`（或调用 `acp_status`）查看当前用量和可压缩区间，再用 `compress` 从最旧区间开始折叠，每压一段重新看用量，直到低于窗口的 60%（1M 约 60 万）；保留最近 10 轮和当前任务，不要一次全压。
2. **已经超窗时新开会话**：错误文本直接说明本会话已无法继续（包括压缩指令），并给出新开会话 + 下次按“用量 → 区间 → 复测”操作的步骤。

### 明确不做的事

- **不自动裁剪/丢弃历史**。静默丢历史会让模型在用户不知情的情况下失忆；本 profile 下让用户用 `compress` 或新开会话更诚实。
- **不把 body 字节数当 token 数**（3.9 MB body 可以通过，3.0 MB 也可以）。
- **不依赖 DSH 原生 compaction**（bili 已关闭）。

## 验证

- `node --test --test-reporter=tap tests/*.test.mjs`：**2005 tests / 2004 pass / 0 fail / 1 skip**。
- 新增/更新测试：`C-CLI16b`（3000101 → 非重试 `CONTEXT_WINDOW_EXCEEDED`，detail 含 `/acp` 与“无法继续”）、`C-CLI16c`（本地/服务端文案，不出现“请立即压缩”这种做不到的指令）、`C-CLI40`（中英文密度）、`C-CLI41`（tools / 图片增量）、`C-ADP55`（3.9M 中文字符预检失败且 `fetch` 0 次）、`C-ADP56`（3.0M 字符仍能到达上游）、`C-ADP57`（1.35M 中文字符、比例 0.85 → 首条用户消息带 `[上下文提醒]`，同会话第二次不重复）、`C-ADP58`（比例 0 无提醒）、`U41`（默认 0.85 / 0 关闭 / 2 夹到 0.99 / -1 夹到 0）、`T57`/`T58`（context-warn 保存与失败）、`C13`/`C18`/`C20`（第五个 tab 与标记）。
- 安装后的 `lib` 复验：3.9M 字符 → `estimate=1,115,838`；`classify` → `CONTEXT_WINDOW_EXCEEDED` / `retryable=false`；adapter 预检 → 同码，`fetch-calls 0`；近窗请求注入提醒后仍正常完成。
- 构建：`tsdown` + `verify-entry-artifacts` + `build-test-shadow` + `verify-product-freshness` + `release-check` 全部通过。

## 给其他 provider 插件的排查清单

1. **找发送路径**：`messages` / `tools` / `maxTokens` / 模型目录里的 `contextWindow` 在哪里组装；错误分类函数在哪里；哪些码在 `RETRYABLE_CODES` 里。
2. **量密度**：小样本测 ASCII 与目标语言的实际 token/字符；不要用 `length / 4` 推断中文。
3. **写估算器**：ASCII `/3.5`、非 ASCII 按 code point、每条消息固定开销、tools、图片、安全系数；纯函数、零依赖、可单测。
4. **发送前预检**：`estimate + 预留输出 > contextWindow` 就本地失败，detail 写清数值与建议；再做一条“接近窗口”的可选提醒（默认比例 0.85），因为超窗之后模型无法运行，任何“请压缩”的对话指令都发不出去。
5. **修分类器**：把该 provider 的超窗签名（业务码、`context_length_exceeded`、`maximum context length`、`413` 等，以真实返回为准）映射为 `CONTEXT_WINDOW_EXCEEDED`，并确保不可重试。
6. **测试三件套**：估算器边界、预检在 `fetch` 前失败且调用 0 次、分类器非重试；再加“提醒只发一次 / 比例 0 关闭 / 已超窗不提醒”三条；再跑全量。
7. **真正安装**：把新包装进 profile，用安装后的 `lib` 复验，不要只改源码。
8. **写清边界**：不自动裁剪；文档写明“需要 `compress` 或新会话”，并给出回滚方式。

## 文件

- `src/cloud-client.ts`：`estimateCloudTokens`、`classifyCloudError`
- `src/cloud-adapter.ts`：`#streamImpl` 预检、`contextWarnRatio` 提醒注入
- `src/account-actions.ts`：`contextWarnAction`
- `src/errors.ts`：`contextOverflowDetail`、`contextWarningDetail`
- `src/config.ts`：`contextWarnRatio`
- `src/web-routes-actions.ts`：`ACTION_PATHS.contextWarn`
- `src/web-routes.ts` / `src/web-routes-summary.ts` / `src/index.ts`：路由、当前值、settings 写入
- `src/client/panels/context.tsx` / `src/client/shell.tsx` / `src/client/copy-*.ts` / `src/client/styles.ts`
- `tests/account-actions.test.mjs`：A07
- `tests/web-routes.test.mjs`：T01/T02/T13/T57/T58
- `tests/client.test.mjs`：C05/C13/C18/C20
- `README.md`：v1.24.36 / v1.24.35 / v1.24.34 / v1.24.33 小节

## 回滚

- 代码：`git revert <v1.24.35 commit>`（或 checkout `a6a431b` 回到 v1.24.34）。
- 安装：把 profile 依赖指回 `file:H:/DeepSeek Harness/.study/marvis-pkgs/dsh-connect-marvis-1.24.34.tgz`，恢复对应的 `package.json` / `pnpm-lock.yaml` 备份，重新解包。
- 回滚后行为：3000101 重新变回可重试的 `GATEWAY_ERROR`，长中文会话会继续白重试一次后失败。
