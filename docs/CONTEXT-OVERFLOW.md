# 上下文超窗：3000101 的真实根因与修复

> 适用版本：v1.24.34 起。本文记录 `MARVIS_GATEWAY_ERROR [3000101: invalid parameter]` 的排查过程、实测证据、修复边界，以及给其他 provider 插件的通用排查清单。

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

## 修复内容（v1.24.33，v1.24.34 校准）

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
   - detail 给出估算值、窗口、预留输出、模型 id，以及“压缩/拆分历史或换更大窗口模型”的建议
3. `src/cloud-client.ts` 的 `classifyCloudError`：
   - `3000100` 和 `3000101` 都映射为 `CONTEXT_WINDOW_EXCEEDED`
   - 保留原始 `3000101: invalid parameter` 到 detail
   - 该码不可重试，DSH 不再白重试
4. 修正 `#buildMessages` 注释：3000101 是窗口拒绝，不是“两个 system 回合”的形状问题；`4100406` 才是 system persona 的折叠路径。

### 明确不做的事

- **不自动裁剪/丢弃历史**。静默丢历史会让模型在用户不知情的情况下失忆；本 profile 下让用户用 `compress` 或新开会话更诚实。
- **不把 body 字节数当 token 数**（3.9 MB body 可以通过，3.0 MB 也可以）。
- **不依赖 DSH 原生 compaction**（bili 已关闭）。

## 验证

- `node --test --test-reporter=tap tests/*.test.mjs`：**1998 tests / 1997 pass / 0 fail / 1 skip**。
- 新增测试：`C-CLI16b`（3000101 → 非重试 `CONTEXT_WINDOW_EXCEEDED`）、`C-CLI40`（中英文密度）、`C-CLI41`（tools / 图片增量）、`C-ADP55`（3.9M 中文字符预检失败且 `fetch` 0 次）、`C-ADP56`（3.0M 字符仍能到达上游）。
- 安装后的 `lib` 复验：3.9M 字符 → `estimate=1,115,838`；`classify` → `CONTEXT_WINDOW_EXCEEDED` / `retryable=false`；adapter 预检 → 同码，`fetch-calls 0`。
- 构建：`tsdown` + `verify-entry-artifacts` + `build-test-shadow` + `verify-product-freshness` + `release-check` 全部通过。

## 给其他 provider 插件的排查清单

1. **找发送路径**：`messages` / `tools` / `maxTokens` / 模型目录里的 `contextWindow` 在哪里组装；错误分类函数在哪里；哪些码在 `RETRYABLE_CODES` 里。
2. **量密度**：小样本测 ASCII 与目标语言的实际 token/字符；不要用 `length / 4` 推断中文。
3. **写估算器**：ASCII `/3.5`、非 ASCII 按 code point、每条消息固定开销、tools、图片、安全系数；纯函数、零依赖、可单测。
4. **发送前预检**：`estimate + 预留输出 > contextWindow` 就本地失败，detail 写清数值与建议。
5. **修分类器**：把该 provider 的超窗签名（业务码、`context_length_exceeded`、`maximum context length`、`413` 等，以真实返回为准）映射为 `CONTEXT_WINDOW_EXCEEDED`，并确保不可重试。
6. **测试三件套**：估算器边界、预检在 `fetch` 前失败且调用 0 次、分类器非重试；再跑全量。
7. **真正安装**：把新包装进 profile，用安装后的 `lib` 复验，不要只改源码。
8. **写清边界**：不自动裁剪；文档写明“需要 `compress` 或新会话”，并给出回滚方式。

## 文件

- `src/cloud-client.ts`：`estimateCloudTokens`、`classifyCloudError`
- `src/cloud-adapter.ts`：`#streamImpl` 预检、`#buildMessages` 注释
- `tests/cloud-client.test.mjs`：C-CLI16b / C-CLI40 / C-CLI41
- `tests/cloud-adapter.test.mjs`：C-ADP55 / C-ADP56
- `README.md`：v1.24.34 / v1.24.33 小节

## 回滚

- 代码：`git revert b9091a4`（或 checkout `c07ba27`）。
- 安装：把 profile 依赖指回 `file:H:/DeepSeek Harness/.study/marvis-pkgs/dsh-connect-marvis-1.24.32.tgz`，恢复 `package.json.pre-12433-1025` / `pnpm-lock.yaml.pre-12433-1025`，重新解包。
- 回滚后行为：3000101 重新变回可重试的 `GATEWAY_ERROR`，长中文会话会继续白重试一次后失败。
