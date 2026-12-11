# 第三方 LLM provider × billion-context 适配技术清单

> **用途**：拿到一个新 DSH LLM provider 插件，按本清单逐项核对，能判断它**是否会在上下文窗口边界卡死**，以及缺什么。
> **配套文档**：根因与实现细节见 [BILLION-CONTEXT-ADAPTER.md](BILLION-CONTEXT-ADAPTER.md)。
> **版本**：v1.29.0 · 全部数字为本项目实测，非推测。

---

## A. 判定：你的插件属于哪种情况

先回答三个问题，决定后面要做什么。

### A1. 你的 provider 在模型描述里给出 `baseUrl` 了吗

```bash
grep -rn "baseUrl" <你的插件>/lib/*.js
```

| 结果 | bili 会接管吗 | 你需要做 |
|---|---|---|
| 有，且路径以 `/bili/` 开头 | **会** | 基本不用本篇，确保 `contextWindow` 声明正确即可 |
| 有，但指向自己的端点（`https://api.xxx.com`） | **不会** | 走 C 节 |
| 没有这个字段 | **不会** | 走 C 节 |

**判定依据**（bili 源码 `bili-DJX4ZYA5.js`）：

```js
function proxyBaseFromUrl(baseUrl) {
  const url = new URL(baseUrl)
  if (segments[0] !== 'bili') return void 0      // 路径必须是 /bili/...
  ...
}
function detectProxyBase(baseUrl) {
  if (process.env.BILLION_CONTEXT_PLUGIN === '0') return void 0
  return proxyBaseFromUrl(baseUrl) ?? proxyBaseFromEnv()   // 或显式设 BILLION_CONTEXT_PROXY
}
```

### A2. 原生压缩是否已被关闭

```bash
grep -A2 "compaction-basic" \
  ~/.dsh/profiles/desktop/node_modules/billion-context/dsh.bundle.patch.yml
# 期望看到： config: / auto: false
```

看到 `auto: false` → **宿主不会自动压缩**。这时如果 bili 也不接管，就必须你自己做。

### A3. 宿主 compaction 服务是否仍挂载

用 DSH Inspector（只读）：

```
cordis_inspect_query
  platform: host
  provider: Service
  method:   listService
  input:    { "service": "compaction" }
```

| 返回 | 含义 |
|---|---|
| 列出 `compactIfNeeded` / `compactNow` / `compactRegion` 签名 | **服务在**，可以用（走 C1） |
| 报服务不存在 | 只能用 C2 的本地摘要 |

> **关键**：`compaction-basic.auto: false` 关的是**一个实现的自动触发器**，不是 `ctx.compaction` 这个**服务接口**。这两件事必须分开看——把前者当成后者，就会得出"压缩能力完全没了"的错误结论。

---

## B. 症状自检：你的会话是否已经卡死

离线分析会话日志，**不需要发任何请求**：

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

| 结果 | 判断 |
|---|---|
| `折叠块 = 0` 且 `超窗 > 0` | **确诊**：从未被折叠过，就是本篇的问题 |
| `折叠块 > 0` | bili 或你的插件在折叠，检查 `contextWindow` 声明是否偏小 |
| `超窗 = 0` | 尚未触达边界，或仍在窗口内 |

**本项目实测样本**：一个 15MB 会话 → `超窗 10 次，折叠块 0`。

---

## C. 实现规格

### C1. 第一级：驱动宿主 compaction

```ts
const rescue = this.#resolveContextRescue?.()
if (rescue) {
  let folded = false
  try {
    folded = await rescue.rescue(sessionId, window, pressureTokens)
  } catch (error) {
    if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error
    folded = false                    // 服务坏了不能连累这一轮
  }
  if (folded) {
    const session = this.#resolveAgent?.(sessionId)?.session
    const messages = session?.deriveMessages?.()      // ← 必须重新推导
    if (Array.isArray(messages)) return { kind: 'folded', messages }
  }
}
```

| 规格项 | 要求 |
|---|---|
| 服务解析方式 | 鸭子类型 `ctx.get('compaction')`，**不要硬依赖** |
| 缺服务时 | 返回 `undefined`，**绝不抛错** |
| 折叠后 | 必须调 `deriveMessages()` 拿新消息，不能复用旧数组 |
| `compactRegion(start, end, ...)` | `start`/`end` 是 **surface 位置**，不是数值 seq |
| 区间约束 | 两端工具调用**必须配对平衡**；不能是 active/missing/reversed |
| 取消 | `ABORTED` 必须向上抛，不能吞掉 |

### C2. 第二级：本地分块摘要

| 参数 | 值 | 含义 |
|---|---|---|
| `FOLD_TARGET_FRACTION` | **0.60** | 折叠到窗口的 60% 就停 |
| `FOLD_CHUNK_FRACTION` | **0.35** | 单次摘要的输入上限 |
| `FOLD_MAX_ROUNDS` | **24** | 最多折叠轮数 |
| `RESCUE_MAX_ROUNDS` | **24** | 外层救援轮数 |

循环骨架：

```ts
while (before > target && rounds < FOLD_MAX_ROUNDS) {
  const cut = pickCut(messages, chunk)
  if (cut < 0 || cut >= messages.length) break
  const summary = await summarize(messages.slice(0, cut))
  messages = [summaryMessage(summary), ...messages.slice(cut)]
  rounds += 1
  before = estimate(messages)
}
```

### C3. 三个不可省的安全检查

| 检查 | 函数 | 不做的后果 |
|---|---|---|
| 切点不落在工具回复前 | `isSafeCut(messages, i)` | 工具调用与结果分离 → 上游 400 |
| 切片内工具配对平衡 | `isToolBalanced(slice)` | 上游复用 tool call id 时切出孤儿回复 → 400 |
| `keep` 非空 | `cut < messages.length` | 整段历史变一条摘要 → **当前问题丢失**，且仍超窗 |

### C4. 两个必须的前提

**① 预检与主判定同口径**

```ts
const preTokens = estimate(this.#buildMessages(options, images).messages, tools)
//                    ^^^^^^^^^^^^^^^^^^^^^ 必须是同一个构建函数、同一份 tools
```

本项目实测反例：原始 `687068`（判定放行）vs 构建后 `1144449`（判定超窗）。口径不一致会导致"预检说不超窗 → 不折叠 → 主判定超窗 → 直接拒绝"。

**② 摘要请求必须带用途标记，防递归**

```ts
if (options.purpose === 'compaction' || options.purpose === 'fold-summary') {
  return { kind: 'skipped', reason: 'nested' }
}
// 摘要请求自身： this.stream({ purpose: 'fold-summary', ... })
```

### C5. 单条消息过大：识别，而不是硬折

```ts
const oversized = oversizedIndexes(messages, chunkBudget, estimate)
if (oversized.length > 0) return { kind: 'skipped', reason: 'oversized-message' }
```

**理由**：一条消息若本身大于单块预算，摘要它的输入就是它自己。强行折叠只产出"一条摘要"，既丢内容又仍超窗。

---

## D. 拒绝文案规格

超窗拒绝是用户唯一能看到的信号，必须三段齐全。

| 段 | 内容 |
|---|---|
| 事实 | 估算 token / 预留输出 / 窗口 / 模型名 |
| 折叠状态 | 已尝试过？还是无法折叠？具体原因？ |
| 下一步 | 明确顺序，并说明"重复发送是否有效" |

`reason` → 文案映射（本项目实测有效）：

| `reason` | 应告诉用户 |
|---|---|
| `disabled` | 自动折叠已被关闭（写清配置项名） |
| `no-session` | 请求没有会话 id，拿不到可折叠历史 |
| `no-service` | 宿主没有提供 compaction 服务 |
| `no-history` | 历史里没有可折叠区间（都在保留范围内） |
| `summary-failed` | 摘要生成失败 |
| `oversized-message` | **有一条消息本身超上限，折叠无法变小 → 删改该消息或换大窗口模型** |
| `rescue-failed` | 折叠过程出错 |
| （已尝试过折叠） | **重复发送不会有不同结果**，请手动压缩或换模型 |

最后两条尤其重要：它们阻止用户在"再点一次发送"上浪费时间。

---

## E. 验收清单

### E1. 7 类必测场景

| 编号 | 场景 | 期望 |
|---|---|---|
| RES-01 | 宿主能折叠 | 折叠一次 → 重发成功 → `finish: stop` |
| RES-02 | 宿主不能折叠 | 拒绝，文案含原因 + `compress` 指引 |
| RES-03 | 宿主没有服务 | 不抛错，仍走第二级 |
| RES-04 | 摘要请求自身 | `purpose=fold-summary` → 永不再次折叠 |
| RES-05 | 请求本来就放得下 | 一次都不折叠，一次 HTTP |
| RES-06 | 无宿主服务时的本地折叠 | 至少一次摘要请求 |
| RES-09 | 单条消息超大 | 文案明确说"无法折叠" |

### E2. 变异测试（**不可省**）

```bash
# 把救援整个关掉
node -e "把 foldHistory 调用替换成恒返回 skipped"
npm run build && node --test tests/*.test.mjs
# 期望：多条失败
```

本项目实测：**模拟 v1.28.0（完全没有 rescue）→ pass 4 / fail 5**。

> 如果关掉功能后测试仍然全绿，**说明测试是摆设**，必须重写。

### E3. 规模验证

用与真实故障会话同量级的历史（本项目：120 条 / 约 68 万 token）：

```
httpCalls=6, summaries=6, outcome=stop     ✅ 被救回
```

对比修复前：同样输入 → `CONTEXT_WINDOW_EXCEEDED`，此后永久卡死。

### E4. 打勾总表

```
[ ] A1 我的 provider 有 /bili/ 形式的 baseUrl 吗？
[ ] A2 确认了 compaction-basic.auto 是否被关
[ ] A3 用 Inspector 确认了 compaction 服务是否仍挂载
[ ] B  用离线片段确认了症状（折叠块=0 且 超窗>0）

[ ] C1 能通过 ctx.get('compaction') 拿到宿主服务
[ ] C1 折叠后调用 deriveMessages() 重新推导消息
[ ] C1 缺服务时返回 undefined，不抛错
[ ] C2 折叠参数：目标 60% / 单块 35% / 最多 24 轮
[ ] C3 切点避免切断工具对
[ ] C3 切片工具配对平衡
[ ] C3 keep 非空
[ ] C4 预检与主判定用同一个构建函数
[ ] C4 摘要请求带 purpose 标记
[ ] C4 摘要同时收 reasoning-delta（推理模型只答在 reasoning 里）

[ ] C5 单条消息过大被单独识别
[ ] D  拒绝文案三段齐全，且区分"折叠过没有"
[ ] E1 7 类场景全测
[ ] E2 变异测试：关掉功能后测试变红
[ ] E2 变异测试：撤掉 reasoning 回退后测试变红
[ ] 验证「用户真的拿到了回答」，而不只是「没有报错」
[ ] E3 用真实量级跑过
```

---

## F. 已知陷阱（本项目真实踩过）

| # | 陷阱 | 正确做法 |
|---|---|---|
| 1 | **在 A provider 上有效 ≠ 在 B 上也有效** | 验证"某组件是否接管"必须看它**自己的判定条件**，不能从别处外推 |
| 2 | 把请求块包进 `for(;;)` | 内层 `catch` 的 `return` 语义会变，429 被重分类成 `TRANSPORT`。改控制流前先跑全量测试 |
| 3 | 要求"剩余尾部足够小"才允许切 | 长历史里永远不成立，`cut` 恒为 -1。正确判据是"头部够一块就切" |
| 4 | 测试 fixture 没真正超窗 | 80 条 × 6 万字符 = 68 万 token < 100 万窗口。写超窗测试前先打印实际估算值 |
| 5 | 断言落在"摘要请求的形态"上 | 摘要请求**本应**包含旧历史。断言要落在不变量上（"最终这轮不能超窗"） |
| 6 | 把 `auto: false` 当成"压缩能力没了" | 它只关自动触发器，`ctx.compaction` 服务仍在 |
| 7 | 折叠后复用旧消息数组 | 折叠改的是宿主 surface，必须 `deriveMessages()` 重新拿 |
| 8 | **摘要只收 `text-delta`** | 推理模型的答复常在 `reasoning_content`。实测一个会话 reasoning 55.5 万字符 vs text 5.3 万（10:1），只收 text 等于拿到空摘要，折叠白做。**reasoning-delta 也要收，且 fold 请求要无视"显示推理"开关** |
| 9 | 摘要请求的 finish 被当成本轮结果 | 摘要是一次内部调用。要区分"这是摘要响应"与"这是用户这一轮的答案"，否则用户拿到空回复却显示成功 |
| 10 | 用 `/摘要/` 这种宽泛正则在测试里区分摘要请求 | 历史正文里出现同样的字就会误判。用摘要指令里的**独特长句**做标记 |
| 11 | **摘要请求不带 `system`** | 它是一次普通模型调用。缺 system 等于让端点回答「把上面压缩一下」而没有角色约束，实测容易返回空或跑题。转发 `options.system` |
| 12 | 审计时把「分析脚本自己的源码」当成会话内容 | 脚本里含 `CONTEXT_WINDOW_EXCEEDED` 字样，被 write 工具参数写进了会话，于是误报「1338 万 token 未折叠」。只统计 `assistant/attempt` 里真实的 `finish:error` 事件 |
| 13 | 用「安装后没有新报错」证明修好了 | 也可能是根本没人跑到那个规模。本项目实测：安装后 0 个会话被创建。必须用离线仿真补证据 |

---

## F2. 实测上限（本项目自己跑出来的数字）

用安装后的适配器，在带 system prompt + tools、且摘要只答在 reasoning 里的条件下测：

| 输入 | 超出窗口 | 折叠轮数 | 最终请求 | 答案 | 耗时 |
|---|---|---|---|---|---|
| 12,602,087 tokens | 12.6x | 35 | 299,620 | 拿到 | 11.4s |

结论：千万级输入可以跑通。代价是**每轮折叠 = 一次模型调用**，
所以超窗越严重等待越久（12.6 倍窗口约 11 秒）。

优化方向（未做，需先测量）：`FOLD_CHUNK_FRACTION` 从 0.35 提到 0.5，
同一输入从 35 轮降到 25 轮。该常数没有测量依据记录，改动前应先在真实端点上验证
单次摘要请求仍能被接受。

## G. 诊断速查

```bash
# 1. bili 的接管判定（关键早退）
grep -o "proxyBaseForCtx(ctx[^)]*)" \
  ~/.dsh/profiles/desktop/node_modules/billion-context/dist/chunks/*.js | head

# 2. 原生压缩是否被关
grep -A2 "compaction-basic" \
  ~/.dsh/profiles/desktop/node_modules/billion-context/dsh.bundle.patch.yml

# 3. 会话是否卡死（离线，不发请求）
#    见 B 节的 node 片段

# 4. 宿主 compaction 是否可用
#    cordis_inspect_query: host / Service / listService  service="compaction"
```

**bili 的相关环境变量**（诊断用，不是解法）：

| 变量 | 作用 |
|---|---|
| `BILLION_CONTEXT_PLUGIN=0` | 让 `detectProxyBase` 直接返回 undefined（彻底不接管） |
| `BILLION_CONTEXT_PROXY` | 显式指定代理地址 |
| `BILI_NON_HTTP_PROVIDERS` | 非 HTTP provider 的豁免名单（**只是让 bili 不拒绝，不产生折叠**） |

---

## H. 参考坐标（本项目实现）

| 文件 | 行数 | 职责 |
|---|---|---|
| `src/context-rescue.ts` | 267 | 驱动宿主 `compactRegion` |
| `src/local-fold.ts` | 433 | 分块摘要折叠引擎 |
| `src/cloud-adapter.ts` | — | `#foldHistory` / `#foldLocally` / `#summarize` |
| `src/errors.ts` | — | `overflowAdvice` / `contextOverflowDetail` |
| `tests/cloud-rescue.test.mjs` | 331 | 9 条，含变异测试 |

救援设计移植自 `dsh-connect-workbuddy` 的 `context-rescue.ts`（MIT, LaoDing）；分块边界参数与工具平衡判据来自该项目对真实会话的测量。