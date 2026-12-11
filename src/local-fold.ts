/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Adapter-local history folding for a CONFIRMED context overflow (v1.26.0).
 *
 * WHY THIS EXISTS — the measured reason v1.25.0's host rescue never fired.
 *
 * On a `@deepseek-ai/dsh-web-app` profile the host DISABLES its host-plane compaction rows
 * and re-mounts the same plugins inside each Agent preset's isolation scope:
 *
 *   dsh-web-app/cordis.patch.yml      -> - id: compaction-basic / disabled: true
 *   dsh-web-app/presets/standard.patch.yml
 *                                     -> - id: compaction
 *                                          isolate: { compaction: true }
 *
 * Cordis resolves a service through the isolation label of the READING context
 * (`_getImpl: this.ctx[symbols.isolate][name]`), so a plugin on the host plane asking for
 * `ctx.get('compaction')` receives `undefined` — while `tokenMeter` and `agents` stay on
 * the host plane and DO resolve. The three-service rescue therefore aborted at its first
 * gate. Measured 2026-12-07 on eight real sessions: every `marvis-cloud`
 * CONTEXT_WINDOW_EXCEEDED was preceded by ZERO `compaction/start` events.
 *
 * So the fold has to happen where the whole history already is: in the adapter's own request
 * construction. This module is the pure half — split planning, the summarization prompt, and
 * reassembly — so the dangerous part (which messages may be cut, and what replaces them) is
 * testable without a host, a network, or an LLM.
 *
 * Every constant mirrors the measured host/workbuddy design (context-rescue.ts), because the
 * shape those numbers were tuned for is the same shape here: fold the OLDEST history until
 * the request comfortably fits, never touch the tail the user is working in.
 *
 * @module dsh-connect-marvis/local-fold
 */

/** A DSH message, narrowed to what folding reads and preserves. */
export interface FoldableMessage {
  role?: string
  content?: unknown
  toolCallId?: string
  isError?: boolean
  [field: string]: unknown
}

/** Share of the window one summary chunk may consume. */
export const FOLD_CHUNK_FRACTION = 0.35

/** Post-fold target: comfortably below the window the route allows. */
export const FOLD_TARGET_FRACTION = 0.6

/** The most recent history the fold always keeps, whatever it costs (bounded by the tail budget). */
export const FOLD_TAIL_FRACTION = 0.35

/**
 * A single fold loop never summarizes more than this many chunks.
 *
 * v1.27.2: raised from 8. The ceiling exists to bound wasted work, but a session with a very
 * large history needs one round per chunk of ~35% of the window, and 8 rounds cannot cover more
 * than ~2.8 windows. Measured: session-0f202e0a held 4.36M tokens — over 12 windows — and every
 * round folded a legal 126-message chunk while 4671 messages stayed behind, so 8 rounds ended
 * with the request still too large.
 *
 * 24 rounds covers ~8.4 windows and still stops: a fold that makes no progress breaks out
 * earlier via the progress guard, so a bigger ceiling cannot turn a broken fold into a loop.
 */
export const FOLD_MAX_ROUNDS = 24

/**
 * Whether a cut immediately BEFORE `index` is safe.
 *
 * A cut splits the history into "summarized" and "kept". Two things must survive:
 *
 * 1. **Tool pairing.** A `tool` message answers an assistant `tool-call`. If the call is
 *    summarized away but its result stays, the request is malformed: the endpoint rejects an
 *    orphan tool message, and the fold would have caused the very failure it exists to avoid.
 * 2. **A non-empty tail.** Cutting at the very end leaves nothing to answer.
 *
 * @param messages - the full message list.
 * @param index - candidate cut position (messages before it are summarized).
 * @returns whether cutting there is legal.
 */
export function isSafeCut(messages: readonly FoldableMessage[], index: number): boolean {
  if (index <= 0 || index >= messages.length) return false
  // The kept side must not begin with a tool reply: its assistant tool-call is on the
  // SUMMARIZED side, so the call would be gone and the reply would orphan. The pair has to
  // travel together, which means the only legal cuts are immediately BEFORE a non-tool message
  // (a user turn, or the assistant message that opens the pair).
  return messages[index]?.role !== 'tool'
}

/**
 * Whether every tool reply in this slice is answered by a tool call that is ALSO in the slice.
 *
 * WHY THIS EXISTS (v1.27.0). Cutting only before a non-tool message is necessary and — on
 * well-formed history — sufficient. Real DSH transcripts break the assumption behind it: the
 * upstream REUSES tool call ids across a session. Measured over 799 archived sessions, 8 of them
 * contain ids that appear three times (one call, two results), roughly 158 ids each.
 *
 * With a reused id, summarizing the FIRST occurrence away leaves the SECOND result naming a
 * call that no longer exists in the request, and the gateway refuses the whole turn with
 * "orphan tool message" (code 11111). That is exactly how 7 real sessions failed after a fold.
 *
 * So the cut rule cannot reason about ids at all. What matters is structure: in the resulting
 * list, count the tool calls with a given id and the tool replies with it. A list where every id
 * has at least as many calls as replies is well formed, whatever the ids repeat.
 *
 * @param messages - the exact list that would be sent.
 * @returns true when no reply is orphaned.
 */
export function isToolBalanced(messages: readonly FoldableMessage[]): boolean {
  const pending = new Map<string, number>()
  for (const message of messages) {
    if (message?.role === 'assistant') {
      // TWO shapes reach this check, and both must be understood (v1.27.1):
      //   - the DSH native history: tool calls are `content` blocks of type 'tool-call';
      //   - the WIRE body: tool calls are a `tool_calls` array.
      // Reading only the first made the adapter's post-fold guard reject every healthy fold:
      // it ran the check on the wire list and always reported "unbalanced", so a request that
      // was perfectly fine got thrown away (measured on session-69f9953a).
      const blocks = Array.isArray(message.content)
        ? (message.content as Array<{ type?: string; id?: string }>)
        : []
      for (const block of blocks) {
        if (block?.type === 'tool-call' && typeof block.id === 'string' && block.id !== '') {
          pending.set(block.id, (pending.get(block.id) ?? 0) + 1)
        }
      }
      const wireCalls = (message as { tool_calls?: Array<{ id?: string }> }).tool_calls
      if (Array.isArray(wireCalls)) {
        for (const call of wireCalls) {
          if (typeof call?.id === 'string' && call.id !== '') {
            pending.set(call.id, (pending.get(call.id) ?? 0) + 1)
          }
        }
      }
      continue
    }
    if (message?.role !== 'tool') continue
    // The reply's call id: `toolCallId` in DSH history, `tool_call_id` on the wire.
    const id = message.toolCallId
      ?? (message as { tool_call_id?: unknown }).tool_call_id
    if (typeof id !== 'string' || id === '') return false
    const open = pending.get(id) ?? 0
    if (open <= 0) return false
    pending.set(id, open - 1)
  }
  return true
}

/**
 * Plan one fold: which messages get summarized, and which are kept verbatim.
 *
 * The tail is the most recent history that fits `tailBudget`, extended backwards only across
 * safe cuts. Nothing is planned when there is no safe boundary to cut at, or when the kept
 * side would be empty — a fold that removes the user's current question is not a fold.
 *
 * @param messages - the request's message list.
 * @param tailBudget - token budget the kept side aims to stay within.
 * @param estimate - token estimate for a slice of messages.
 * @returns the split, or null when this request cannot be folded.
 */
/**
 * Messages that a fold must not summarize, because a tool call id inside them is REUSED later.
 *
 * Real DSH transcripts contain this: an assistant message issues `call_X`, a tool message answers
 * it, and much later ANOTHER tool message answers the same id again (measured: 8 of 799 archived
 * sessions, ~158 ids each; one id answered twice at index 1 and index 4597). The upstream accepts
 * that shape as history, but it is not a well-formed pair, and summarizing the FIRST occurrence
 * away leaves the second answering a call that no longer exists — the gateway then refuses the
 * whole turn as an orphan tool message (code 11111).
 *
 * Such a call can never be summarized safely, so it is pinned: the fold keeps it verbatim and
 * works around it.
 *
 * @param messages - the history being folded.
 * @returns indexes of messages that must survive every fold.
 */
export function pinnedIndexes(messages: readonly FoldableMessage[]): Set<number> {
  // Every occurrence of every id, so a repeat anywhere marks ALL of them.
  const occurrences = new Map<string, number[]>()
  messages.forEach((message, index) => {
    if (message?.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content as Array<{ type?: string; id?: string }>) {
        if (block?.type === 'tool-call' && typeof block.id === 'string' && block.id !== '') {
          const list = occurrences.get(block.id) ?? []
          list.push(index)
          occurrences.set(block.id, list)
        }
      }
    }
    if (message?.role === 'tool' && typeof message.toolCallId === 'string' && message.toolCallId !== '') {
      const list = occurrences.get(message.toolCallId) ?? []
      list.push(index)
      occurrences.set(message.toolCallId, list)
    }
  })
  const pinned = new Set<number>()
  for (const indexes of occurrences.values()) {
    if (indexes.length > 2) for (const index of indexes) pinned.add(index)
  }
  return pinned
}

/**
 * Index of the first pinned message at or after \`from\`, or \`messages.length\` when none.
 * A fold chunk must END before it, so the pinned group is never split.
 */
function pinnedBoundaryAfter(messages: readonly FoldableMessage[], pinned: ReadonlySet<number>, from: number): number {
  for (let index = from; index < messages.length; index += 1) {
    if (pinned.has(index)) return index
  }
  return messages.length
}

export function planFold(
  messages: readonly FoldableMessage[],
  tailBudget: number,
  target: number,
  estimate: (slice: readonly FoldableMessage[]) => number,
): { old: FoldableMessage[]; tail: FoldableMessage[] } | null {
  if (messages.length < 2) return null
  // A request already inside the target must not be folded: replacing a small span with a
  // summary costs a whole summarization request and loses detail for no benefit. The caller
  // measures and calls this on EVERY round, so the check has to live here to be testable.
  if (estimate(messages) <= target) return null

  // Walk backwards from the end, keeping as much recent history as the tail budget allows.
  // An ILLEGAL edge is a barrier (extending the tail past it would orphan a tool reply), but an
  // OVER-BUDGET slice is not: "keep less" is exactly what the walk is for. Conflating the two
  // made the fold unusable on real DSH histories, whose tail is often several tool results in a
  // row — the walk gave up on its very first step and reported "no foldable range" on a session
  // that had 2500 messages to fold (measured on the replay of session-07aa6aa2).
  let cut = messages.length
  for (let candidate = messages.length - 1; candidate >= 0; candidate -= 1) {
    // BOTH conditions mean "this candidate is not the tail start", never "give up":
    //   - an illegal edge would orphan a tool reply, so it cannot START the tail;
    //   - an over-budget slice keeps too much, so the tail must start later.
    // Aborting instead of moving on is what made the fold report "no foldable range" on real
    // DSH histories: session-07aa6aa2 has 1219 legal positions but ENDS in two tool results,
    // so "stop at the first barrier" stopped at step one of 2497.
    if (!isSafeCut(messages, candidate)) continue
    if (estimate(messages.slice(candidate)) > tailBudget) continue
    cut = candidate
    break
  }
  if (cut <= 0 || cut >= messages.length) return null

  // The cut must leave a WELL-FORMED tail. Real transcripts reuse tool call ids, so "the tail
  // does not start with a tool message" is not enough: a tail can start on an assistant message
  // and still contain a result whose call was summarized away (measured: 8 of 799 archived
  // sessions reuse ids, ~158 per session, and the gateway refuses such a request with 11111).
  // Walk the cut backwards until the tail balances on its own.
  let safeCut = cut
  while (safeCut > 0) {
    const candidateTail = messages.slice(safeCut)
    if (isToolBalanced(candidateTail)) break
    safeCut -= 1
  }
  if (safeCut <= 0 || safeCut >= messages.length) return null

  const old = messages.slice(0, safeCut)
  const tail = messages.slice(safeCut)
  if (old.length === 0 || tail.length === 0) return null
  if (!isToolBalanced(tail)) return null
  // A prior summary is already condensed: summarizing it again produces a summary OF A SUMMARY
  // and loses detail on every fold round (measured: a 9-round fold condensed the previous result
  // eight times). It stays in `old` so it keeps its place in the conversation, but
  // `takeFoldChunk` will not put it in a chunk.
  return { old, tail }
}

/**
 * Take the oldest chunk of `old` that fits `chunkBudget`, ending on a safe cut.
 *
 * Returns null when not even the first message can be taken (a single message larger than
 * the chunk budget is a structural problem no fold can solve).
 *
 * @param old - messages still to be summarized.
 * @param chunkBudget - token budget one summary may cover.
 * @param estimate - token estimate for a slice of messages.
 */
export function takeFoldChunk(
  old: readonly FoldableMessage[],
  chunkBudget: number,
  estimate: (slice: readonly FoldableMessage[]) => number,
): FoldableMessage[] | null {
  if (old.length === 0) return null
  // A prior summary is already condensed, so it must never enter a chunk. It also must not act
  // as a BARRIER: after the first fold it sits at index 0, and treating it as a stop signal
  // ended the loop immediately (measured: a 7.4M-token history stopped after ONE summary and
  // sent 146 estimated tokens — every message after the summary was discarded with it).
  // So the chunk simply STARTS after the summary.
  let start = 0
  while (start < old.length && isSummaryMessage(old[start] as FoldableMessage)) start += 1
  if (start >= old.length) return null
  let take = 0
  let accumulated = 0
  for (let index = start; index < old.length; index += 1) {
    // A summary in the MIDDLE means the fold already ran over this region; stop before it so the
    // chunk stays a contiguous piece of real conversation.
    if (isSummaryMessage(old[index] as FoldableMessage)) break
    const cost = estimate([old[index] as FoldableMessage])
    // Stop BEFORE a message that would push the chunk over budget, not after it. The old
    // form advanced first and then compared, so a single 720k-token message silently became
    // part of a chunk meant to hold 350k — and the summary request built from that chunk then
    // exceeded the whole window (measured: 1,032,040 token chunk on a 1M window).
    if (take > 0 && accumulated + cost > chunkBudget) break
    accumulated += cost
    take = index + 1
    if (accumulated >= chunkBudget) break
  }
  if (take >= old.length - start) return old.slice(start)
  // The remainder (everything after the chunk) must START on a legal edge, or its first tool
  // reply would be orphaned from a call we just summarized away.
  //
  // This used to shrink `take` one step at a time until an edge happened to be legal. On real
  // DSH histories that loop can walk back past a whole tool-call/result cluster and return
  // null — "no foldable range" — even though a legal edge exists slightly ABOVE the budget.
  // Overshooting the chunk budget is cheap (one bigger summary); giving up is not, so search
  // both directions: prefer the nearest legal position below `take`, else the nearest above.
  const below = nearestLegalAtOrBefore(old, start + take)
  if (below !== null) return old.slice(0, below)
  // No legal position below the budget: take the first legal one above it, but ONLY while the
  // resulting chunk still fits. Overshooting a budget by a little is cheap; overshooting it by
  // a whole oversized message is not — that chunk becomes a summary request that exceeds the
  // window, the summary is refused, and the fold reports "no foldable range" while it was in
  // fact one huge message away from working (measured: a 700k-character tool result).
  const ceiling = chunkBudget * 2
  for (let index = take + 1; index < old.length; index += 1) {
    if (!isSafeCut(old, index)) continue
    const candidate = old.slice(0, index)
    if (estimate(candidate) > ceiling) return null
    return candidate
  }
  // The only legal edge is the very end: the whole slice is one chunk, if it fits.
  if (isSafeCut(old, old.length) || old.length === 0) {
    return estimate(old) <= ceiling ? [...old] : null
  }
  return null
}

/**
 * Which messages the fold can never summarize away, because one of them alone busts the chunk
 * budget.
 *
 * A single message bigger than a whole summary request is structural: no arrangement of
 * summaries replaces it. The fold must leave it verbatim and shrink the REST, so a long session
 * with one huge tool result still gets rescued instead of refused.
 *
 * @param old - the part of the history the fold would summarize.
 * @param chunkBudget - token budget one summary request may cover.
 * @param estimate - token estimate for a slice of messages.
 * @returns indexes (into `old`) of messages too large to include in any chunk.
 */
export function oversizedIndexes(
  old: readonly FoldableMessage[],
  chunkBudget: number,
  estimate: (slice: readonly FoldableMessage[]) => number,
): number[] {
  const out: number[] = []
  old.forEach((message, index) => {
    if (estimate([message]) > chunkBudget) out.push(index)
  })
  return out
}

/** The nearest legal cut position at or before `from`, or null when there is none. */
function nearestLegalAtOrBefore(messages: readonly FoldableMessage[], from: number): number | null {
  for (let index = Math.min(from, messages.length - 1); index > 0; index -= 1) {
    if (isSafeCut(messages, index)) return index
  }
  return null
}

/** The marker a summary message carries, so a later fold round can recognise it. */
export const SUMMARY_MARK = '[较早对话的摘要'

/** The replacement message that stands in for a summarized span. */
export function summaryMessage(text: string, label = 'summary'): FoldableMessage {
  return {
    role: 'user',
    content: [{
      type: 'text',
      // The marker is load-bearing: `isSummaryMessage` recognises this row on the NEXT fold
      // round with it. Summarising a summary loses detail on every pass — measured: 9 rounds,
      // every round from the second condensing the previous result.
      text: `${SUMMARY_MARK} · ${label}]
${text}`,
    }],
  }
}

/** Whether this message is a fold summary rather than real conversation. */
export function isSummaryMessage(message: FoldableMessage): boolean {
  if (message?.role !== 'user' || !Array.isArray(message.content)) return false
  const first = (message.content as Array<{ type?: string; text?: unknown }>)[0]
  return first?.type === 'text' && typeof first.text === 'string' && first.text.startsWith(SUMMARY_MARK)
}

/** The instruction sent WITH one chunk when asking the model to condense it. */
export function summarizeInstruction(locale: 'zh-CN' | 'en' = 'zh-CN'): string {
  // v1.27.4: the instruction now says what to do with TOOL OUTPUT explicitly.
  //
  // Measured on a real 200-message chunk: 64% of the request was tool results, and the biggest
  // one was a 25KB source file echoed back verbatim by a read. The previous instruction only
  // said "drop long verbatim quotes", which a model reads as advice about PROSE — so the useful
  // part of the summary (what was decided, what is still broken) competed with pages of source
  // for the 800-character budget. Naming the tool output directly is what makes the summary
  // about the WORK rather than about the files it happened to touch.
  return locale === 'zh-CN'
    ? '把上面这段较早的对话压缩成一段结构化摘要，供之后继续工作使用。'
      + '保留：用户的目标与约束、已确认的结论与决定、已做过的改动（文件名/函数名）、未解决的错误与待办、关键数值与路径。'
      + '注意上面大部分内容可能是工具返回的源码、日志或文件正文：这些只保留“哪个文件/命令、结论是什么”，不要复述源码或日志原文，不要贴代码块。'
      + '删掉：寒暄、重复的推理过程、大段原文引用、已被推翻的方案。'
      + '不要评价，不要补充新内容，只写摘要本身，控制在 1500 字以内。'
      // v1.29.1: reasoning models may spend the whole budget in their thinking channel and
      // emit an empty final answer. Measured on this profile: reasoning 555k chars vs text 53k
      // in one session. Asking for the answer "directly" is what keeps the text channel non-empty.
      + '直接输出摘要正文，不要先解释你要怎么做。'
    : 'Condense the earlier conversation above into one structured summary for later work. '
      + 'Keep: the user\'s goals and constraints, confirmed decisions, changes already made (file/function names), open errors and TODOs, key values and paths. '
      + 'Note that most of the material above is probably TOOL OUTPUT — source code, logs or file bodies. Keep only which file or command it was and what it established; never reproduce source, logs or code blocks. '
      + 'Drop: pleasantries, repeated reasoning, long verbatim quotes, superseded plans. '
      + 'Do not evaluate or add anything new; output only the summary, under 1200 words. '
      + 'Answer directly: do not explain what you are about to do.'
}

/**
 * Rebuild a message list after one fold: the summary stands where the span used to be.
 *
 * @param summary - summary text the model produced.
 * @param tail - messages kept verbatim.
 */
export function applyFold(summary: string, tail: readonly FoldableMessage[], label?: string): FoldableMessage[] {
  return [summaryMessage(summary, label), ...tail]
}
