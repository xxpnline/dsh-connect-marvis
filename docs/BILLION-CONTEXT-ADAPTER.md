# 在 billion-context（bili）profile 上让第三方 LLM provider 活过上下文窗口

> **适用对象**：任何为 DeepSeek Harness（DSH）注册 LLM provider 的插件作者。
> **要解决的问题**：装了 `billion-context` 之后，你的 provider 会在上下文窗口边界"卡死"——
> 不是报错一次，而是**从那一刻起每一轮都被拒绝，且没有任何自动恢复**。
> **本文结论**：你必须自己实现超窗救援。bili 不会替你折叠，而它会同时关掉宿主的自动压缩。
>
> 版本：v1.29.0 · 实测环境：Windows 11 / DSH desktop profile / billion-context v 见 `~/.dsh/profiles/desktop/node_modules/billion-context/package.json`

---

## 1. 症状与误判

### 1.1 用户看到的现象

- DSH 原生 `deepseek` provider：对话可以跑到几百万 token，历史被自动折叠，不会断。
- 换成你的第三方 provider：**一到窗口上限（例如 100 万）就"死了"**，之后每一轮都是同一个错误。
- 重启 DSH 无效；新开会话正常；旧会话只要再发一句就复现。

### 1.2 第一个错误结论："这是模型窗口不够"

不成立。证据：

```
同一台机器、同一份历史 → 原生 provider 能继续，你的 provider 不能。
```

区别不在模型，在**谁负责折叠历史**。

### 1.3 第二个错误结论："billion-context 会替所有 provider 折叠"

这是最常见的误判，也是本项目 v1.28.0 真实犯过的错。**bili 只对它能代理的 provider 生效。**

---

## 2. 根因：两个插件互相信任，结果谁都没做

### 2.1 责任链

DSH 里"历史太长怎么办"有三个可能的承担者，它们**互斥且都需要显式声明**：

| 承担者 | 由谁启用 | 在 bili profile 里的状态 |
|---|---|---|
| DSH 原生自动压缩（`compaction-basic`） | DSH 默认开启 | **被 bili 主动关闭**（`auto: false`） |
| bili 自己的折叠 | bili，但**有前置条件** | 条件不满足 → **不接管** |
| 你的 provider 插件 | 你自己 | **默认什么都没做** |

三个都是"关" → 会话必死。

### 2.2 bili 关闭原生压缩的证据

`billion-context/dsh.bundle.patch.yml`：

```yaml
- id: compaction-basic
  config:
    auto: false

- id: command-compact
  disabled: true
```

注意它同时禁掉了 `/compact` 命令。这条也解释了为什么用户手上那个"手动压缩"的逃生门在 bili profile 里也不可用。

### 2.3 bili 拒绝接管你的 provider 的证据

`billion-context/dist/chunks/bili-7B4Q5ZGR.js` 中的所有权判定：

```js
const ownsCompaction = async (ctx, branchEntries) => {
  const proxyBase = proxyBaseForCtx(ctx, branchEntries)
  if (proxyBase === void 0) return false          // ← 关键早退
  ...
}
```

而 `proxyBase` 的来源（`bili-DJX4ZYA5.js`）：

```js
function proxyBaseFromUrl(baseUrl) {
  const url = new URL(baseUrl)
  const segments = url.pathname.split('/').filter(s => s.length > 0)
  if (segments[0] !== 'bili') return void 0        // 路径必须以 /bili/ 开头
  ...
}
function detectProxyBase(baseUrl) {
  if (process.env.BILLION_CONTEXT_PLUGIN === '0') return void 0
  return proxyBaseFromUrl(baseUrl) ?? proxyBaseFromEnv()
}
```

**判定链条**：

1. 你的 provider 必须在模型描述里给出 `baseUrl`；
2. 那个 `baseUrl` 还必须是 HTTP(S) 且路径是 `/bili/...`（或设置了 `BILLION_CONTEXT_PROXY`）；
3. 否则 `proxyBase === undefined` → `ownsCompaction` 返回 `false` → **bili 完全不接管**。

**绝大多数第三方插件不满足**：它们的 provider 直接调自己的 SDK / WebSocket / 私有协议，
模型描述里根本没有 `baseUrl` 字段。

### 2.4 一个关键的次要发现

`ownsCompaction` 里还有这么一段：

```js
const baseUrl = ctx?.model?.baseUrl
if (typeof baseUrl === 'string' && !/^https?:\/\//i.test(baseUrl)) {
  const provider = ctx?.model?.provider
  if (!nonHttpProvidersFromEnv().has(provider)) return false
}
```

`nonHttpProvidersFromEnv()` 读的是环境变量：

```js
function nonHttpProvidersFromEnv(env = process.env) {
  const out = new Set
  for (const raw of env.BILI_NON_HTTP_PROVIDERS?.split(',') ?? []) { ... }
  return out
}
```

**这是 bili 官方为"非 HTTP provider"预留的豁免开关。** 但它只是让 bili 不拒绝——
真正让 provider 被代理折叠，仍然需要 `proxyBase`。对本文的场景（插件自己调私有协议），
设这个变量**不会**带来折叠，只会让 bili 更晚返回 `false`。可作诊断，不可当解法。

---

## 3. 宿主仍然提供了什么

这是修复的关键：**bili 关掉的是"自动触发"，不是服务本身。**

用 DSH Inspector 可以直接确认（`cordis_inspect_query`，host / Service / `compaction`）：

```
compaction: Abstract compaction service.
  compactIfNeeded(agent, trigger, signal)
  compactNow(agent, signal, sourceCommandId?)
  compactRegion(start, end, agent, signal?)      ← 这个还能用
```

`compaction-basic` 是**一个实现**的配置行；`ctx.compaction` 是**服务接口**。
关掉前者的 `auto` 不会卸载后者——只要 profile 里还有任何 compaction 实现被加载。

所以正确的救援路径是：

> **由 provider 插件在"确认超窗"的那一刻，主动调用宿主的 `compaction.compactRegion`，
> 折叠一段历史，然后用变小的历史重发这一轮。**

---

## 4. 实现方案

### 4.1 两级救援（推荐）

```
请求生成
   │
   ├─ 估算 prompt + maxOutput
   │
   ├─ ≤ 窗口 → 正常发送
   │
   └─ > 窗口（确认超窗）
        │
        ├─ 第一级：宿主 compaction 服务是否存在？
        │     ├─ 是 → compactRegion 折叠 → 重新推导消息 → 回到"估算"
        │     └─ 失败/不存在 ↓
        │
        ├─ 第二级：自己调模型做摘要折叠 → 回到"估算"
        │
        └─ 都不可行 → 诚实拒绝 + 可行动文案
```

**为什么必须两级**：第一级依赖宿主 compose 了 compaction 实现；第二级保证在
"宿主也没有"的极端 profile 上仍然能活。本文的场景里第一级通常是**有服务但用不上**
（见 4.2 的坑），所以第二级才是主力。

### 4.2 第一级：驱动宿主 compaction

```ts
const rescue = this.#resolveContextRescue?.()
if (rescue) {
  let folded = false
  try {
    folded = await rescue.rescue(sessionId, window, pressureTokens)
  } catch (error) {
    if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error
    folded = false                       // 服务坏了不能连累这一轮
  }
  if (folded) {
    // 必须重新推导消息：折叠改变的是宿主的 surface，不是你手里的数组
    const session = this.#resolveAgent?.(sessionId)?.session
    const messages = session?.deriveMessages?.()
    if (Array.isArray(messages)) return { kind: 'folded', messages }
  }
}
```

服务通过鸭子类型解析，**不要硬依赖**（下面 §6.1 给出完整代码）：

```ts
function readService<T>(context, name: string): T | undefined {
  const getter = context?.get
  if (typeof getter !== 'function') return undefined
  try { return getter.call(context, name) ?? undefined } catch { return undefined }
}
```

`compactRegion(start, end, agent, signal)` 的约束（来自服务文档，必须遵守）：

- `start`/`end` 是 **surface 位置**，不是数值 seq；
- 两端必须**工具调用配对平衡**，否则拒绝；
- 区间不能是 active / missing / reversed；
- 成功后宿主的 `deriveMessages()` 才会反映新的大小。

### 4.3 第二级：本地摘要折叠（主力）

**不要**把整段历史一次性摘要——会丢掉当前问题。正确做法是**分块**：

```
窗口 W
├─ 目标：折叠到 target = W × 0.60
├─ 单块上限：chunk = W × 0.35
└─ 保留尾部：tail ≈ W × 0.35
```

核心循环（完整实现在 `src/cloud-adapter.ts#foldLocally`）：

```ts
while (before > target && rounds < FOLD_MAX_ROUNDS) {
  const pinned = pinnedIndexes(messages)          // 不能动的消息（系统/当前轮）
  let cut = -1
  for (let i = 1; i < messages.length; i += 1) {
    if (pinned.has(i)) continue
    if (!isSafeCut(messages, i)) continue         // 不能在工具回复前切
    if (estimate(messages.slice(0, i)) > chunkBudget) { cut = i; break }
  }
  if (cut < 0) { /* 回退：取一半 */ }
  if (cut >= messages.length) break               // keep 不能为空
  const summary = await summarize(messages.slice(0, cut))
  messages = applyFold(summary, messages.slice(cut))
  before = estimate(messages)
}
```

**三个必须做的安全检查**（每一个都对应一个真实故障）：

| 检查 | 不做的后果 |
|---|---|
| `isSafeCut(messages, i)` | 在工具回复前切断 → 工具调用与结果分离 → 上游 400 |
| `isToolBalanced(slice)` | 上游复用 tool call id 时切出孤儿回复 → 400 |
| `cut < messages.length` | `keep` 为空 → 整段历史变成一条摘要 → **当前问题丢失**，且仍然超窗 |

### 4.4 超窗预检必须和主判定用同一口径

```ts
const preTokens = estimate(this.#buildMessages(options, images).messages, tools)
if (preTokens + maxTokens <= window) break          // 放得下，不折叠
```

**坑**：如果预检估算的消息列表和真正发送的列表不同（例如预检用原始 `options.messages`，
发送用 `buildMessages` 之后的结果），会出现"预检说不超窗 → 不折叠 → 主判定说超窗 → 直接拒绝"。
本项目实测：原始 687068 tokens（判定放行），构建后 1144449 tokens（判定超窗）。
**两处必须调用同一个构建函数、传同一个 tools。**

### 4.5 折叠请求必须带"用途标记"防止递归

折叠需要调一次模型（做摘要），而这次调用**又会进入你的 stream 入口**。没有守卫就是无限递归。

```ts
if (options.purpose === 'compaction' || options.purpose === 'fold-summary') {
  return { kind: 'skipped', reason: 'nested' }
}
```

并且摘要请求自己命名为 `purpose: 'fold-summary'`。

### 4.6 单条消息过大是**不可折叠**的，要单独识别

```ts
const oversized = oversizedIndexes(messages, chunkBudget, estimate)
if (oversized.length > 0) return { kind: 'skipped', reason: 'oversized-message' }
```

理由：如果一条消息本身大于单块预算，摘要它的输入就是它自己——折叠不会让它变小，
强行折叠只会产出"一条摘要"这种既丢内容又仍然超窗的结果。

---

## 5. 拒绝文案：必须可行动

超窗拒绝是用户唯一能看到的信号。**只说"超出上下文"等于让用户自己猜。**

必须包含三段：

1. **事实**：估算多少 token、预留多少、窗口多少、哪个模型；
2. **这次自动折叠发生了什么**（见下表）；
3. **下一步怎么做**，且要说清顺序。

`overflowAdvice(attempted, reason)` 的映射表（实测有效）：

| `reason` | 文案给用户的信息 |
|---|---|
| `disabled` | 自动折叠已被关闭（配置项名） |
| `no-session` | 请求没有会话 id，拿不到可折叠的历史 |
| `no-service` | 宿主没有提供 compaction 服务 |
| `no-history` | 历史里没有可折叠区间（都在保留范围内） |
| `summary-failed` | 摘要生成失败 |
| `oversized-message` | **有一条消息本身超上限，折叠无法让它变小 → 只能删改该消息或换大窗口模型** |
| 已尝试过折叠 | **重复发送不会有不同结果**，请手动压缩或换模型 |

最后两条尤其重要：它们阻止用户在"再点一次发送"上浪费时间。

---

## 6. 可直接抄的代码骨架

### 6.1 服务解析（鸭子类型，零宿主 import）

```ts
export interface RescueTokenMeter { measure(session: RescueSession): RescueMeasurement }
export interface RescueCompaction {
  compactRegion(start: number, end: number, agent: RescueAgent, signal?: AbortSignal): Promise<unknown>
}
export interface RescueAgents { get(id: string): RescueAgent | undefined }

function readService<T>(context: unknown, name: string): T | undefined {
  const getter = (context as { get?: (k: string) => unknown } | null)?.get
  if (typeof getter !== 'function') return undefined
  try { return (getter.call(context, name) as T | undefined) ?? undefined } catch { return undefined }
}

// 注意：这三个服务都不是 DSH 的硬依赖，缺任何一个都必须退化成 inert，绝不抛错
const deps = () => ({
  meter:      readService<RescueTokenMeter>(ctx, 'tokenMeter'),
  compaction: readService<RescueCompaction>(ctx, 'compaction'),
  agents:     readService<RescueAgents>(ctx, 'agents'),
})
```

### 6.2 折叠主循环（骨架）

```ts
async function foldLocally(messages, window, pressure, callModel) {
  const target = Math.floor(window * 0.60)
  const chunk  = Math.floor(window * 0.35)
  if (oversizedIndexes(messages, chunk, estimate).length) return { skipped: 'oversized-message' }

  let rounds = 0
  let before = pressure
  while (before > target && rounds < 24) {
    const cut = pickCut(messages, chunk)          // 见 4.3 的循环
    if (cut < 0 || cut >= messages.length) return { skipped: 'no-history' }
    const summary = await callModel(messages.slice(0, cut), summarizeInstruction())
    if (!summary.trim()) return { skipped: 'summary-failed' }
    messages = [summaryMessage(summary), ...messages.slice(cut)]
    rounds += 1
    before = estimate(messages)
  }
  return rounds ? { folded: messages } : { skipped: 'no-history' }
}
```

### 6.3 摘要指令（实测有效的中文版本）

要点：**明确区分"要保留的"和"要丢掉的"**，特别是工具输出。

```
把上面这段较早的对话压缩成一段结构化摘要，供之后继续工作使用。
保留：用户的目标与约束、已确认的结论与决定、已做过的改动（文件名/函数名）、
未解决的错误与待办、关键数值与路径。
注意上面大部分内容可能是工具返回的源码、日志或文件正文：
这些只保留"哪个文件/命令、结论是什么"，不要复述源码或日志原文，不要贴代码块。
```

**为什么这句重要**：实测一个真实的 200 条消息块中，64% 是工具结果，最大的一条是 25KB
源码被逐字回显。旧指令只说"丢弃冗长引用"，模型会理解成"散文层面的建议"，于是摘要
仍然被源码撑满，几乎没缩小。

---

## 7. 验证方法（不需要真机网络）

这是本文最有价值的部分：**整套逻辑可以在完全不联网的情况下验证。**

### 7.1 用假端点驱动真实代码路径

```js
const adapter = new YourAdapter({
  credentials: () => ({ /* fake */ }),
  fetchImpl: async (url, init) => {
    calls.push(String(init?.body))
    return new Response([
      `data: {"choices":[{"delta":{"content":"摘要"}}]}\n\n`,
      `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n`,
    ].join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  },
})
```

假端点**必须复刻**真实服务的关键拒绝规则（超窗码、孤儿消息码），否则测试无意义。

### 7.2 必须覆盖的 5 类场景

| 编号 | 场景 | 期望 |
|---|---|---|
| RES-01 | 宿主能折叠 | 折叠一次 → 重发成功 → `finish: stop` |
| RES-02 | 宿主不能折叠 | 拒绝，文案含原因 + `compress` 指引 |
| RES-03 | 宿主没有服务 | 不抛错，仍走第二级 |
| RES-04 | 摘要请求自身 | `purpose=fold-summary` → 永不再次折叠 |
| RES-05 | 请求本来就放得下 | 一次都不折叠，一次 HTTP |
| RES-06 | 无宿主服务时的本地折叠 | 至少一次摘要请求 |
| RES-09 | 单条消息超大 | 文案明确说"无法折叠" |

### 7.3 变异测试：证明测试真的能抓到回归

**这一步不能省**。把救援整个关掉，看测试是否变红：

```bash
node -e "把 foldHistory 调用替换成恒返回 skipped"
npm run build && node --test tests/*.test.mjs
# 期望：5 条失败
```

本项目实测结果：

```
模拟 v1.28.0（完全没有 rescue）→ pass 4 / fail 5   ✅ 测试有效
```

如果关掉功能测试仍然全绿，**说明测试是摆设**，必须重写。

### 7.4 规模验证

用一个和真实故障会话同量级的历史跑一遍：

```
120 条消息（约 68 万 token）
→ httpCalls=6, summaries=6, outcome=stop    ✅ 被救回来
```

对比修复前：同样输入 → `CONTEXT_WINDOW_EXCEEDED`，之后永久卡死。

---

## 8. 反面教材：本项目真实犯过的 5 个错

写下来是因为它们都很容易再犯。

### 8.1 把"在 A 上有效"当成"在 B 上也有效"

v1.28.0 的提交说明写着：

> 本 profile 的 billion-context 已经正常在做历史折叠（实测当前会话有 2 个压缩块）

**那个会话跑的是 DSH 原生 provider。** 在 Marvis 会话上 bili 从未接管。
一次"看起来成立"的观察，导致了 433 行救援代码被删。

**教训**：验证"某个组件是否接管"必须看**它自己的判定条件**，不能从"另一个 provider 上有效"外推。

### 8.2 把错误包进循环里

把整个请求块包进 `for(;;)` 后，内层 `catch` 里的 `return` 语义变了：
一个 429 被外层 catch 重新分类成 `TRANSPORT`。

**教训**：改控制流前先跑全量测试。本项目就是因为 `C-ADP43c` 失败才发现。

### 8.3 要求"剩余尾部足够小"才允许切

第一版切点选择写的是：

```ts
if (estimate(messages.slice(i)) > tailKeep) continue   // 尾段必须小于 W×0.35
```

真实长历史里**永远不成立**（79 条消息远超 1/3 窗口），于是每个候选都被跳过，
`cut` 恒为 -1，救援报告"没有可折叠区间"却什么也没折。

**教训**：正确的判据是"头部够一块就切"，而不是"尾部够小才切"。

### 8.4 测试 fixture 没有真正超窗

第一版测试用 80 条 × 6 万字符 = 68 万 token，**小于 100 万窗口**，
所以代码"跳过折叠、正常发送"是对的，但测试断言"必须折叠"——测试本身错了。

**教训**：写超窗测试前先打印实际估算值，确认它真的超过窗口。

### 8.5 断言写在"摘要请求的形态"上

摘要请求**本来就应该**包含旧历史（那是它的工作）。断言"任何请求都不能含原文"必然失败。

**教训**：断言要落在**不变量**上（"最终这一轮不能超窗"），不是落在实现细节上。

---

## 9. 检查清单（给你的插件用）

复制这段，逐条打勾：

```
[ ] 我的 provider 在模型描述里给出 baseUrl 了吗？
      有且是 /bili/... → bili 可能接管，本文大部分内容不适用
      没有 → 继续下面

[ ] 我实现超窗预检了吗？预检和主判定用同一个构建函数吗？
[ ] 预检发现超窗时，我尝试折叠，还是直接拒绝？
[ ] 第一级：我能通过 ctx.get('compaction') 拿到宿主服务吗？
      拿到了 → 调 compactRegion 后**重新推导消息**
      拿不到 → 走第二级

[ ] 第二级：我自己能做摘要折叠吗？
[ ] 折叠切点是否避免了：切断工具对 / 孤儿回复 / keep 为空？
[ ] 折叠请求是否带了 purpose 标记，防止递归？
[ ] 单条消息过大是否单独识别，而不是死循环？

[ ] 拒绝文案是否说明了：用量、折叠是否已尝试、下一步做什么？
[ ] 测试覆盖了 §7.2 的 7 类场景吗？
[ ] 做过变异测试吗？（关掉功能 → 测试必须变红）
[ ] 用真实量级的历史跑过吗？
```

---

## 10. 附：诊断速查

**判断 bili 到底有没有接管你的 provider**：

```bash
# 1. 你的模型描述里有没有 baseUrl？
grep -rn "baseUrl" <你的插件>/lib/*.js

# 2. bili 的接管判定（关键行）
grep -o "proxyBaseForCtx(ctx[^)]*)" \
  ~/.dsh/profiles/desktop/node_modules/billion-context/dist/chunks/*.js | head

# 3. 原生压缩是否被关（应该看到 auto: false）
grep -A2 "compaction-basic" \
  ~/.dsh/profiles/desktop/node_modules/billion-context/dsh.bundle.patch.yml

# 4. 宿主 compaction 服务是否仍挂载（DSH Inspector）
#    cordis_inspect_query: host / Service / listService  service="compaction"
#    能列出 compactRegion 签名 → 服务在，可以用
```

**判断你的会话是否已经卡死**（离线分析，不需要发请求）：

```bash
node -e '
const fs=require("fs");
const lines=fs.readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean);
let overflow=0, folds=0;
for (const l of lines) {
  if (l.includes("CONTEXT_WINDOW_EXCEEDED")) overflow++;
  if (/plugin_fold|compress_block/.test(l)) folds++;
}
console.log("超窗次数:", overflow, "折叠块:", folds);
' <session.jsonl>
```

`折叠块 = 0 且超窗次数 > 0` → 你的会话从未被折叠过，就是本文描述的症状。

---

## 11. 许可与出处

本文的救援设计移植自 `dsh-connect-workbuddy` 的 `context-rescue.ts`（MIT, LaoDing），
分块摘要的边界参数与工具平衡判据来自该项目对真实会话的测量。

- 本项目实现：`src/context-rescue.ts`（267 行）、`src/local-fold.ts`（433 行）
- 接线位置：`src/cloud-adapter.ts#foldHistory` / `#foldLocally` / `#summarize`
- 文案：`src/errors.ts#overflowAdvice`、`#contextOverflowDetail`
- 测试：`tests/cloud-rescue.test.mjs`（9 条，含变异测试）