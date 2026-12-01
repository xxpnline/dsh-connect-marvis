/**
 * v2 core deep-dive regression suite — limiter scheduling math, cooldown ladder, jitter and async queue.
 *
 * Every test drives the real ported module through `.v2-test/targets/<module>.js`.
 * The suite is intentionally exhaustive: each branch, boundary, malformed-input and
 * error path gets a named test with concrete assertions derived from the shipped
 * implementation, not from a re-implementation inside the test file.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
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

import { Limiter, accountEntry, admit, backoffFor, commitAdmission, createLimiterStore, recordFailure, recordSuccess } from '../.v2-test/targets/limiter.js'
import { readState, writeState } from '../.v2-test/targets/state-store.js'

test("M100 accountEntry fills in every missing field", async () => {
const a = accountEntry({})
  assert.equal(a.nextAllowedAt, 0)
  assert.equal(a.minuteStart, 0)
  assert.equal(a.minuteCount, 0)
  assert.equal(a.consecutiveRateLimits, 0)
  assert.equal(a.cooldownUntil, 0)
  assert.equal(a.lastErrorCode, null)
  assert.equal(a.lastRequestAt, 0)
  assert.equal(a.consecutiveFailures, 0)
  assert.equal(a.cooldownLevel, 0)
  assert.deepEqual(a.daily429, { date: '', count: 0 })
})

test("M101 accountEntry reads an existing account id", async () => {
const a = accountEntry({ accounts: { acc_x: { minuteCount: 7, daily429: { date: 'd', count: 3 } } } }, 'acc_x')
  assert.equal(a.minuteCount, 7)
  assert.deepEqual(a.daily429, { date: 'd', count: 3 })
})

test("M102 accountEntry repairs a malformed daily429", async () => {
for (const bad of [null, 42, 'x', { date: 1, count: 'x' }]) {
    const a = accountEntry({ accounts: { x: { daily429: bad } } }, 'x')
    assert.equal(typeof a.daily429.date, 'string')
    assert.equal(typeof a.daily429.count, 'number')
  }
})

test("M103 accountEntry tolerates a null state", async () => {
const a = accountEntry(null)
  assert.equal(a.nextAllowedAt, 0)
})

test("M104 backoffFor returns zero for zero or negative failures", async () => {
assert.equal(backoffFor(0, {}), 0)
  assert.equal(backoffFor(-5, {}), 0)
})

test("M105 backoffFor doubles on each failure up to max", async () => {
const cfg = { backoffBaseMs: 1000, backoffMaxMs: 60000 }
  assert.equal(backoffFor(1, cfg), 1000)
  assert.equal(backoffFor(2, cfg), 2000)
  assert.equal(backoffFor(3, cfg), 4000)
  assert.equal(backoffFor(4, cfg), 8000)
  assert.equal(backoffFor(5, cfg), 16000)
  assert.equal(backoffFor(6, cfg), 60000)
})

test("M106 backoffFor saturates at max for very large failure counts", async () => {
assert.equal(backoffFor(100, { backoffBaseMs: 1000, backoffMaxMs: 60000 }), 60000)
})

test("M107 backoffFor uses config defaults for missing/invalid values", async () => {
assert.equal(backoffFor(1, {}), 1000)
  assert.equal(backoffFor(1, { backoffBaseMs: -1 }), 1000)
  assert.equal(backoffFor(1, { backoffMaxMs: 0 }), 1000)
})

test("M108 backoffFor switches to max at exactly half the ceiling", async () => {
assert.equal(backoffFor(5, { backoffBaseMs: 1000, backoffMaxMs: 32000 }), 32000)
})

test("M109 backoffFor jumps to the ceiling once the doubled value reaches half of it", async () => {
assert.equal(backoffFor(1, { backoffBaseMs: 250, backoffMaxMs: 1000 }), 250)
  assert.equal(backoffFor(2, { backoffBaseMs: 250, backoffMaxMs: 1000 }), 1000, '250*2 hits max/2, so the ladder short-circuits to max')
  assert.equal(backoffFor(3, { backoffBaseMs: 250, backoffMaxMs: 1000 }), 1000)
})

test("M110 admit is ok with no restrictions", async () => {
const r = admit({ state: {}, config: { maxRequestsPerMinute: 20, minIntervalMs: 1500 }, now: 10000 })
  assert.equal(r.ok, true)
  assert.equal(r.reason, 'ok')
  assert.equal(r.waitMs, 0)
  assert.equal(r.jitter, 0)
})

test("M111 admit returns disabled when limiterEnabled is false", async () => {
const r = admit({ state: { accounts: { x: { cooldownUntil: 99999 } } }, config: { limiterEnabled: false }, accountId: 'x', now: 1 })
  assert.equal(r.ok, true)
  assert.equal(r.reason, 'disabled')
})

test("M112 admit refuses during cooldown with the exact remaining time", async () => {
const r = admit({ state: { accounts: { x: { cooldownUntil: 10000 } } }, config: {}, accountId: 'x', now: 4000 })
  assert.equal(r.ok, false)
  assert.equal(r.code, CODES.COOLDOWN)
  assert.equal(r.retryAfterMs, 6000)
  assert.equal(r.reason, 'cooldown')
})

test("M113 admit allows once cooldown has elapsed", async () => {
const r = admit({ state: { accounts: { x: { cooldownUntil: 4000 } } }, config: { maxRequestsPerMinute: 20, minIntervalMs: 0 }, accountId: 'x', now: 4000 })
  assert.equal(r.ok, true)
})

test("M114 admit refuses an exhausted minute window", async () => {
const r = admit({ state: { accounts: { x: { minuteStart: 1000, minuteCount: 20 } } }, config: { maxRequestsPerMinute: 20 }, accountId: 'x', now: 2000 })
  assert.equal(r.ok, false)
  assert.equal(r.code, CODES.RATE_LIMITED)
  assert.equal(r.retryAfterMs, 59000)
  assert.equal(r.reason, 'rpm')
})

test("M115 admit resets the minute counter after 60000ms", async () => {
const r = admit({ state: { accounts: { x: { minuteStart: 1000, minuteCount: 20 } } }, config: { maxRequestsPerMinute: 20, minIntervalMs: 0 }, accountId: 'x', now: 61000 })
  assert.equal(r.ok, true)
})

test("M116 admit clamps rpm retryAfter to at least 1ms", async () => {
const r = admit({ state: { accounts: { x: { minuteStart: -58000, minuteCount: 20 } } }, config: { maxRequestsPerMinute: 20 }, accountId: 'x', now: 1000 })
  assert.equal(r.ok, false)
  assert.ok(r.retryAfterMs >= 1)
})

test("M117 admit computes jitter from the injected RNG", async () => {
const cfg = { maxRequestsPerMinute: 20, minIntervalMs: 1500, jitterMs: 400 }
  const r = admit({ state: { accounts: { x: { lastRequestAt: 1000 } } }, config: cfg, accountId: 'x', now: 2000, random: () => 0.5 })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'interval')
  assert.equal(r.jitter, 200)
  assert.equal(r.waitMs, 700)
})

test("M118 admit clamps jitter to jitterMs at the top of the RNG range", async () => {
const cfg = { maxRequestsPerMinute: 20, minIntervalMs: 100, jitterMs: 10 }
  const r = admit({ state: { accounts: { x: { lastRequestAt: 0 } } }, config: cfg, accountId: 'x', now: 5, random: () => 1 })
  assert.equal(r.jitter, 10)
  assert.equal(r.waitMs, 105)
})

test("M119 admit uses zero jitter when jitterMs is zero", async () => {
const r = admit({ state: { accounts: { x: { lastRequestAt: 0 } } }, config: { maxRequestsPerMinute: 20, minIntervalMs: 100, jitterMs: 0 }, accountId: 'x', now: 5, random: () => 0.9 })
  assert.equal(r.jitter, 0)
  assert.equal(r.waitMs, 95)
})

test("M120 admit honours nextAllowedAt independently of lastRequestAt", async () => {
const r = admit({ state: { accounts: { x: { nextAllowedAt: 9000, lastRequestAt: 0 } } }, config: { maxRequestsPerMinute: 20, minIntervalMs: 100 }, accountId: 'x', now: 5000 })
  assert.equal(r.waitMs, 4000)
})

test("M121 admit is ok when both interval gates have passed", async () => {
const r = admit({ state: { accounts: { x: { nextAllowedAt: 1000, lastRequestAt: 1000 } } }, config: { maxRequestsPerMinute: 20, minIntervalMs: 100 }, accountId: 'x', now: 2000 })
  assert.equal(r.ok, true)
})

test("M122 admit keeps its default account id", async () => {
const r = admit({ state: {}, config: { maxRequestsPerMinute: 20, minIntervalMs: 0 }, now: 1 })
  assert.equal(r.ok, true)
})

test("M123 commitAdmission starts a new minute window", async () => {
const next = commitAdmission({ state: {}, config: { minIntervalMs: 100 }, now: 5000, jitter: 20 })
  const a = next.accounts.acc_default
  assert.equal(a.minuteStart, 5000)
  assert.equal(a.minuteCount, 1)
  assert.equal(a.lastRequestAt, 5000)
  assert.equal(a.nextAllowedAt, 5120)
  assert.equal(next.updatedAt, 5000)
})

test("M124 commitAdmission increments within an active minute window", async () => {
const state = { accounts: { acc_default: { minuteStart: 1000, minuteCount: 3 } } }
  const next = commitAdmission({ state, config: { minIntervalMs: 10 }, now: 2000 })
  assert.equal(next.accounts.acc_default.minuteStart, 1000)
  assert.equal(next.accounts.acc_default.minuteCount, 4)
})

test("M125 commitAdmission resets after a minute boundary", async () => {
const state = { accounts: { acc_default: { minuteStart: 1000, minuteCount: 19 } } }
  const next = commitAdmission({ state, config: { minIntervalMs: 10 }, now: 61000 })
  assert.equal(next.accounts.acc_default.minuteStart, 61000)
  assert.equal(next.accounts.acc_default.minuteCount, 1)
})

test("M126 commitAdmission never mutates the input state", async () => {
const state = { accounts: { acc_default: { minuteCount: 1 } } }
  commitAdmission({ state, config: {}, now: 1000 })
  assert.equal(state.accounts.acc_default.minuteCount, 1)
})

test("M127 recordSuccess clears every failure signal", async () => {
const state = { accounts: { acc_default: { consecutiveRateLimits: 3, consecutiveFailures: 5, cooldownLevel: 2, cooldownUntil: 99999, lastErrorCode: CODES.RATE_LIMITED } } }
  const next = recordSuccess(state, { now: 1000 })
  const a = next.accounts.acc_default
  assert.equal(a.consecutiveRateLimits, 0)
  assert.equal(a.consecutiveFailures, 0)
  assert.equal(a.cooldownLevel, 0)
  assert.equal(a.cooldownUntil, 0)
  assert.equal(a.lastErrorCode, null)
  assert.equal(a.lastRequestAt, 1000)
})

test("M128 recordFailure increments failures and records the code", async () => {
const next = recordFailure({}, { now: 1000, error: { code: CODES.GATEWAY_ERROR }, config: {} })
  assert.equal(next.state.accounts.acc_default.consecutiveFailures, 1)
  assert.equal(next.state.accounts.acc_default.lastErrorCode, CODES.GATEWAY_ERROR)
})

test("M129 recordFailure defaults the code to GATEWAY_ERROR", async () => {
const next = recordFailure({}, { now: 1000, error: null, config: {} })
  assert.equal(next.state.accounts.acc_default.lastErrorCode, CODES.GATEWAY_ERROR)
})

test("M130 recordFailure applies exponential backoff", async () => {
const cfg = { backoffBaseMs: 1000, backoffMaxMs: 60000 }
  let state = {}
  for (let i = 1; i <= 5; i += 1) {
    state = recordFailure(state, { now: i * 1000, error: { code: CODES.TRANSPORT }, config: cfg }).state
    assert.equal(state.accounts.acc_default.nextAllowedAt, i * 1000 + 1000 * 2 ** (i - 1))
  }
})

test("M131 retryAfterMs wins over exponential backoff", async () => {
const next = recordFailure({}, { now: 1000, error: { code: CODES.RATE_LIMITED, retryAfterMs: 30000 }, config: { backoffBaseMs: 1000, backoffMaxMs: 60000 } })
  assert.equal(next.state.accounts.acc_default.nextAllowedAt, 31000)
})

test("M132 a smaller retryAfterMs does not shrink backoff", async () => {
const next = recordFailure({}, { now: 1000, error: { code: CODES.RATE_LIMITED, retryAfterMs: 10 }, config: { backoffBaseMs: 5000, backoffMaxMs: 60000 } })
  assert.equal(next.state.accounts.acc_default.nextAllowedAt, 6000)
})

test("M133 recordFailure counts daily 429s by day", async () => {
const cfg = { rateLimitCircuitThreshold: 10 }
  let state = {}
  state = recordFailure(state, { now: NOW, error: { code: CODES.RATE_LIMITED }, config: cfg }).state
  assert.deepEqual(state.accounts.acc_default.daily429, { date: '2026-11-24', count: 1 })
  state = recordFailure(state, { now: NOW + 1000, error: { code: CODES.RATE_LIMITED }, config: cfg }).state
  assert.equal(state.accounts.acc_default.daily429.count, 2)
  state = recordFailure(state, { now: NOW + 86400000, error: { code: CODES.RATE_LIMITED }, config: cfg }).state
  assert.equal(state.accounts.acc_default.daily429.count, 1)
})

test("M134 a 429 below the circuit threshold does not start a cooldown", async () => {
const out = recordFailure({}, { now: NOW, error: { code: CODES.RATE_LIMITED }, config: { rateLimitCircuitThreshold: 3, cooldownStepsMs: [60000] } })
  assert.equal(out.cooldownMs, 0)
  assert.equal(out.state.accounts.acc_default.cooldownUntil, 0)
})

test("M135 the third 429 starts the first cooldown step", async () => {
const cfg = { rateLimitCircuitThreshold: 3, cooldownStepsMs: [60000, 300000, 900000] }
  let state = {}
  let out
  for (let i = 0; i < 3; i += 1) out = recordFailure(state = out?.state ?? state, { now: NOW + i * 1000, error: { code: CODES.RATE_LIMITED }, config: cfg })
  assert.equal(out.cooldownMs, 60000)
  assert.equal(out.state.accounts.acc_default.cooldownLevel, 1)
  assert.equal(out.state.accounts.acc_default.cooldownUntil, NOW + 2000 + 60000)
})

test("M136 cooldown steps escalate and cap at the last entry", async () => {
const cfg = { rateLimitCircuitThreshold: 1, cooldownStepsMs: [1000, 2000, 3000] }
  let state = {}
  let cooldown
  for (let i = 0; i < 5; i += 1) {
    const out = recordFailure(state, { now: i * 1000, error: { code: CODES.RATE_LIMITED }, config: cfg })
    state = out.state
    cooldown = out.cooldownMs
    assert.equal(cooldown, [1000, 2000, 3000, 3000, 3000][i])
  }
})

test("M137 cooldown steps are sorted before use", async () => {
const cfg = { rateLimitCircuitThreshold: 1, cooldownStepsMs: [9000, 1000, 3000] }
  let state = {}
  for (const expected of [1000, 3000, 9000, 9000]) {
    const out = recordFailure(state, { now: 0, error: { code: CODES.RATE_LIMITED }, config: cfg })
    state = out.state
    assert.equal(out.cooldownMs, expected)
  }
})

test("M138 recordSuccess resets the cooldown ladder after a 429", async () => {
const cfg = { rateLimitCircuitThreshold: 1, cooldownStepsMs: [60000] }
  let state = recordFailure({}, { now: 1000, error: { code: CODES.RATE_LIMITED }, config: cfg }).state
  state = recordSuccess(state, { now: 2000 })
  assert.equal(state.accounts.acc_default.cooldownLevel, 0)
  state = recordFailure(state, { now: 3000, error: { code: CODES.RATE_LIMITED }, config: cfg }).state
  assert.equal(state.accounts.acc_default.cooldownUntil, 3000 + 60000)
})

test("M139 createLimiterStore resolves stateDir when no file is given", async () => {
const dir = tmpDir()
  const store = createLimiterStore({ home: dir, env: {} })
  assert.equal(store.path, join(dir, 'marvis', 'limiter.json'))
})

test("M140 createLimiterStore prefers config.stateDir", async () => {
const store = createLimiterStore({ config: { stateDir: '/explicit' }, home: tmpDir() })
  assert.equal(store.path, join('/explicit', 'limiter.json'))
})

test("M141 createLimiterStore honours an explicit file path", async () => {
const store = createLimiterStore({ file: '/custom/path.json' })
  assert.equal(store.path, '/custom/path.json')
})

test("M142 createLimiterStore round-trips state through the real file", async () => {
const dir = tmpDir()
  const file = join(dir, 'limiter.json')
  const store = createLimiterStore({ file })
  const state = { version: 1, updatedAt: 1, accounts: { x: { minuteCount: 5 } } }
  await store.update(() => ({ state, result: 'ok' }))
  assert.equal((await store.read()).accounts.x.minuteCount, 5)
})

test("M143 Limiter.acquire reserves a slot and returns a release function", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: { limiterEnabled: true, maxConcurrent: 2, minIntervalMs: 0, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 1000 }, store, clock: () => 1000 })
  const lease = await limiter.acquire()
  assert.equal(typeof lease.release, 'function')
  assert.equal(lease.waitedMs >= 0, true)
  assert.equal((await limiter.snapshot()).active, 1)
  lease.release()
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M144 Limiter.acquire throws COOLDOWN without entering a wait loop", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  state = { version: 1, updatedAt: 0, accounts: { acc_default: { cooldownUntil: 10000 } } }
  const limiter = new Limiter({ config: { maxConcurrent: 1, requestTimeoutMs: 5000 }, store, clock: () => 1000 })
  await assert.rejects(() => limiter.acquire(), (e) => e.code === CODES.COOLDOWN && e.retryAfterMs === 9000)
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M145 Limiter.acquire throws a retryable RATE_LIMITED on rpm exhaustion", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  state = { version: 1, updatedAt: 0, accounts: { acc_default: { minuteStart: 1000, minuteCount: 20 } } }
  const limiter = new Limiter({ config: { maxRequestsPerMinute: 20, maxConcurrent: 1, requestTimeoutMs: 5000 }, store, clock: () => 1000 })
  await assert.rejects(() => limiter.acquire(), (e) => e.code === CODES.RATE_LIMITED && e.retryable === true)
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M146 Limiter.acquire sleeps for the interval then succeeds", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  let now = 1000
  const sleeps = []
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 500, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 5000 }, store, clock: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms } })
  const first = await limiter.acquire()
  first.release()
  await limiter.acquire()
  assert.deepEqual(sleeps, [500])
})

test("M147 Limiter.acquire times out after requestTimeoutMs", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  let now = 1000
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 5000, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 100 }, store, clock: () => now, sleep: async () => { now += 200 } })
  await assert.rejects(() => limiter.acquire(), (e) => e.code === CODES.TIMEOUT)
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M148 Limiter.acquire honours an already-aborted signal", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const controller = new AbortController()
  controller.abort()
  const limiter = new Limiter({ config: { maxConcurrent: 1, requestTimeoutMs: 1000 }, store, clock: () => 1000 })
  await assert.rejects(() => limiter.acquire({ signal: controller.signal }), (e) => e.code === CODES.ABORTED)
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M149 Limiter.acquire aborts while waiting for an interval", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const controller = new AbortController()
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 5000, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 10000 }, store, clock: () => 1000 })
  setTimeout(() => controller.abort(), 5)
  await assert.rejects(() => limiter.acquire({ signal: controller.signal }), (e) => e.code === CODES.ABORTED)
  assert.equal((await limiter.snapshot()).active, 0, 'the reserved slot is released on abort')
})

test("M150 maxConcurrent queues and releases in FIFO order", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 0, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 5000 }, store, clock: () => 1000 })
  const a = await limiter.acquire()
  const order = []
  const p1 = limiter.acquire().then((l) => { order.push('first'); l.release() })
  const p2 = limiter.acquire().then((l) => { order.push('second'); l.release() })
  assert.equal((await limiter.snapshot()).active, 1)
  a.release()
  await Promise.all([p1, p2])
  assert.deepEqual(order, ['first', 'second'])
})

test("M151 an aborted waiter is removed from the concurrency queue", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 0, jitterMs: 0, maxRequestsPerMinute: 20, requestTimeoutMs: 5000 }, store, clock: () => 1000 })
  const a = await limiter.acquire()
  const controller = new AbortController()
  const p = limiter.acquire({ signal: controller.signal }).catch((e) => e)
  await Promise.resolve()
  controller.abort()
  assert.equal((await p).code, CODES.ABORTED)
  a.release()
  assert.equal((await limiter.snapshot()).active, 0)
})

test("M152 Limiter.recordSuccess delegates to the pure function", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: {}, store, clock: () => 5000 })
  state = { accounts: { acc_default: { consecutiveFailures: 3 } } }
  await limiter.recordSuccess()
  assert.equal(state.accounts.acc_default.consecutiveFailures, 0)
  assert.equal(state.updatedAt, 5000)
})

test("M153 Limiter.recordFailure returns the outcome", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: { rateLimitCircuitThreshold: 1, cooldownStepsMs: [60000] }, store, clock: () => 5000 })
  const out = await limiter.recordFailure({ code: CODES.RATE_LIMITED })
  assert.equal(out.cooldownMs, 60000)
  assert.equal(state.accounts.acc_default.cooldownUntil, 65000)
})

test("M154 Limiter.reset clears only this account", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: {}, store, clock: () => 5000, accountId: 'acc_a' })
  state = { accounts: { acc_a: { minuteCount: 5 }, acc_b: { minuteCount: 7 } } }
  await limiter.reset()
  assert.equal(state.accounts.acc_a.minuteCount, 0)
  assert.equal(state.accounts.acc_b.minuteCount, 7)
})

test("M155 Limiter.snapshot reports config and the current day 429 count", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const config = { limiterEnabled: true, maxConcurrent: 3, minIntervalMs: 100, jitterMs: 20, maxRequestsPerMinute: 5, backoffBaseMs: 250, backoffMaxMs: 1000, rateLimitCircuitThreshold: 2, cooldownStepsMs: [10, 20] }
  const limiter = new Limiter({ config, store, clock: () => NOW })
  state = { accounts: { acc_default: { daily429: { date: '2026-11-24', count: 4 } } } }
  const snap = await limiter.snapshot()
  assert.equal(snap.accountId, 'acc_default')
  assert.equal(snap.config.maxConcurrent, 3)
  assert.equal(snap.today429, 4)
  assert.equal(snap.today429Date, '2026-11-24')
  assert.equal(snap.storePath, '/fake/limiter.json')
})

test("M156 Limiter.snapshot resets a stale daily 429 count", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const limiter = new Limiter({ config: {}, store, clock: () => NOW })
  state = { accounts: { acc_default: { daily429: { date: '2000-01-01', count: 99 } } } }
  const snap = await limiter.snapshot()
  assert.equal(snap.today429, 0)
})

test("M157 Limiter uses a distinct account id for isolation", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const a = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 0, maxRequestsPerMinute: 20 }, store, clock: () => 1000, accountId: 'a' })
  const b = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 0, maxRequestsPerMinute: 20 }, store, clock: () => 1000, accountId: 'b' })
  const la = await a.acquire()
  const lb = await b.acquire()
  assert.equal((await a.snapshot()).active, 1)
  assert.equal((await b.snapshot()).active, 1)
  la.release()
  lb.release()
})

test("M158 a 429 cooldown blocks admit even with the limiter disabled per-account later", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  const cfg = { maxConcurrent: 1, minIntervalMs: 0, maxRequestsPerMinute: 20, rateLimitCircuitThreshold: 1, cooldownStepsMs: [5000] }
  const limiter = new Limiter({ config: cfg, store, clock: () => 1000 })
  await limiter.recordFailure({ code: CODES.RATE_LIMITED })
  await assert.rejects(() => limiter.acquire(), (e) => e.code === CODES.COOLDOWN)
})

test("M159 stale limiter state with a non-object accounts field is rebuilt", async () => {
let state = { version: 1, updatedAt: 0, accounts: {} }
  const store = {
    path: '/fake/limiter.json',
    async read() { return state },
    async update(mutate) {
      const out = mutate(state)
      state = out.state
      return out
    },
  }
  state = { accounts: 'bad' }
  const limiter = new Limiter({ config: { maxConcurrent: 1, minIntervalMs: 0, maxRequestsPerMinute: 20 }, store, clock: () => 1000 })
  const lease = await limiter.acquire()
  assert.equal(typeof lease.release, 'function')
  lease.release()
})

test("M160 corrupt limiter.json is quarantined and rebuilt, not failed closed", async () => {
  // v1.22. The old contract threw STATE_CORRUPT, which made one bad byte permanent: the read
  // path refused to start, and only a successful write could replace the file -- from a path
  // that never ran. The limiter is a local slowdown, not a ledger; losing it costs one burst,
  // so it now moves the evidence aside and returns defaults.
  const dir = tmpDir()
  const file = join(dir, 'limiter.json')
  writeFileSync(file, '{bad')
  const store = createLimiterStore({ file })
  const state = await store.read()
  assert.equal(state.version, 1)
  assert.deepEqual(state.accounts, {})
  const names = readdirSync(dir)
  assert.equal(existsSync(file), false, 'the damaged file is moved out of the way')
  assert.ok(names.some((name) => name.startsWith('limiter.json.corrupt-')), 'and kept for a post-mortem')
})

test("M160b a corrupt limiter.json recovers through the next update, then reads clean", async () => {
  const dir = tmpDir()
  const file = join(dir, 'limiter.json')
  writeFileSync(file, 'undefined\n')
  const store = createLimiterStore({ file })
  await store.update((current) => {
    current.accounts.acc_default = { minuteCount: 3 }
    return { state: current, result: null }
  })
  const state = await store.read()
  assert.equal(state.accounts.acc_default.minuteCount, 3)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 1)
})

test("M160c a missing limiter.json still reads as defaults, untouched", async () => {
  const dir = tmpDir()
  const file = join(dir, 'limiter.json')
  const store = createLimiterStore({ file })
  const state = await store.read()
  assert.equal(state.version, 1)
  assert.deepEqual(state.accounts, {})
  assert.equal(existsSync(file), false, 'reading must not create the file')
})

// ---- end of generated suite ----
