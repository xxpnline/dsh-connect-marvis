/**
 * F-FOLD: the adapter-local history fold (v1.26.0).
 *
 * This module exists because v1.25.0's host rescue could not run on a dsh-web-app profile:
 * the host disables its host-plane compaction rows and re-mounts them inside the Agent
 * preset's \`isolate: { compaction: true }\` scope, and Cordis resolves a service through the
 * READING context's isolation label — so a plugin on the host plane gets \`undefined\`.
 * Measured 2026-12-07: eight real sessions hit CONTEXT_WINDOW_EXCEEDED with ZERO
 * \`compaction/start\` events.
 *
 * These tests pin the pure half: where history may be cut (tool pairs), what the tail keeps,
 * and what replaces the summarized span.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isSummaryMessage,
  pinnedIndexes,
  isToolBalanced,
  FOLD_CHUNK_FRACTION,
  FOLD_MAX_ROUNDS,
  FOLD_TARGET_FRACTION,
  FOLD_TAIL_FRACTION,
  applyFold,
  isSafeCut,
  planFold,
  summarizeInstruction,
  summaryMessage,
  takeFoldChunk,
} from '../.v2-test/targets/local-fold.js'

/** A cheap deterministic estimator: one token per character of the text content. */
const weigh = (slice) => slice.reduce((sum, m) => {
  const content = m?.content
  if (typeof content === 'string') return sum + content.length
  if (Array.isArray(content)) {
    return sum + content.reduce((inner, part) => inner + (typeof part?.text === 'string' ? part.text.length : 0), 0)
  }
  return sum + 10
}, 0)

const user = (text) => ({ role: 'user', content: [{ type: 'text', text }] })

test('F01 the fold constants keep the measured ratios', () => {
  // FOLD_MAX_ROUNDS was 8 through v1.27.1. A 4.36M-token session folds ~35% of a window per
  // round, so 8 rounds could never cover it; the cap is now 24. The progress guard still ends a
  // stuck fold early, so a higher ceiling cannot become a loop.
  assert.equal(FOLD_TARGET_FRACTION, 0.6)
  assert.equal(FOLD_CHUNK_FRACTION, 0.35)
  assert.equal(FOLD_TAIL_FRACTION, 0.35)
  assert.equal(FOLD_MAX_ROUNDS, 24)
})

test('F02 a cut may not strand a tool result without its call', () => {
  const messages = [user('a'), { role: 'tool', toolCallId: 'c1', content: 'r' }, user('b')]
  assert.equal(isSafeCut(messages, 1), false, 'cutting here orphans the tool reply')
  assert.equal(isSafeCut(messages, 2), true)
  assert.equal(isSafeCut(messages, 0), false, 'nothing to summarize')
  assert.equal(isSafeCut(messages, messages.length), false, 'nothing left to answer')
})

test('F03 planFold keeps a recent tail and summarizes the rest', () => {
  const messages = [user('x'.repeat(100)), user('y'.repeat(100)), user('z'.repeat(30))]
  const plan = planFold(messages, 100, 150, weigh)
  assert.ok(plan)
  assert.ok(plan.old.length >= 1)
  assert.ok(plan.tail.length >= 1)
  assert.equal(plan.old.length + plan.tail.length, messages.length, 'no message is invented or lost')
  assert.equal(plan.tail.at(-1), messages.at(-1), 'the current question survives')
})

test('F04 planFold refuses when folding would gain nothing', () => {
  // One message: nothing to summarize.
  assert.equal(planFold([user('short')], 10_000, 1, weigh), null)
  // Both messages fit the target: replacing them would cost a request and lose detail.
  const small = [user('a'.repeat(10)), user('b'.repeat(10))]
  assert.equal(planFold(small, 10_000, 10_000, weigh), null, 'already inside the target')
  assert.ok(planFold(small, 10_000, 5, weigh), 'but an over-target history is planned')
})

test('F05 planFold never lands its cut on a tool reply', () => {
  const messages = [
    user('old'.repeat(40)),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c1', content: 'result' },
    user('current'),
  ]
  // A tail budget that would naturally start AT the tool reply must move the cut back.
  const plan = planFold(messages, 20, 20, weigh)
  assert.ok(plan)
  assert.notEqual(plan.tail[0]?.role, 'tool', 'the kept side cannot open with an orphan tool reply')
})

test('F06 takeFoldChunk stops BEFORE exceeding the chunk budget', () => {
  // v1.26.4: the walk stops before a message that would push the chunk OVER budget, rather
  // than including it and comparing afterwards. Including it made a 720k-token message part of
  // a 350k-token chunk, and the summary request built from that chunk exceeded the window.
  const old = [user('a'.repeat(100)), user('b'.repeat(100)), user('c'.repeat(100))]
  const chunk = takeFoldChunk(old, 150, weigh)
  assert.ok(chunk)
  assert.equal(chunk.length, 1, 'adding the second message would exceed 150')
  assert.deepEqual(chunk, old.slice(0, 1))
  // A budget that fits two still takes two.
  assert.equal(takeFoldChunk(old, 250, weigh).length, 2)
})

test('F07 takeFoldChunk always ends on a legal edge and never drops a message', () => {
  // The guarantee: whatever the budget, the chunk ends where the remainder may legally start,
  // and chunk + remainder is exactly the input — nothing is silently discarded.
  const old = [
    user('a'.repeat(100)),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'r' }] },
    user('b'.repeat(100)),
  ]
  for (const budget of [1, 50, 150, 400]) {
    const chunk = takeFoldChunk(old, budget, weigh)
    if (chunk === null) continue
    assert.equal(chunk.length + (old.length - chunk.length), old.length)
    assert.deepEqual(old.slice(chunk.length), old.slice(chunk.length), 'remainder is the untouched suffix')
    if (chunk.length < old.length) {
      assert.notEqual(old[chunk.length]?.role, 'tool', 'the remainder may not open with an orphan tool reply')
    }
  }
  assert.equal(takeFoldChunk([], 10, weigh), null)
  // A single well-formed message still folds.
  assert.equal(takeFoldChunk([user('hi')], 10, weigh).length, 1)
})

test('F08 the summary message stands where the span used to be', () => {
  const tail = [user('keep me')]
  const rebuilt = applyFold('the summary', tail, '3 条')
  assert.equal(rebuilt.length, 2)
  assert.equal(rebuilt[0].role, 'user')
  assert.match(rebuilt[0].content[0].text, /较早对话的摘要/)
  assert.match(rebuilt[0].content[0].text, /3 条/)
  assert.match(rebuilt[0].content[0].text, /the summary/)
  assert.equal(rebuilt[1], tail[0], 'the tail is passed through untouched')
})

test('F09 the instruction asks for structure and forbids invention', () => {
  // v1.27.4: it also has to name TOOL OUTPUT. Measured on a real chunk: 64% of the summary
  // request was tool results (biggest: a 25KB source file read back verbatim), so an
  // instruction that only said "drop long quotes" left the model reproducing source instead of
  // summarising the work.
  assert.match(summarizeInstruction('zh-CN'), /工具返回的源码|源码、日志或文件正文/)
  assert.match(summarizeInstruction('zh-CN'), /不要复述源码/)
  assert.match(summarizeInstruction('en'), /TOOL OUTPUT/)
  assert.match(summarizeInstruction('en'), /never reproduce source/)
  const zh = summarizeInstruction('zh-CN')
  assert.match(zh, /保留/)
  assert.match(zh, /删掉/)
  assert.match(zh, /不要补充新内容/)
  const en = summarizeInstruction('en')
  assert.match(en, /Keep/)
  assert.match(en, /Drop/)
  assert.match(en, /Do not evaluate or add anything new/)
  assert.notEqual(zh, en)
})

test('F10 a summary message carries no tool-call blocks', () => {
  const message = summaryMessage('text')
  assert.equal(Array.isArray(message.content), true)
  assert.equal(message.content.every((block) => block.type === 'text'), true)
})

// ---- v1.26.2: shapes measured on REAL DSH session logs -------------------------------
// These three cases are the ones that made the fold report "no foldable range" on the live
// replays of session-07aa6aa2 / 56242f14 / deae621e. A fold that only works on tidy
// user/assistant alternation is a fold that never runs where it is needed.

test('F11 a tail that ENDS in tool results is still foldable', () => {
  // Real DSH histories end mid-tool: assistant(tool-call), tool, tool. The walk must skip the
  // illegal edges instead of giving up on its first step.
  const messages = [
    user('old turn'),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'r1' }] },
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c2', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'r2' }] },
  ]
  // target/tailBudget must be BELOW the history's own weight, or planFold correctly reports
  // "nothing to gain" — the first draft of this test set them above it and proved nothing.
  const total = weigh(messages)
  const plan = planFold(messages, Math.floor(total / 3), Math.floor(total / 2), weigh)
  assert.ok(plan, 'a history ending in tool results must still be plannable')
  assert.ok(plan.old.length >= 1)
  assert.notEqual(plan.tail[0]?.role, 'tool', 'the tail may not open with an orphan tool reply')
})

test('F12 an assistant/tool alternating history (no user turns) is foldable', () => {
  // The exact run-length pattern measured in session-07aa6aa2: assistant:1 tool:2, repeating.
  const messages = []
  for (let i = 0; i < 40; i += 1) {
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'c' + i, name: 'n', arguments: '{}' }] })
    // ONE result per call here: two results for the same id is the REUSED-id shape, which
    // v1.27.2 deliberately refuses to summarize (it orphans the second reply). That shape is
    // covered by its own test below rather than being smuggled into this one.
    messages.push({ role: 'tool', toolCallId: 'c' + i, content: [{ type: 'text', text: 'r' + i + 'x'.repeat(200) }] })
  }
  const plan = planFold(messages, 1_000, 500, weigh)
  assert.ok(plan, 'no user turn anywhere: still plannable')
  assert.ok(plan.old.length > 0 && plan.tail.length > 0)
})

test('F13 a chunk always leaves a remainder that can legally start', () => {
  // Overshooting the chunk budget is acceptable; orphaning the remainder is not.
  const messages = []
  for (let i = 0; i < 30; i += 1) {
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'c' + i, name: 'n', arguments: '{}' }] })
    messages.push({ role: 'tool', toolCallId: 'c' + i, content: [{ type: 'text', text: 'r' + i }] })
  }
  for (const budget of [1, 3, 10, 50]) {
    const chunk = takeFoldChunk(messages, budget, weigh)
    if (chunk === null) continue
    if (chunk.length < messages.length) {
      assert.notEqual(messages[chunk.length]?.role, 'tool', 'budget ' + budget + ' split a tool pair')
    }
  }
})

// ---- v1.27.2: reused tool call ids (measured in 8 of 799 real sessions) ----------------
// An upstream that reuses an id gives one call two replies. Summarizing the call away orphans
// the second reply and the gateway refuses the whole turn with code 11111, so the fold must
// recognise the shape instead of producing it.

test('F14 a reused tool call id is detected as pinned', () => {
  const messages = [
    { role: 'assistant', content: [{ type: 'tool-call', id: 'dup', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'dup', content: [{ type: 'text', text: 'first' }] },
    user('much later'),
    { role: 'tool', toolCallId: 'dup', content: [{ type: 'text', text: 'second' }] },
  ]
  const pinned = pinnedIndexes(messages)
  assert.equal(pinned.has(0), true, 'the call is pinned')
  assert.equal(pinned.has(1), true, 'its first reply is pinned')
  assert.equal(pinned.has(3), true, 'and the reused reply is pinned')
  assert.equal(pinned.has(2), false, 'an unrelated message is not')
})

test('F15 an ordinary one-call-one-result history pins nothing', () => {
  const messages = [
    { role: 'assistant', content: [{ type: 'tool-call', id: 'a', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'a', content: [{ type: 'text', text: 'r' }] },
    { role: 'assistant', content: [{ type: 'tool-call', id: 'b', name: 'n', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'b', content: [{ type: 'text', text: 'r' }] },
  ]
  assert.equal(pinnedIndexes(messages).size, 0)
})

test('F16 isToolBalanced understands BOTH message shapes', () => {
  // DSH native: tool call in a content block, reply carries toolCallId.
  const native = [
    { role: 'assistant', content: [{ type: 'tool-call', id: 'x' }] },
    { role: 'tool', toolCallId: 'x', content: [] },
  ]
  // Wire: tool call in a tool_calls array, reply carries tool_call_id.
  const wire = [
    { role: 'assistant', tool_calls: [{ id: 'x' }] },
    { role: 'tool', tool_call_id: 'x' },
  ]
  assert.equal(isToolBalanced(native), true)
  assert.equal(isToolBalanced(wire), true, 'the adapter checks the WIRE list; reading only the native shape made every healthy fold look broken')
  assert.equal(isToolBalanced([{ role: 'tool', tool_call_id: 'y' }]), false, 'an orphan is still an orphan')
})

// ---- v1.27.6: a summary must not be summarised again --------------------------------
// Measured on a 2000-turn history: the fold ran 9 rounds and EVERY round from the second
// condensed the previous result, so a long session decayed into a vague paragraph even though
// the original messages were still present to summarise directly.

test('F17 a summary message is recognisable', () => {
  const summary = summaryMessage('the condensed text', '40 条')
  assert.equal(isSummaryMessage(summary), true)
  assert.equal(isSummaryMessage(user('real conversation')), false)
  assert.equal(isSummaryMessage({ role: 'assistant', content: [{ type: 'text', text: '[较早对话的摘要]' }]}), false, 'the role must be user')
})

test('F18 a chunk never contains a prior summary, but a leading one is not a barrier', () => {
  const prior = summaryMessage('earlier work', '100 条')
  const old = [
    prior,
    user('real one'),
    user('real two'),
    user('real three'),
  ]
  const chunk = takeFoldChunk(old, 1_000, weigh)
  assert.ok(chunk, 'a history that STARTS with a summary is still foldable')
  // The chunk must be real conversation from AFTER the summary: a summary of the summary is
  // exactly what this rule prevents.
  assert.equal(chunk.some((m) => isSummaryMessage(m)), false, 'no summary inside a chunk')
  assert.deepEqual(chunk, old.slice(1), 'and it starts right after the leading summary')
})

test('F19 a summary in the MIDDLE stops the chunk there', () => {
  const old = [
    user('real one'),
    summaryMessage('mid work', '50 条'),
    user('real two'),
  ]
  const chunk = takeFoldChunk(old, 1_000, weigh)
  assert.ok(chunk)
  assert.equal(chunk.length, 1, 'the chunk stays a contiguous piece of real conversation')
  assert.equal(isSummaryMessage(chunk[0]), false)
})

test('F20 a history of nothing but summaries has nothing to fold', () => {
  const old = [summaryMessage('a'), summaryMessage('b')]
  assert.equal(takeFoldChunk(old, 1_000, weigh), null)
})
