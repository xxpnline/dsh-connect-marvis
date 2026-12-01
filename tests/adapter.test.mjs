import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MarvisAdapter, resetConversationCache } from '../.v2-test/targets/adapter.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { flatten } from '../.v2-test/targets/flatten.js'
import { createStreamMapper } from '../.v2-test/targets/stream-map.js'

// Every adapter test run gets an isolated limiter/usage state dir; sharing one would let
// accumulated minute counts turn later turns into RATE_LIMITED and make the suite flaky.
const STATE_DIR = mkdtempSync(join(tmpdir(), 'marvis-adapter-test-'))

/** Frame factory bound to the real response id the adapter sends. */
function framesFor(payload, { text = '你好', run = 'finish' } = {}) {
  const base = { conversation_id: payload.conversation_id, response_id: payload.response_id, trace_id: null }
  const frames = [
    { type: 'event', event: 'ag_ui_event', data: { ...base, type: 'RUN_STARTED', threadId: payload.conversation_id, metadata: {}, seq: 1, timestamp: 1 } },
    { type: 'event', event: 'ag_ui_event', data: { ...base, type: 'TEXT_MESSAGE_START', messageId: 'm1', role: 'assistant', seq: 2, timestamp: 2 } },
    { type: 'event', event: 'ag_ui_event', data: { ...base, type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: text, gateway_sent_at_ms: 3, seq: 3, timestamp: 3 } },
    {
      type: 'event',
      event: 'ag_ui_event',
      data: {
        ...base,
        type: 'TEXT_MESSAGE_END',
        messageId: 'm1',
        rawEvent: { token_usage: { input_tokens: 100, cached_tokens: 40, output_tokens: 7, thinking_tokens: 0 } },
        seq: 4,
        timestamp: 4,
      },
    },
    { type: 'event', event: 'ag_ui_event', data: { ...base, type: 'CUSTOM', name: 'message_complete', value: { content: text }, seq: 5, timestamp: 5 } },
  ]
  if (run === 'finish') frames.push({ type: 'event', event: 'ag_ui_event', data: { ...base, type: 'RUN_FINISHED', threadId: payload.conversation_id, seq: 6, timestamp: 6 } })
  if (run === 'error') frames.push({ type: 'event', event: 'ag_ui_event', data: { ...base, type: 'RUN_ERROR', message: 'boom', seq: 6, timestamp: 6 } })
  return frames
}

class FakeGateway {
  static instances = []
  static createCalls = 0
  static framesFor = framesFor
  constructor(options) {
    this.options = options
    this.requests = []
    FakeGateway.instances.push(this)
  }
  async connect() {
    this.connected = true
  }
  async request(event, payload) {
    this.requests.push({ event, payload })
    if (event === 'conversations.create') {
      FakeGateway.createCalls += 1
      const conversation_id = `conv_${FakeGateway.createCalls}`
      return { ack: { ok: true, data: { conversation_id } }, payload: { conversation_id } }
    }
    if (event === 'agent.run') {
      this.runPayload = payload
      const frames = FakeGateway.framesFor(payload)
      setImmediate(() => frames.forEach((f) => this.onEvent?.(f)))
      return { ack: { ok: true, data: { ok: true, request_id: 'r', response_id: payload.response_id } }, payload: {} }
    }
    throw new Error(`unexpected request ${event}`)
  }
  close() {
    this.closed = true
  }
}

function makeDeps(overrides = {}) {
  return {
    resolveToken: async () => ({ token: 'tok', host: '127.0.0.1', port: 10123, source: 'test' }),
    checkHealth: async () => ({ agentReady: true }),
    getWallet: async () => ({ avail: 10000000, total: 10000000, used: 0 }),
    Gateway: FakeGateway,
    flatten,
    createStreamMapper,
    ...overrides,
  }
}

function makeAdapter(config = {}, deps = {}) {
  return new MarvisAdapter({ config: normalizeConfig({ stateDir: STATE_DIR, ...config }), home: STATE_DIR, deps: makeDeps(deps) })
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

test('U46 a full turn streams text, usage and a stop finish', async () => {
  resetConversationCache()
  const chunks = await collect(makeAdapter().stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }], sessionId: 's1' }))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(chunks[1].text, '你好')
  assert.deepEqual(chunks[3].usage, { inputTokens: 60, outputTokens: 7, cacheReadTokens: 40 })
  assert.deepEqual(chunks[4].reason, { kind: 'stop' })
})

test('U47 quota guard refuses before any socket is opened', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  const adapter = makeAdapter({ quotaGuard: { minAvail: 999999999 } }, { getWallet: async () => ({ avail: 10, total: 10, used: 0 }) })
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.QUOTA)
  assert.equal(FakeGateway.instances.length, 0)
})

test('U48 auth failures surface as MARVIS_AUTH, never as fabricated text', async () => {
  resetConversationCache()
  const adapter = makeAdapter({}, { checkHealth: async () => { throw new MarvisError(CODES.AUTH, { status: 401 }) } })
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }))
  const finish = chunks.at(-1)
  assert.equal(finish.reason.kind, 'error')
  assert.equal(finish.reason.failure.code, CODES.AUTH)
  assert.equal(chunks.some((c) => c.type === 'text-delta'), false)
})

test('U49 an already-aborted signal finishes aborted without contacting the gateway', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  const controller = new AbortController()
  controller.abort()
  const chunks = await collect(makeAdapter().stream({ provider: 'marvis', model: 'default', messages: [], signal: controller.signal }))
  assert.deepEqual(chunks.at(-1).reason, { kind: 'aborted', failure: { message: chunks.at(-1).reason.failure.message, code: CODES.ABORTED } })
  assert.equal(FakeGateway.instances.length, 0)
})

test('U50 same sessionId reuses one conversation; purpose calls always create a new one', async () => {
  resetConversationCache()
  FakeGateway.createCalls = 0
  const adapter = makeAdapter()
  const opts = { provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }], sessionId: 'session-a' }
  await collect(adapter.stream(opts))
  await collect(adapter.stream(opts))
  assert.equal(FakeGateway.createCalls, 1)
  await collect(adapter.stream({ ...opts, purpose: 'session-title' }))
  assert.equal(FakeGateway.createCalls, 2)
})

test('U51 prepareCall exposes the exact model metadata DSH validates', async () => {
  resetConversationCache()
  const adapter = makeAdapter()
  const called = await adapter.prepareCall('marvis', 'default')
  assert.equal(called.model.provider, 'marvis')
  assert.equal(called.model.id, 'default')
  assert.deepEqual(called.model.context, { contextWindow: 49152 })
  assert.equal(typeof called.stream, 'function')
  // v1.20 audit F2: the gateway vocabulary (MARVIS_TRANSPORT/TIMEOUT/GATEWAY_ERROR) matched none
  // of the host default list, so a dropped socket surfaced with zero retries. The shape must stay
  // flat — DSH consumes this object verbatim (the v1.20.0 NaN incident came from nesting it).
  const retry = adapter.providerRetryPolicy()
  assert.equal(retry.mode, 'normal')
  assert.ok(retry.retryableCodes.includes('MARVIS_TRANSPORT'))
  assert.equal(typeof retry.initialDelayMs, 'number')
  assert.equal('backoff' in retry, false)
  const models = await adapter.listModels('marvis')
  assert.deepEqual(models.map((m) => m.id), ['default'])
  assert.equal(models[0].provider, 'marvis')
  assert.match(adapter.providerInfo('marvis').name, /Marvis/)
})

test('U52 an oversized prompt is truncated to the flatten cap before it is sent', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  const adapter = makeAdapter()
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'x'.repeat(320000) }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  const sent = FakeGateway.instances.at(-1).runPayload.message
  assert.ok(Buffer.byteLength(sent, 'utf8') <= 48000)
  assert.ok(sent.startsWith('[历史已截断]'))
})

test('U53 RUN_ERROR becomes a finish error with the RUN_ERROR code', async () => {
  resetConversationCache()
  const adapter = makeAdapter()
  FakeGateway.framesFor = (payload) => framesFor(payload, { run: 'error' })
  try {
    const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }))
    assert.equal(chunks.at(-1).reason.kind, 'error')
    assert.equal(chunks.at(-1).reason.failure.code, CODES.RUN_ERROR)
  } finally {
    FakeGateway.framesFor = framesFor
  }
})

test('U54 a silent socket times out instead of hanging forever', async () => {
  resetConversationCache()
  class SilentGateway extends FakeGateway {
    async request(event, payload) {
      this.requests.push({ event, payload })
      if (event === 'conversations.create') return { ack: { data: { conversation_id: 'conv_x' } }, payload: { conversation_id: 'conv_x' } }
      return { ack: { ok: true, data: {} }, payload: {} }
    }
  }
  const adapter = makeAdapter({ idleTimeoutMs: 50 }, { Gateway: SilentGateway })
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.TIMEOUT)
})

test('U56 per-model image switch overrides the provider-wide flag', () => {
  const adapter = makeAdapter({ imageInput: false, customModels: [{ id: 'vision', name: 'Vision', imageInput: true }] })
  assert.equal(adapter.effectiveImageInput('default'), false)
  assert.equal(adapter.effectiveImageInput('custom:vision'), true)
  assert.equal(adapter.effectiveImageInput('custom:unknown'), false)
  const messages = [{ role: 'user', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }]
  assert.equal(adapter.collectAttachments(messages, adapter.effectiveImageInput('custom:vision')).length, 1)
  assert.equal(adapter.collectAttachments(messages, adapter.effectiveImageInput('default')).length, 0)
})
