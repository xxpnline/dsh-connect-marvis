/**
 * A01–A08 (PLAN-v0.2 §4.1): account store validation, masking, selection and the three
 * mutually exclusive failover paths (AUTH rotates once; QUOTA and RATE_LIMITED never do).
 *
 * A06–A08 drive the real `MarvisAdapter` through a fake gateway, so they assert the branch
 * the runtime actually takes, not a re-implementation of it in the test.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AUTH_BENCH_MS, AccountStore } from '../.v2-test/targets/accounts.js'
import { MarvisAdapter, resetConversationCache } from '../.v2-test/targets/adapter.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { flatten } from '../.v2-test/targets/flatten.js'
import { DEFAULT_BENCH_RATE_LIMIT_MS as RATE_LIMIT_BENCH_MS, writePolicy } from '../.v2-test/targets/pool.js'
import { createStreamMapper } from '../.v2-test/targets/stream-map.js'

const GOOD_TOKEN = 'mock-token-accounts-0001'
const BAD_TOKEN = 'mock-token-accounts-bad1'

function tempDir(prefix = 'marvis-accounts-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** Frames bound to the response id the adapter chose (same shape as the real gateway). */
function framesFor(payload, text = '你好') {
  const base = { conversation_id: payload.conversation_id, response_id: payload.response_id, trace_id: null }
  return [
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
    { type: 'event', event: 'ag_ui_event', data: { ...base, type: 'RUN_FINISHED', threadId: payload.conversation_id, seq: 6, timestamp: 6 } },
  ]
}

class FakeGateway {
  static instances = []
  static createCalls = 0
  static failRunWith = null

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
      if (FakeGateway.failRunWith) throw FakeGateway.failRunWith
      setImmediate(() => framesFor(payload).forEach((frame) => this.onEvent?.(frame)))
      return { ack: { ok: true, data: { ok: true } }, payload: {} }
    }
    throw new Error(`unexpected request ${event}`)
  }

  close() {
    this.closed = true
  }
}

function makeConfig(dir, extra = {}) {
  return normalizeConfig({
    stateDir: dir,
    limiterEnabled: false,
    budgetEnabled: false,
    quotaGuardEnabled: false,
    ...extra,
  })
}

function makeDeps(store, extra = {}) {
  const healthCalls = []
  return {
    healthCalls,
    deps: {
      accountStore: store,
      checkHealth: async ({ token }) => {
        healthCalls.push(token)
        if (token === BAD_TOKEN) throw new MarvisError(CODES.AUTH, { status: 401, detail: '401' })
        return { agentReady: true }
      },
      getWallet: async () => ({ avail: 9000000, total: 10000000, used: 1000000 }),
      Gateway: FakeGateway,
      flatten,
      createStreamMapper,
      ...extra,
    },
  }
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

function streamOptions() {
  return { provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }
}

test('A01 add validates label/host/port and leaves the file unchanged on rejection', async () => {
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(store.add({ label: '', host: '127.0.0.1', port: 10123, token: 't' }), (err) => err.code === CODES.CONFIG)
  await assert.rejects(store.add({ label: 'remote', host: '10.0.0.5', port: 10123, token: 't' }), (err) => err.code === CODES.CONFIG)
  await assert.rejects(store.add({ label: 'port0', host: '127.0.0.1', port: 0, token: 't' }), (err) => err.code === CODES.CONFIG)
  await assert.rejects(store.add({ label: 'empty-token', host: '127.0.0.1', port: 10123, token: '  ' }), (err) => err.code === CODES.CONFIG)
  assert.equal(store.list().length, 0)
})

test('A02 list masks the token (8-char prefix, no plaintext)', async () => {
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const created = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  const [listed] = store.list()
  assert.equal(listed.token, 'mock-tok****(24)')
  assert.equal(listed.token.includes(GOOD_TOKEN), false)
  assert.equal(created.token.includes(GOOD_TOKEN), false)
  assert.equal(store.list({ mask: false })[0].token, GOOD_TOKEN)
})

test('A03 use selects by label and by id', async () => {
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  const a2 = await store.add({ label: 'a2', host: 'localhost', port: 10124, token: 'mock-token-accounts-0002' })
  assert.equal(store.active().id, a1.id)
  await store.use('a2')
  assert.equal(store.active().id, a2.id)
  await store.use(a1.id)
  assert.equal(store.active().id, a1.id)
})

test('A04 removing the active account needs --force; force clears activeId', async () => {
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  await store.add({ label: 'a2', host: '127.0.0.1', port: 10124, token: 'mock-token-accounts-0002' })
  await assert.rejects(store.remove('a1'), (err) => err.code === CODES.CONFIG)
  assert.equal(store.active().id, a1.id)
  await store.remove('a1', { force: true })
  assert.equal(store.list().length, 1)
  assert.equal(store.list()[0].label, 'a2')
  assert.equal(store.active(), null)
})

test('A05 a failed probe writes lastError but never overwrites lastOkAt', async () => {
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })

  // A successful probe records lastOkAt and clears lastError.
  await store.markOk(a1.id, { avail: 10, total: 20, used: 10 })
  let record = store.list({ mask: false })[0]
  assert.ok(record.lastOkAt)
  assert.equal(record.lastError, null)
  const okAt = record.lastOkAt

  // A later 401 writes lastError only; the previous success timestamp must stay.
  await store.markError(a1.id, new MarvisError(CODES.AUTH, { status: 401, detail: '401' }))
  record = store.list({ mask: false })[0]
  assert.equal(record.lastError.code, CODES.AUTH)
  assert.equal(record.lastOkAt, okAt)
  assert.equal(record.benchedUntil, 0)
  assert.deepEqual(record.wallet, { avail: 10, total: 20, used: 10, status: null })

  // Contrast: a brand-new account that never succeeded keeps lastOkAt null.
  const a2 = await store.add({ label: 'a2', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  await store.markError(a2.id, new MarvisError(CODES.AUTH, { status: 401, detail: '401' }))
  const fresh = store.list({ mask: false }).find((item) => item.id === a2.id)
  assert.equal(fresh.lastError.code, CODES.AUTH)
  assert.equal(fresh.lastOkAt, null)
})

test('A06 AUTH rotates exactly once, benches the bad account and answers', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  FakeGateway.createCalls = 0
  FakeGateway.failRunWith = null
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const bad = await store.add({ label: 'bad', host: '127.0.0.1', port: 10123, token: BAD_TOKEN })
  const good = await store.add({ label: 'good', host: '127.0.0.1', port: 10124, token: GOOD_TOKEN })
  await store.use(bad.id)
  // v1.22: rotation is off by default now; this test is about the rotate path, so opt in.
  await writePolicy({ home: dir, env: {} }, { autoSwitch: true })

  const { deps, healthCalls } = makeDeps(store)
  const adapter = new MarvisAdapter({ config: makeConfig(dir, { failoverOnAuth: true }), home: dir, locale: 'en', deps })
  const before = Date.now()
  const chunks = await collect(adapter.stream(streamOptions()))
  const after = Date.now()

  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.deepEqual(healthCalls, [BAD_TOKEN, GOOD_TOKEN])
  assert.equal(FakeGateway.instances.length, 1)
  assert.equal(FakeGateway.instances[0].options.token, GOOD_TOKEN)
  assert.equal(store.active().id, good.id)
  const benched = store.list({ mask: false }).find((entry) => entry.id === bad.id)
  assert.equal(benched.lastError.code, CODES.AUTH)
  // Bracketed, not banded: the bench happens somewhere inside [before, after], so
  //   benchedUntil - before >= AUTH_BENCH_MS  and  benchedUntil - after <= AUTH_BENCH_MS
  // together pin the window to exactly AUTH_BENCH_MS no matter how long this test itself takes.
  // A "+/- 5000ms" band was here before and it failed at 18.6s of test duration under load: the
  // assertion was measuring the machine, not the bench.
  assert.ok(benched.benchedUntil - before >= AUTH_BENCH_MS)
  assert.ok(benched.benchedUntil - after <= AUTH_BENCH_MS)
})

test('A07 QUOTA does not rotate when failoverOnQuota is false (v0.5 policy can opt out)', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  FakeGateway.failRunWith = null
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  await store.add({ label: 'a2', host: '127.0.0.1', port: 10124, token: 'mock-token-accounts-0002' })
  await store.use(a1.id)

  const walletCalls = []
  const { deps, healthCalls } = makeDeps(store, {
    getWallet: async () => {
      walletCalls.push(1)
      return { avail: 0, total: 10, used: 10 }
    },
  })
  const adapter = new MarvisAdapter({
    config: makeConfig(dir, { quotaGuardEnabled: true, quotaMinAvail: 1000, failoverOnQuota: false }),
    home: dir,
    locale: 'en',
    deps,
  })
  const chunks = await collect(adapter.stream(streamOptions()))

  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.QUOTA)
  assert.equal(healthCalls.length, 1)
  assert.equal(walletCalls.length, 1)
  assert.equal(FakeGateway.instances.length, 0)
  assert.equal(store.active().id, a1.id)
  assert.equal(store.list({ mask: false })[0].benchedUntil, 0)
})

test('A08 a RATE_LIMITED after the first frame never rotates (preflight-only rule)', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  FakeGateway.createCalls = 0
  FakeGateway.failRunWith = new MarvisError(CODES.RATE_LIMITED, { detail: '429 too many requests', retryAfterMs: 5000 })
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  await store.add({ label: 'a2', host: '127.0.0.1', port: 10124, token: 'mock-token-accounts-0002' })
  await store.use(a1.id)

  const config = makeConfig(dir, { failoverOnRateLimit: true, failoverOnAuth: true })
  assert.equal(config.failoverOnRateLimit, true, 'v0.5 honors the flag; rotation is preflight-only')
  assert.equal(config.clamped.failoverOnRateLimit, undefined)

  const { deps } = makeDeps(store)
  const adapter = new MarvisAdapter({ config, home: dir, locale: 'en', deps })
  const chunks = await collect(adapter.stream(streamOptions()))

  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.code, 'RATE_LIMIT')
  assert.equal(FakeGateway.instances.length, 1)
  assert.equal(FakeGateway.instances[0].options.token, GOOD_TOKEN)
  assert.equal(store.active().id, a1.id)
  assert.equal(store.list({ mask: false })[0].benchedUntil, 0)
})

test('A09 QUOTA at preflight rotates to the next account and benches the empty one', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  FakeGateway.createCalls = 0
  FakeGateway.failRunWith = null
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const broke = await store.add({ label: 'broke', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  const rich = await store.add({ label: 'rich', host: '127.0.0.1', port: 10124, token: 'mock-token-accounts-rich' })
  await store.use(broke.id)
  // v1.22: rotation is off by default now; this test is about the rotate path, so opt in.
  await writePolicy({ home: dir, env: {} }, { autoSwitch: true })

  // First token is out of credit, the second still has room: the pool must take over.
  const { deps, healthCalls } = makeDeps(store, {
    getWallet: async ({ token }) => (token === GOOD_TOKEN ? { avail: 0, total: 10, used: 10 } : { avail: 9e6, total: 1e7, used: 1e6 }),
  })
  const adapter = new MarvisAdapter({
    config: makeConfig(dir, { quotaGuardEnabled: true, quotaMinAvail: 1000, failoverOnQuota: true }),
    home: dir,
    locale: 'en',
    deps,
  })
  const before = Date.now()
  const chunks = await collect(adapter.stream(streamOptions()))

  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.deepEqual(healthCalls, [GOOD_TOKEN, 'mock-token-accounts-rich'])
  assert.equal(FakeGateway.instances.length, 1)
  assert.equal(FakeGateway.instances[0].options.token, 'mock-token-accounts-rich')
  assert.equal(store.active().id, rich.id)
  const benched = store.list({ mask: false }).find((entry) => entry.id === broke.id)
  assert.equal(benched.lastError.code, CODES.QUOTA)
  assert.ok(benched.benchedUntil - before >= 29 * 60 * 1000, 'broke is benched for the quota window')

  // The rotation must be visible in the console feed, with labels and a code — never a token.
  const feed = await import('../.v2-test/targets/activity.js').then((m) => m.readActivity(dir, { limit: 5 }))
  const entry = feed.items.find((item) => item.kind === 'switch')
  assert.ok(entry, 'rotation is recorded in activity.jsonl')
  assert.equal(entry.reason, CODES.QUOTA)
  assert.equal(entry.from, 'broke')
  assert.equal(entry.to, 'rich')
  assert.equal(/mock-token|87b843f3|[0-9a-f]{8}-[0-9a-f]{4}/.test(JSON.stringify(entry)), false, 'no token leaks into the feed')
})

test('A10 a preflight 429 rotates when the policy allows it', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  FakeGateway.failRunWith = null
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const throttled = await store.add({ label: 'throttled', host: '127.0.0.1', port: 10123, token: GOOD_TOKEN })
  const clear = await store.add({ label: 'clear', host: '127.0.0.1', port: 10124, token: 'mock-token-accounts-clear' })
  await store.use(throttled.id)
  // v1.22: rotation is off by default now; this test is about the rotate path, so opt in.
  await writePolicy({ home: dir, env: {} }, { autoSwitch: true })

  const { deps, healthCalls } = makeDeps(store, {
    checkHealth: async ({ token }) => {
      healthCalls.push(token)
      if (token === GOOD_TOKEN) throw new MarvisError(CODES.RATE_LIMITED, { status: 429, detail: '429', retryAfterMs: 5000 })
      return { agentReady: true }
    },
  })
  const adapter = new MarvisAdapter({ config: makeConfig(dir, { failoverOnRateLimit: true }), home: dir, locale: 'en', deps })
  const before = Date.now()
  const chunks = await collect(adapter.stream(streamOptions()))
  const after = Date.now()

  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.deepEqual(healthCalls, [GOOD_TOKEN, 'mock-token-accounts-clear'])
  assert.equal(store.active().id, clear.id)
  const benched = store.list({ mask: false }).find((entry) => entry.id === throttled.id)
  assert.equal(benched.lastError.code, CODES.RATE_LIMITED)
  // Bracketed like A06: the bench lands inside [before, after], so >= before and <= after pin the
  // five-minute window without ever depending on how long this test itself took.
  assert.ok(benched.benchedUntil - before >= RATE_LIMIT_BENCH_MS, `the throttled account sits out ${benched.benchedUntil - before}ms, expected about ${RATE_LIMIT_BENCH_MS}ms`)
  assert.ok(benched.benchedUntil - after <= RATE_LIMIT_BENCH_MS, `the throttled account sits out ${benched.benchedUntil - after}ms measured from the call returning, expected about ${RATE_LIMIT_BENCH_MS}ms`)
})

test('A11 autoSwitch=false restores the v0.2 behaviour: no rotation at all', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a1 = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: BAD_TOKEN })
  await store.add({ label: 'a2', host: '127.0.0.1', port: 10124, token: GOOD_TOKEN })
  await store.use(a1.id)

  const { deps, healthCalls } = makeDeps(store)
  const adapter = new MarvisAdapter({ config: makeConfig(dir, { autoSwitch: false }), home: dir, locale: 'en', deps })
  const chunks = await collect(adapter.stream(streamOptions()))

  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.AUTH)
  assert.deepEqual(healthCalls, [BAD_TOKEN], 'the second account is never contacted')
  assert.equal(store.active().id, a1.id)
})

test('A12 maxSwitchesPerCall bounds the walk through a broken pool', async () => {
  resetConversationCache()
  FakeGateway.instances = []
  const dir = tempDir()
  const store = new AccountStore({ home: dir, env: {} })
  const first = await store.add({ label: 'a1', host: '127.0.0.1', port: 10123, token: BAD_TOKEN })
  await store.add({ label: 'a2', host: '127.0.0.1', port: 10124, token: 'bad-2' })
  await store.add({ label: 'a3', host: '127.0.0.1', port: 10125, token: 'bad-3' })
  await store.use(first.id)
  // v1.22: rotation is off by default now; this test is about the rotate path, so opt in.
  await writePolicy({ home: dir, env: {} }, { autoSwitch: true })

  const { deps, healthCalls } = makeDeps(store, {
    checkHealth: async ({ token }) => {
      healthCalls.push(token)
      throw new MarvisError(CODES.AUTH, { status: 401, detail: '401' })
    },
  })
  const adapter = new MarvisAdapter({ config: makeConfig(dir, { maxSwitchesPerCall: 1 }), home: dir, locale: 'en', deps })
  const chunks = await collect(adapter.stream(streamOptions()))

  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(healthCalls.length, 2, 'one rotation, then stop: 1 + maxSwitchesPerCall attempts')
  assert.equal(FakeGateway.instances.length, 0)
})
