/**
 * v2 core deep-dive regression suite — stream frame state machine, reasoning, truncation and error paths.
 *
 * Every test drives the real ported module through `.v2-test/targets/<module>.js`.
 * The suite is intentionally exhaustive: each branch, boundary, malformed-input and
 * error path gets a named test with concrete assertions derived from the shipped
 * implementation, not from a re-implementation inside the test file.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CODES, MarvisError, fromGatewayError, codeForStatus, toFailure } from '../.v2-test/targets/errors.js'
import { normalizeConfig, DEFAULTS as CONFIG_DEFAULTS, Config, envDefaults } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const NOW = Date.parse('2026-11-24T04:00:00.000Z')

// ---- shared helper: the first frame of a gateway turn (used by a few error tests) ----
function evt(data) {
  return { type: 'event', event: 'ag_ui_event', data }
}

import { createStreamMapper } from '../.v2-test/targets/stream-map.js'
import { toTokenUsage } from '../.v2-test/targets/protocol.js'

test("S100 RUN_STARTED produces no chunks and does not finish", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_STARTED", ...{} } }), [])
  assert.equal(m.finished, false)
})

test("S101 TEXT_MESSAGE_START produces no chunks", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_START", ...{"messageId":"m1"} } }), [])
})

test("S102 a first text delta opens exactly one text block at index 0", () => {
const m = createStreamMapper()
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"Hello"} } })
  assert.deepEqual(out, [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: 'Hello' },
  ])
})

test("S103 consecutive text deltas reuse the same block index", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"a"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"b"} } })
  assert.deepEqual(out, [{ type: 'text-delta', index: 0, text: 'b' }])
  assert.equal(m.text, 'ab')
})

test("S104 empty/non-string deltas are ignored without opening a block", () => {
const m = createStreamMapper()
  for (const delta of ['', 42, null, undefined]) {
    assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: 'TEXT_MESSAGE_CONTENT', delta } }), [])
  }
  assert.equal(m.hasText, false)
})

test("S105 TEXT_MESSAGE_END alone does not close the text block", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"x"} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{} } }), [])
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"y"} } }), [{ type: 'text-delta', index: 0, text: 'y' }])
})

test("S106 RUN_FINISHED closes the text block once", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"hi"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.deepEqual(out, [
    { type: 'block-end', index: 0, block: { type: 'text', text: 'hi' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  assert.equal(m.finished, true)
})

test("S107 a block-end only appears once even with repeated RUN_FINISHED", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"hi"} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } }), [])
})

test("S108 the mapper ignores every frame after finish", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"hi"} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"late"} } }), [])
  assert.equal(m.text, 'hi')
})

test("S109 RUN_FINISHED with no text produces an EMPTY_RESPONSE finish", () => {
const m = createStreamMapper()
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.length, 1)
  assert.equal(out[0].type, 'finish')
  assert.equal(out[0].reason.kind, 'error')
  assert.equal(out[0].reason.failure.code, CODES.EMPTY_RESPONSE)
})

test("S110 showReasoning=false drops reasoning frames entirely", () => {
const m = createStreamMapper({ showReasoning: false })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } }), [])
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"thinking"} } }), [])
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_END", ...{} } }), [])
})

test("S111 showReasoning=true opens a reasoning block at index 0", () => {
const m = createStreamMapper({ showReasoning: true })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  assert.deepEqual(out, [{ type: 'block-start', index: 0, blockType: 'reasoning' }])
})

test("S112 reasoning content emits reasoning-delta chunks", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"why"} } })
  assert.deepEqual(out, [{ type: 'reasoning-delta', index: 0, text: 'why' }])
})

test("S113 REASONING_END closes the block with accumulated text", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"a"} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"b"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_END", ...{} } })
  assert.deepEqual(out, [{ type: 'block-end', index: 0, block: { type: 'reasoning', text: 'ab' } }])
})

test("S114 reasoning start after text is ignored but its content is still emitted as reasoning", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"text"} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } }), [])
  assert.deepEqual(
    m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"late"} } }),
    [{ type: 'reasoning-delta', index: -1, text: 'late' }],
    'REASONING_CONTENT does not re-check the text block state',
  )
})

test("S115 first text delta closes an open reasoning block and opens text at index 1", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"think"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"answer"} } })
  assert.deepEqual(out, [
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'think' } },
    { type: 'block-start', index: 1, blockType: 'text' },
    { type: 'text-delta', index: 1, text: 'answer' },
  ])
})

test("S116 RUN_FINISHED closes an unclosed reasoning block first", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"r"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out[0].type, 'block-end')
  assert.equal(out[0].block.type, 'reasoning')
  assert.equal(out[1].reason.kind, 'error')
})

test("S117 REASONING_CONTENT without START still opens a block", () => {
const m = createStreamMapper({ showReasoning: true })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"orphan"} } })
  assert.deepEqual(out, [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'orphan' },
  ])
})

test("S118 REASONING_END without an open block produces nothing", () => {
const m = createStreamMapper({ showReasoning: true })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_END", ...{} } }), [])
})

test("S119 CUSTOM with the wrong name is ignored", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"other","value":{"content":"x"}} } }), [])
  assert.equal(m.text, '')
})

test("S120 CUSTOM message_complete with no content produces nothing", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{}} } }), [])
})

test("S121 CUSTOM message_complete fills text when no delta arrived", () => {
const m = createStreamMapper()
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"full"}} } })
  assert.deepEqual(out, [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: 'full' },
  ])
  assert.equal(m.text, 'full')
})

test("S122 CUSTOM message_complete appends only the missing suffix", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"prefix"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"prefix+suffix"}} } })
  assert.deepEqual(out, [{ type: 'text-delta', index: 0, text: '+suffix' }])
  assert.equal(m.text, 'prefix+suffix')
})

test("S123 CUSTOM message_complete with a divergent prefix is ignored", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"abc"} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"xyz"}} } }), [])
  assert.equal(m.text, 'abc')
})

test("S124 CUSTOM content equal to the existing text adds no delta", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"same"} } })
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"same"}} } }), [])
})

test("S125 CUSTOM completes the stream even when no text delta ever arrived", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"done"}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.deepEqual(out, [
    { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
})

test("S126 TEXT_MESSAGE_END captures token_usage from rawEvent", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":100,"cached_tokens":30,"output_tokens":7,"thinking_tokens":2}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  const usage = out.find((c) => c.type === 'usage')
  assert.deepEqual(usage.usage, { inputTokens: 70, outputTokens: 7, cacheReadTokens: 30, reasoningTokens: 2 })
})

test("S127 usage precedes finish in the chunk order", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"x"} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":5}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.at(-2).type, 'usage')
  assert.equal(out.at(-1).type, 'finish')
})

test("S128 later TEXT_MESSAGE_END token_usage wins over earlier", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":5}}} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":9}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.find((c) => c.type === 'usage').usage.inputTokens, 9)
})

test("S129 an empty rawEvent does not overwrite captured usage", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":5}}} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.find((c) => c.type === 'usage').usage.inputTokens, 5)
})

test("S130 CUSTOM metadata.tokenUsage is a usage fallback", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"x","metadata":{"tokenUsage":{"input_tokens":11,"output_tokens":3}}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.find((c) => c.type === 'usage').usage.inputTokens, 11)
})

test("S131 TEXT_MESSAGE_END usage wins over CUSTOM metadata", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":50}}} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"x","metadata":{"tokenUsage":{"input_tokens":11}}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.find((c) => c.type === 'usage').usage.inputTokens, 50)
})

test("S132 no usage means no usage chunk", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"x"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.some((c) => c.type === 'usage'), false)
})

test("S133 usage getter is null until RUN_FINISHED", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":5}}} } })
  assert.equal(m.usage, null)
})

test("S134 RUN_ERROR throws a coded MarvisError and marks the mapper finished", () => {
const m = createStreamMapper()
  assert.throws(() => m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_ERROR", ...{"message":"boom"} } }), (e) => e instanceof MarvisError && e.code === CODES.RUN_ERROR && /boom/.test(e.detail))
  assert.equal(m.finished, true)
})

test("S135 RUN_ERROR falls back to the error field for detail", () => {
const m = createStreamMapper()
  assert.throws(() => m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_ERROR", ...{"error":"bad"} } }), /bad/)
})

test("S136 RUN_ERROR with no message still throws", () => {
const m = createStreamMapper()
  assert.throws(() => m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_ERROR", ...{} } }), (e) => e.code === CODES.RUN_ERROR)
})

test("S137 an event with null data is ignored", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: null }), [])
})

test("S138 a non-ag_ui event is ignored", () => {
const m = createStreamMapper()
  assert.deepEqual(m.map({ type: 'event', event: 'other', data: { type: 'TEXT_MESSAGE_CONTENT', delta: 'x' } }), [])
})

test("S139 a non-event frame is ignored", () => {
const m = createStreamMapper()
  for (const f of [null, undefined, 42, 'x', { type: 'ack', data: {} }]) assert.deepEqual(m.map(f), [])
})

test("S140 unknown event types are ignored", () => {
const m = createStreamMapper()
  for (const type of ['UNKNOWN', 'TOOL_CALL', '', 'run_started']) assert.deepEqual(m.map({ type: 'event', event: 'ag_ui_event', data: { type } }), [])
})

test("S141 hasText tracks only actual text output", () => {
const m = createStreamMapper()
  assert.equal(m.hasText, false)
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"a"} } })
  assert.equal(m.hasText, true)
})

test("S142 reasoning text does not count as text content", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"r"} } })
  assert.equal(m.hasText, false)
})

test("S143 a full realistic turn produces the documented chunk sequence", () => {
const m = createStreamMapper({ showReasoning: false })
  const out = []
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_STARTED", ...{} } }))
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_START", ...{} } }))
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"Hi"} } }))
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":20,"cached_tokens":5,"output_tokens":2}}} } }))
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "CUSTOM", ...{"name":"message_complete","value":{"content":"Hi"}} } }))
  out.push(...m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } }))
  assert.deepEqual(out.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(m.text, 'Hi')
  assert.equal(m.finished, true)
  assert.deepEqual(m.usage, { inputTokens: 15, outputTokens: 2, cacheReadTokens: 5 })
})

test("S144 indexes increase monotonically across reasoning and text blocks", () => {
const m = createStreamMapper({ showReasoning: true })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_START", ...{} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_CONTENT", ...{"delta":"r"} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "REASONING_END", ...{} } })
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_CONTENT", ...{"delta":"a"} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out[0].index, 1)
  assert.equal(out[0].block.type, 'text')
})

test("S145 token subtraction is never negative in the converted usage", () => {
const m = createStreamMapper()
  m.map({ type: 'event', event: 'ag_ui_event', data: { type: "TEXT_MESSAGE_END", ...{"rawEvent":{"token_usage":{"input_tokens":3,"cached_tokens":10,"output_tokens":1}}} } })
  const out = m.map({ type: 'event', event: 'ag_ui_event', data: { type: "RUN_FINISHED", ...{} } })
  assert.equal(out.find((c) => c.type === 'usage').usage.inputTokens, 0)
})

// ---- end of generated suite ----
