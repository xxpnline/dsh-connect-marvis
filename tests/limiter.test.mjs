/**
 * Limiter tests L01–L10 (PLAN §4.1). Timing is driven by an injected clock/sleep so the
 * assertions are exact rather than wall-clock flaky; storage is an in-memory store except
 * where a real file is the thing under test (L09/L10).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { admit, backoffFor, commitAdmission, Limiter, recordFailure, recordSuccess } from '../.v2-test/targets/limiter.js'
import { checkBudget } from '../.v2-test/targets/budget.js'
import { readState, withStateLock } from '../.v2-test/targets/state-store.js'

function config(overrides = {}) {
  return normalizeConfig({
    maxConcurrent: 1,
    minIntervalMs: 1500,
    jitterMs: 400,
    maxRequestsPerMinute: 20,
    backoffBaseMs: 1000,
    backoffMaxMs: 60000,
    rateLimitCircuitThreshold: 3,
    cooldownStepsMs: [60000, 300000, 900000],
    ...overrides,
  })
}

function memStore(initial = { version: 1, updatedAt: 0, accounts: {} }) {
  return {
    path: 'mem://limiter',
    value: initial,
    async read() {
      return this.value
    },
    async update(mutate) {
      const produced = mutate(this.value)
      this.value = produced.state
      return produced
    },
  }
}

function fakeClock() {
  const box = { t: 0 }
  return {
    box,
    now: () => box.t,
    sleep: async (ms) => {
      box.t += ms
    },
  }
}

/** @param {number} n */
function rateError(n = 1) {
  return { code: CODES.RATE_LIMITED, retryAfterMs: undefined, message: `429 #${n}` }
}

// L01: maxConcurrent=1 means the second acquire waits for the first release.
test('L01 maxConcurrent=1 queues the second acquire until release', async () => {
  const limiter = new Limiter({ config: config({ minIntervalMs: 0, jitterMs: 0, maxRequestsPerMinute: 100 }), store: memStore() })
  const first = await limiter.acquire()
  let secondDone = false
  const secondPromise = limiter.acquire().then((lease) => {
    secondDone = true
    return lease
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(secondDone, false)
  first.release()
  const second = await secondPromise
  assert.equal(secondDone, true)
  assert.ok(second.waitedMs >= 20, `waitedMs=${second.waitedMs}`)
  second.release()
})

// L02: consecutive acquisitions respect minIntervalMs + jitter (1500 + 0..400).
// The fake clock makes the interval deterministic, so each jitter value gets an exact
// assertion: a limiter that silently drops the random draw yields 1500 on every case.
test('L02 minimum interval applies the exact jitter draw', async () => {
  async function gap(overrides) {
    const clock = fakeClock()
    const limiter = new Limiter({
      config: config(overrides.config),
      store: memStore(),
      clock: clock.now,
      sleep: clock.sleep,
      random: overrides.random,
    })
    const starts = []
    for (let i = 0; i < 2; i += 1) {
      const lease = await limiter.acquire()
      starts.push(clock.now())
      lease.release()
    }
    return starts[1] - starts[0]
  }

  // jitterMs=0 is the control: the interval is exactly the configured minimum.
  assert.equal(await gap({ config: { jitterMs: 0 }, random: () => 0.5 }), 1500)

  // random()=0.5 → floor(0.5 * (400 + 1)) = 200 → 1700 exactly.
  assert.equal(await gap({ config: { jitterMs: 400 }, random: () => 0.5 }), 1700)

  // random()=0.999 → floor(0.999 * (400 + 1)) = 400 → 1900 exactly (the inclusive
  // upper bound: Math.random() never returns 1, so 1900 is the practical maximum).
  assert.equal(await gap({ config: { jitterMs: 400 }, random: () => 0.999 }), 1900)

  // Defensive: an injected random provider that returns exactly 1 must clamp to jitterMs,
  // not produce jitterMs+1 (1901). Production Math.random cannot do this, but a fake or a
  // future runtime stub might; the clamp is zero-cost.
  assert.equal(await gap({ config: { jitterMs: 400 }, random: () => 1 }), 1900)
})

// L03: the 21st admit inside one minute is refused with a retryAfter.
test('L03 maxRequestsPerMinute=20 refuses the 21st with retryAfter>0', () => {
  const cfg = config({ minIntervalMs: 0, jitterMs: 0 })
  let state = { version: 1, updatedAt: 0, accounts: {} }
  for (let i = 0; i < 20; i += 1) {
    const decision = admit({ state, config: cfg, now: 1000 })
    assert.equal(decision.ok, true)
    state = commitAdmission({ state, config: cfg, now: 1000, jitter: 0 })
  }
  const denied = admit({ state, config: cfg, now: 1000 })
  assert.equal(denied.ok, false)
  assert.equal(denied.code, CODES.RATE_LIMITED)
  assert.ok(denied.retryAfterMs > 0)
  assert.equal(denied.reason, 'rpm')
})

// L04: exponential backoff doubles from 1s and caps at 60s.
test('L04 exponential backoff 1000→2000→4000→8000→16000→60000', () => {
  const cfg = config()
  let state = { version: 1, updatedAt: 0, accounts: {} }
  const expected = [1000, 2000, 4000, 8000, 16000, 60000]
  for (let i = 0; i < expected.length; i += 1) {
    const outcome = recordFailure(state, { now: 0, error: { code: CODES.GATEWAY_ERROR }, config: cfg })
    state = outcome.state
    const account = state.accounts.acc_default
    assert.equal(account.nextAllowedAt - 0, expected[i], `failure ${i + 1}`)
  }
  assert.equal(backoffFor(9, cfg), 60000)
})

// L05: a gateway-provided retryAfter overrides the smaller exponential backoff.
test('L05 retryAfter=5000 wins over backoff', () => {
  const cfg = config()
  let state = { version: 1, updatedAt: 0, accounts: {} }
  const outcome = recordFailure(state, { now: 1000, error: { code: CODES.RATE_LIMITED, retryAfterMs: 5000 }, config: cfg })
  state = outcome.state
  assert.equal(state.accounts.acc_default.nextAllowedAt - 1000, 5000)
})

// L06: three consecutive 429s trip the circuit and set a 60s cooldown.
test('L06 3×429 trips a 60000ms cooldown', () => {
  const cfg = config()
  let state = { version: 1, updatedAt: 0, accounts: {} }
  let cooldownMs = 0
  for (let i = 0; i < 3; i += 1) {
    const outcome = recordFailure(state, { now: i, error: rateError(i), config: cfg })
    state = outcome.state
    cooldownMs = outcome.cooldownMs
  }
  assert.equal(cooldownMs, 60000)
  assert.equal(state.accounts.acc_default.cooldownUntil - 2, 60000)
})

// L07: further 429s escalate 300000 → 900000 and stay capped.
test('L07 cooldown ladder escalates 300000→900000 and caps', () => {
  const cfg = config()
  let state = { version: 1, updatedAt: 0, accounts: {} }
  const seen = []
  for (let i = 0; i < 5; i += 1) {
    const outcome = recordFailure(state, { now: i, error: rateError(i), config: cfg })
    state = outcome.state
    if (outcome.cooldownMs) seen.push(outcome.cooldownMs)
  }
  assert.deepEqual(seen, [60000, 300000, 900000])
  const again = recordFailure(state, { now: 99, error: rateError(9), config: cfg })
  assert.equal(again.cooldownMs, 900000)
})

// L08: while cooling down the limiter refuses before any reservation/agent.run.
test('L08 cooling down throws MARVIS_COOLDOWN and sends nothing', async () => {
  const cfg = config()
  const store = memStore({
    version: 1,
    updatedAt: 0,
    accounts: { acc_default: { cooldownUntil: 120000, minuteStart: 0, minuteCount: 5, lastRequestAt: 0, nextAllowedAt: 0 } },
  })
  const limiter = new Limiter({ config: cfg, store, clock: () => 1000 })
  await assert.rejects(limiter.acquire(), (err) => err.code === CODES.COOLDOWN)
  const account = store.value.accounts.acc_default
  assert.equal(account.minuteCount, 5, 'no reservation was committed')
  assert.equal(limiter.active, 0, 'slot released on refusal')
})

// L09: budget gate fails closed once today's usage reaches the limit.
test('L09 daily budget exhaustion throws MARVIS_BUDGET_EXCEEDED (fail closed)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-l09-'))
  const cfg = normalizeConfig({ stateDir: dir, budgetDailyTokens: 100 })
  const today = new Date().toISOString().slice(0, 10)
  writeFileSync(join(dir, 'usage.json'), JSON.stringify({ version: 1, budget: { date: today, usedTokens: 100 } }))
  assert.throws(() => checkBudget({ home: dir, config: cfg }), (err) => err.code === CODES.BUDGET_EXCEEDED)
  writeFileSync(join(dir, 'usage.json'), '{corrupt')
  assert.throws(() => checkBudget({ home: dir, config: cfg }), (err) => err.code === CODES.STATE_CORRUPT)
  const lenient = normalizeConfig({ stateDir: dir, budgetFailClosed: false })
  assert.equal(checkBudget({ home: dir, config: lenient }).usedTokens, 0)
  rmSync(dir, { recursive: true, force: true })
})

// L10: corrupt state and a live lock are distinguishable failures.
test('L10 corrupt state / live lock throw distinct codes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-l10-'))
  const file = join(dir, 'limiter.json')
  writeFileSync(file, 'not-json')
  assert.throws(() => readState(file, { accounts: {} }), (err) => err.code === CODES.STATE_CORRUPT)
  const lock = join(dir, 'x.lock')
  // v1.24.30 (R42): a pid that is provably gone is now reclaimed on sight, so "pid: 1" (absent on
  // Windows) would no longer produce a timeout. Our own pid is alive by definition, which is the
  // shape this test is about: a lock someone is holding right now.
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }))
  await assert.rejects(
    withStateLock(lock, () => 'never', { timeoutMs: 100 }),
    (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
  )
  rmSync(dir, { recursive: true, force: true })
})
