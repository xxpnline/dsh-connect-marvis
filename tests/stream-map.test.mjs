import test from 'node:test'
import assert from 'node:assert/strict'
import { createStreamMapper } from '../.v2-test/targets/stream-map.js'
import { CODES } from '../.v2-test/targets/errors.js'

/** Build one ag_ui_event frame. */
function frame(type, extra = {}) {
  return { type: 'event', event: 'ag_ui_event', data: { type, conversation_id: 'conv_1', response_id: 'resp_1', seq: 1, timestamp: Date.now(), trace_id: null, ...extra } }
}

const TEXT_FRAMES = [
  frame('RUN_STARTED', { threadId: 'conv_1', metadata: {} }),
  frame('REASONING_START', { messageId: 'm1' }),
  frame('REASONING_CONTENT', { messageId: 'm1', delta: 'thinking' }),
  frame('REASONING_END', { messageId: 'm1' }),
  frame('TEXT_MESSAGE_START', { messageId: 'm2', role: 'assistant' }),
  frame('TEXT_MESSAGE_CONTENT', { messageId: 'm2', delta: '你好', gateway_sent_at_ms: 1 }),
  frame('TEXT_MESSAGE_END', {
    messageId: 'm2',
    gateway_sent_at_ms: 2,
    rawEvent: { token_usage: { input_tokens: 26481, cached_tokens: 2368, output_tokens: 16, thinking_tokens: 0 } },
  }),
  frame('CUSTOM', { name: 'message_complete', value: { content: '你好' } }),
  frame('RUN_FINISHED', { threadId: 'conv_1' }),
]

test('U34 full turn yields ordered chunks with exactly one finish last', () => {
  const mapper = createStreamMapper({ showReasoning: false })
  const chunks = TEXT_FRAMES.flatMap((f) => mapper.map(f))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(chunks[0].index, 0)
  assert.equal(chunks[0].blockType, 'text')
  assert.equal(chunks[1].text, '你好')
  assert.equal(chunks[2].block.text, '你好')
  assert.deepEqual(chunks[3].usage, { inputTokens: 24113, outputTokens: 16, cacheReadTokens: 2368 })
  assert.deepEqual(chunks[4], { type: 'finish', reason: { kind: 'stop' } })
  assert.ok(mapper.finished)
})

test('U35 reasoning stays out of the stream unless showReasoning is on', () => {
  const hidden = TEXT_FRAMES.flatMap((f) => createStreamMapper().map(f))
  assert.equal(hidden.some((c) => c.blockType === 'reasoning'), false)
  const shown = TEXT_FRAMES.flatMap((f) => createStreamMapper({ showReasoning: true }).map(f))
  const reasoning = shown.filter((c) => c.blockType === 'reasoning' || (c.type === 'reasoning-delta'))
  assert.ok(reasoning.length >= 2)
  assert.equal(shown.filter((c) => c.type === 'block-start')[0].blockType, 'reasoning')
  // still exactly one finish, still last
  assert.equal(shown.filter((c) => c.type === 'finish').length, 1)
  assert.equal(shown.at(-1).type, 'finish')
})

test('U36 CUSTOM message_complete appends only the missing suffix', () => {
  const mapper = createStreamMapper()
  const chunks = [
    ...mapper.map(frame('TEXT_MESSAGE_CONTENT', { delta: '你' })),
    ...mapper.map(frame('CUSTOM', { name: 'message_complete', value: { content: '你好' } })),
    ...mapper.map(frame('RUN_FINISHED')),
  ]
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(text, '你好')
  assert.equal(mapper.text, '你好')
})

test('U37 CUSTOM message_complete fills the whole text when no delta arrived', () => {
  const mapper = createStreamMapper()
  const chunks = [
    ...mapper.map(frame('CUSTOM', { name: 'message_complete', value: { content: '完整回答' } })),
    ...mapper.map(frame('RUN_FINISHED')),
  ]
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'finish'])
  assert.equal(chunks[1].text, '完整回答')
})

test('U38 completion without text finishes with EMPTY_RESPONSE, not stop', () => {
  const mapper = createStreamMapper()
  const chunks = mapper.map(frame('RUN_FINISHED'))
  assert.deepEqual(chunks.at(-1).reason, { kind: 'error', failure: { code: CODES.EMPTY_RESPONSE, message: 'Marvis finished without text content' } })
})

test('U39 usage falls back to CUSTOM metadata when TEXT_MESSAGE_END has none', () => {
  const mapper = createStreamMapper()
  mapper.map(frame('TEXT_MESSAGE_CONTENT', { delta: 'x' }))
  mapper.map(frame('CUSTOM', { name: 'message_complete', value: { content: 'x', metadata: { tokenUsage: { input_tokens: 10, cached_tokens: 4, output_tokens: 2 } } } }))
  const chunks = mapper.map(frame('RUN_FINISHED'))
  const usage = chunks.find((c) => c.type === 'usage')
  assert.deepEqual(usage.usage, { inputTokens: 6, outputTokens: 2, cacheReadTokens: 4 })
})

test('U40 RUN_ERROR throws a coded error and stops mapping', () => {
  const mapper = createStreamMapper()
  assert.throws(() => mapper.map(frame('RUN_ERROR', { message: 'boom' })), (err) => err.code === CODES.RUN_ERROR)
  assert.deepEqual(mapper.map(frame('RUN_FINISHED')), [])
})

test('U41 unrelated frames and non-ag_ui events are ignored', () => {
  const mapper = createStreamMapper()
  assert.deepEqual(mapper.map({ type: 'event', event: 'gateway.connected', data: {} }), [])
  assert.deepEqual(mapper.map(frame('UNKNOWN_TYPE')), [])
  assert.deepEqual(mapper.map(null), [])
})
