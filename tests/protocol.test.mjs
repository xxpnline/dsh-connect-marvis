import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ackError,
  ackOk,
  ackPayload,
  belongsToTurn,
  gatewayUrl,
  healthUrl,
  isAck,
  isEvent,
  makeRequest,
  sameTurn,
  textDelta,
  toTokenUsage,
} from '../.v2-test/targets/protocol.js'

test('U09 gateway URL is exactly ws://127.0.0.1:10123/?token=t', () => {
  assert.equal(gatewayUrl({ token: 't' }), 'ws://127.0.0.1:10123/?token=t')
  assert.equal(gatewayUrl({ host: '127.0.0.1', port: 10123, token: 't' }), 'ws://127.0.0.1:10123/?token=t')
})

test('U09b health URL keeps the token as the only query parameter', () => {
  assert.equal(healthUrl({ token: 't' }), 'http://127.0.0.1:10123/health?token=t')
})

test('U10 request frame shape matches the gateway contract', () => {
  const frame = makeRequest('agent.run', { message: 'hi' })
  assert.equal(frame.type, 'request')
  assert.equal(frame.event, 'agent.run')
  assert.deepEqual(frame.payload, { message: 'hi' })
  assert.match(frame.requestId, /^dsh_[a-z0-9]+_[a-z0-9]+$/)
  assert.notEqual(makeRequest('token.wallet').requestId, frame.requestId)
})

test('U11 ack helpers: flat agent.run and nested wallet payloads', () => {
  const runAck = { type: 'ack', requestId: 'r1', data: { ok: true, action: 'agent.run', data: { conversation_id: 'conv_1', ok: true, request_id: 'r1', response_id: 'resp_1', trace_id: null } } }
  assert.ok(isAck(runAck))
  assert.ok(ackOk(runAck))
  assert.equal(ackPayload(runAck).conversation_id, 'conv_1')
  const failed = { type: 'ack', requestId: 'r2', data: { ok: false, error: { code: 500, message: 'boom' } } }
  assert.equal(ackOk(failed), false)
  assert.deepEqual(ackError(failed), { code: 500, message: 'boom' })
})

test('U12 event frames are only ag_ui_event with an object data', () => {
  assert.ok(isEvent({ type: 'event', event: 'ag_ui_event', data: { type: 'RUN_STARTED' } }))
  assert.equal(isEvent({ type: 'event', event: 'gateway.connected', data: {} }), false)
  assert.equal(isEvent({ type: 'ack', requestId: 'x', data: {} }), false)
  assert.equal(isEvent(null), false)
})

test('U13 turn attribution works with conversation_id/response_id only', () => {
  const frame = { type: 'event', event: 'ag_ui_event', data: { type: 'RUN_STARTED', conversation_id: 'c1', response_id: 'r1' } }
  assert.ok(belongsToTurn(frame, { conversationId: 'c1', responseId: 'r1' }))
  assert.equal(belongsToTurn(frame, { conversationId: 'c2' }), false)
  // threadId is optional on most frames: attribution must never require it
  assert.ok(belongsToTurn({ ...frame, data: { ...frame.data, threadId: undefined } }, { conversationId: 'c1' }))
})

test('U07 usage maps Marvis numbers to disjoint DSH counts', () => {
  // 26481 prompt (incl. 2368 cached), 16 completion → input 24113, cacheRead 2368
  assert.deepEqual(toTokenUsage({ input_tokens: 26481, cached_tokens: 2368, output_tokens: 16, thinking_tokens: 0 }), {
    inputTokens: 24113,
    outputTokens: 16,
    cacheReadTokens: 2368,
  })
  assert.deepEqual(toTokenUsage({}), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 })
  assert.deepEqual(toTokenUsage(null), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 })
})

test('U08 reasoning tokens are forwarded only when Marvis reports them', () => {
  assert.deepEqual(toTokenUsage({ input_tokens: 10, cached_tokens: 0, output_tokens: 2, thinking_tokens: 5 }), {
    inputTokens: 10,
    outputTokens: 2,
    cacheReadTokens: 0,
    reasoningTokens: 5,
  })
  // cached can never push the disjoint input below zero
  assert.equal(toTokenUsage({ input_tokens: 5, cached_tokens: 9, output_tokens: 1 }).inputTokens, 0)
})

test('U14 text deltas and turn equality ignore missing fields safely', () => {
  assert.equal(textDelta({ delta: 'hello' }), 'hello')
  assert.equal(textDelta({ delta: 42 }), '')
  assert.equal(textDelta(null), '')
  assert.ok(sameTurn({ conversation_id: 'c', response_id: 'r' }, 'c', 'r'))
  assert.equal(sameTurn({ conversation_id: 'c' }, 'c', 'r'), false)
})
