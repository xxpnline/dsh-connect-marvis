# 架构与协议映射

## 1. 模块图（零外部依赖）

```
lib/index.js            插件入口：inject=['llm']，注册 adapter / configurable provider / model discovery
 ├─ config.js           Config（Standard Schema）+ 默认值归一化
 ├─ i18n.js             zh-CN / en 文案；locale 解析（--lang > config > settings > Intl）
 ├─ errors.js           错误码、MarvisError、HTTP status → code、finish failure 映射
 ├─ adapter.js          LlmAdapter 实现：prepareCall / listModels / resolveModel / stream
 │   ├─ tokens.js       token 优先级链、CDP 发现、0600 缓存、8 位掩码
 │   │   └─ cdp.js      /json/list、页面选择、Runtime.evaluate
 │   ├─ gateway.js      /health、WS connect、request/ack、事件分发
 │   │   └─ protocol.js  URL 构造、requestId、ack/event 判定、帧归属、usage 归一化
 │   ├─ stream-map.js   ag_ui 事件 → DSH StreamChunk
 │   ├─ flatten.js      DSH Message[] → 单条 prompt（角色标记 / 工具降级 / 截断 / 图片占位）
 │   ├─ models.js       模型目录（default + custom:<id>），context={contextWindow}
 │   └─ wallet.js       token.wallet、内存+磁盘节流、额度护栏
 └─ bin.js              CLI：doctor / wallet / models / login / version
```

依赖方向严格单向；`gateway → protocol`、`tokens → cdp`、`adapter → {gateway,stream-map,flatten,tokens,models,wallet}`。
没有 `@deepseek-ai/*` 裸 import：`MarvisAdapter` 是按运行时接口结构实现的普通类。

## 2. 一次问答的真实时序

```
stream(options)
  resolveToken(config → env → cache → CDP)
  GET /health?token=…                 → {code:0, agent_ready:true}
  [quotaGuard] GET token.wallet       → 低于 minAvail 直接 QUOTA（不开 socket）
  flatten(options)                     → 单条 message（≤48000 字节，超出从最旧截断）
  WS ws://127.0.0.1:10123/?token=…    → 只拼一个 query 参数
  request conversations.create {title} → ack data.data.conversation_id = conv_…
  request agent.run {conversation_id,message,response_id,attachments,mcp_manage_tools_enabled:true}
  ← event ag_ui_event …               （只收 conversation_id 与 response_id 都匹配的帧）
  ← event ag_ui_event …
  RUN_FINISHED / CUSTOM(message_complete) → 文本收尾 → usage → finish
```

- 每个请求一条独立 WS；socket 在流结束后关闭。
- `RUN_ERROR`、socket 关闭、超时、abort 都会以对象形式的 `FinishReason` 结束，**不会伪造文本**。
- 会话复用：进程内 `Map<sessionId, conversationId>`（上限 200）；`purpose` 调用（session-title）
  不复用；`RUN_ERROR` 时清掉该 session 的映射。

## 3. 帧映射（实测 13–14 帧的一轮问答）

公共键（每帧都有）：`conversation_id / event / response_id / seq / timestamp / trace_id / type`。

| `data.type` | 额外键 | 输出 |
| --- | --- | --- |
| `RUN_STARTED` | `metadata`, `threadId` | 无 |
| `REASONING_START` / `REASONING_END` | `messageId` | 无 |
| `REASONING_CONTENT` | `delta`, `messageId` | 仅 `showReasoning` 时作为 reasoning 增量 |
| `TEXT_MESSAGE_START` | `messageId`, `role` | `block-start{blockType:'text'}`（首次） |
| `TEXT_MESSAGE_CONTENT` | `delta`, `gateway_sent_at_ms`, `messageId` | `text-delta{index,text}` |
| `TEXT_MESSAGE_END` | `rawEvent`, `gateway_sent_at_ms`, `messageId` | 记录 usage；正文块延迟到 RUN_FINISHED 收尾 |
| `CUSTOM` (`message_complete`) | `name`, `value` | 与已流出文本对齐后补差集；无 delta 时整体补发 |
| `RUN_FINISHED` | `threadId` | 收尾 block-end → usage → `finish{kind:'stop'}` |

Usage 归一化（Marvis 把缓存计入 prompt，DSH 要求互斥计数）：

```
inputTokens     = input_tokens − cached_tokens
cacheReadTokens = cached_tokens
outputTokens    = output_tokens
reasoningTokens = thinking_tokens (缺省 0)
```

实测一轮：`26471 / 17408 / 16` → DSH `9063 / 17408 / 16`。

## 4. DSH 适配器契约（以运行中的 0.2.2-rc.5 为准）

```js
prepareCall(provider, model, signal?) -> {
  model: { provider, id, name, context: { contextWindow }, defaultMaxTokens },
  stream(options) -> AsyncIterable<StreamChunk>
}
stream(options) -> // block-start … text-delta … block-end … usage … finish
```

- 纯对象 adapter 必须实现 `prepareCall`；只继承 `LlmAdapter` 才有默认实现（运行时会报
  `registration.adapter.prepareCall is not a function`）。
- `context` 必须是 `{ contextWindow: number }`；传数字会报 `INVALID_MODEL_CONTEXT`。
- `finish.reason` 是对象：`{kind:'stop'}` / `{kind:'error',failure:{code}}` / `{kind:'aborted',…}`。
- 插件配置通过 `Config['~standard'].validate(raw)` 同步解析（cordis 4.1 的 Standard Schema）。

## 5. 设计取舍

| 取舍 | 原因 |
| --- | --- |
| 不 import `@deepseek-ai/dsh-llm` | profile 里 peer 可能解析到旧版（0.1.0-rc.8），结构实现即可 |
| 自带 Standard Schema 而非 schemastery | 零依赖；且 asar 内模块在 CLI/纯 node 下不可 import |
| 磁盘钱包节流 | 两个 CLI 进程必须共享同一个 60s 窗口才能证明“节流” |
| 正文块延迟到 RUN_FINISHED | Marvis 的 `CUSTOM(message_complete)` 可能补发正文，提前关闭块会重复 |
| 关闭码只作兜底 | 1005 → AUTH；其余 → TRANSPORT（实测坏 token 根本没建连；好 token 关闭码为 1006） |
