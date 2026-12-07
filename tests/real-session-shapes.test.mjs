/**
 * R-REAL: regression fixtures built from REAL failed sessions (v1.26.3).
 *
 * WHY THESE EXIST. Every fold test before this file used synthetic histories: tidy
 * user/assistant alternation. Three rounds of "verified" work passed those tests and still
 * failed on the user's actual sessions. The three fixtures here are shape-only extracts of the
 * real logs that failed with CONTEXT_WINDOW_EXCEEDED — same message count, same role run
 * lengths, same tool-call pairing, same overflow size — with every character of text removed.
 *
 * They are shape-only ON PURPOSE:
 *   - a fixture that carried the real text would put the user's paths, tool output and
 *     conversation into a published package;
 *   - the bugs these fixtures guard are STRUCTURAL (a tail ending in tool results, no user
 *     turn anywhere, sparse legal cut positions), so the text is not what catches them.
 *
 * Verified before shipping: with the pre-v1.26.2 planner (`planFold` aborting on the first
 * illegal edge) all three report "cannot fold"; with the current planner all three fold.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { planFold, isSafeCut, takeFoldChunk } from '../.v2-test/targets/local-fold.js'

const FIXTURES = join(import.meta.dirname, 'fixtures')
const WINDOW = 1_000_000
const TAIL_BUDGET = Math.floor(WINDOW * 0.35)
const CHUNK_BUDGET = Math.floor(WINDOW * 0.35)
const TARGET = Math.floor(WINDOW * 0.6)

/** Load one shape-only fixture and expand its rows into planner messages. */
function load(name) {
  const doc = JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))
  assert.equal(Array.isArray(doc.rows), true, name + ': rows missing')
  // Rows are [role, tokenWeight, toolCallCount]. A tool reply is answered by the most recent
  // assistant message's call ids, in order — the actual DSH shape (one assistant message with
  // N call blocks, followed by N tool results).
  let pendingCalls = []
  const messages = doc.rows.map(([role, n, callCount], index) => {
    const expanded = {
      role: role === 'a' ? 'assistant' : role === 't' ? 'tool' : role === 'u' ? 'user' : 'system',
      // The recorded weight stands in for the text the fixture deliberately does not carry.
      tokens: n,
    }
    if (role === 'a' && callCount > 0) {
      pendingCalls = Array.from({ length: callCount }, (_, k) => 'c' + index + '_' + k)
      expanded.content = pendingCalls.map((id) => ({ type: 'tool-call', id, name: 'tool', arguments: '{}' }))
      return expanded
    }
    if (role === 't') {
      const id = pendingCalls.shift() ?? 'c' + index
      expanded.toolCallId = id
      expanded.content = [{ type: 'text', text: '' }]
      return expanded
    }
    expanded.content = [{ type: 'text', text: '' }]
    return expanded
  })
  const estimate = (slice) => slice.reduce((sum, m) => sum + (m.tokens ?? 0), 0)
  return { doc, messages, estimate }
}

const CASES = [
  ['real-session-a.json', 'assistant/tool alternating, ends in tool results'],
  ['real-session-b.json', '3155 assistant / 3159 tool, no user turn at all'],
  ['real-session-c.json', 'sparse legal cuts (assistant:1 tool:2)'],
]

for (const [file, description] of CASES) {
  test('R-REAL ' + file + ' (' + description + ') is foldable', () => {
    const { messages, estimate } = load(file)
    // The fixture must genuinely overflow the window, or this test proves nothing.
    const total = estimate(messages)
    assert.ok(total > WINDOW, file + ': fixture must exceed the window, got ' + total)

    const plan = planFold(messages, TAIL_BUDGET, TARGET, estimate)
    assert.ok(plan, file + ': a real overflowed history must be plannable')
    assert.ok(plan.old.length > 0, file + ': something must be summarized')
    assert.ok(plan.tail.length > 0, file + ': the current turn must survive')
    assert.notEqual(plan.tail[0]?.role, 'tool', file + ': the tail may not open with an orphan tool reply')

    // A chunk must exist and must leave a remainder that can legally start.
    const chunk = takeFoldChunk(plan.old, CHUNK_BUDGET, estimate)
    assert.ok(chunk, file + ': a foldable chunk must exist')
    if (chunk.length < plan.old.length) {
      assert.equal(
        isSafeCut(plan.old, chunk.length),
        true,
        file + ': the chunk must not split a tool call from its result',
      )
    }
  })
}

test('R-REAL every fixture keeps its tool pairs balanced', () => {
  for (const [file] of CASES) {
    const { messages } = load(file)
    // Every tool reply must be preceded by the assistant tool-call it answers.
    // Calls are answered in order by the following tool messages, so the check is "every tool
    // reply names a call that is still waiting for an answer".
    const waiting = new Set()
    for (const message of messages) {
      if (message.role === 'assistant' && Array.isArray(message.content)) {
        for (const block of message.content) if (block?.type === 'tool-call' && block.id) waiting.add(block.id)
      }
      if (message.role === 'tool') {
        assert.ok(waiting.delete(message.toolCallId), file + ': fixture has an orphan tool reply at generation')
      }
    }
  }
})

test('R-REAL the shapes are the ones synthetic tests never covered', () => {
  const { messages: a } = load('real-session-a.json')
  const { messages: b } = load('real-session-b.json')
  // A ends in tool results — the exact shape that made the old walk abort on step one.
  assert.equal(a.at(-1)?.role, 'tool', 'fixture A must end in tool results')
  // B has no user turn at all.
  assert.equal(b.some((m) => m.role === 'user'), false, 'fixture B must contain no user turn')
  // Both properties are what the pre-v1.26.2 planner could not handle.
})
