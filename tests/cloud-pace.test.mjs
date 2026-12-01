/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24 — the cloud route finally has a throttle, and a risk block leaves a trace.
 *
 * Two modules are covered here:
 *
 *  - `cloud-pace.ts`: the gate in front of the cloud endpoint. Before v1.24 the cloud route
 *    had *no* limiter at all, while the local gateway route had one since v0.2. The route
 *    without a throttle was the one whose refusal is triggered by request density.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CLOUD_JITTER_MS,
  CLOUD_MAX_PER_MINUTE,
  CLOUD_MIN_INTERVAL_MS,
  CloudPacer,
  PaceAborted,
  emptyPaceState,
  normalizePaceConfig,
  normalizePaceState,
  paceCommit,
  paceDecision,
} from '../.v2-test/targets/cloud-pace.js'
const CONFIG = Object.freeze({
  paceMinIntervalMs: CLOUD_MIN_INTERVAL_MS,
  paceJitterMs: CLOUD_JITTER_MS,
  paceMaxPerMinute: CLOUD_MAX_PER_MINUTE,
  paceEnabled: true,
})

const NO_JITTER = Object.freeze({ ...CONFIG, paceJitterMs: 0 })

// ---------------------------------------------------------------- cloud-pace: decisions

test('P101: a fresh state may send immediately', () => {
  const decision = paceDecision({ state: emptyPaceState(), config: CONFIG, now: 1_000, random: () => 0 })
  assert.equal(decision.ok, true)
  assert.equal(decision.reason, 'ok')
  assert.equal(decision.waitMs, 0)
})

test('P102: the gap is measured from the previous send, not from the last answer', () => {
  const state = paceCommit({ state: emptyPaceState(), config: NO_JITTER, now: 1_000, jitter: 0 })
  assert.equal(state.lastSentAt, 1_000)
  // 1s later is still inside the 2s window.
  const early = paceDecision({ state, config: NO_JITTER, now: 2_000 })
  assert.equal(early.ok, false)
  assert.equal(early.reason, 'interval')
  assert.equal(early.waitMs, 1_000)
  // Exactly at the boundary it opens.
  const onTime = paceDecision({ state, config: NO_JITTER, now: 3_000 })
  assert.equal(onTime.ok, true)
})

test('P103: jitter widens the gap by the drawn amount and never exceeds its ceiling', () => {
  const state = paceCommit({ state: emptyPaceState(), config: CONFIG, now: 10_000, jitter: 600 })
  // The committed window is lastSentAt + 2000 + 600 = 12600, so 12100 is still too early.
  const early = paceDecision({ state, config: CONFIG, now: 12_100, random: () => 0 })
  assert.equal(early.ok, false)
  assert.equal(early.waitMs, 500)
  const open = paceDecision({ state, config: CONFIG, now: 12_600, random: () => 0 })
  assert.equal(open.ok, true)
  // A pathological random() === 1 is clamped to the ceiling, never to jitterMs + 1.
  const worst = paceDecision({ state: emptyPaceState(), config: CONFIG, now: 0, random: () => 1 })
  assert.ok(worst.jitter <= CONFIG.paceJitterMs)
  assert.equal(worst.jitter, CONFIG.paceJitterMs)
})

test('P104: the per-minute ceiling blocks the request that would exceed it', () => {
  let state = emptyPaceState()
  let now = 100_000
  for (let i = 0; i < CONFIG.paceMaxPerMinute; i += 1) {
    const decision = paceDecision({ state, config: NO_JITTER, now })
    assert.equal(decision.ok, true, `request ${i + 1} should be admitted`)
    state = paceCommit({ state, config: NO_JITTER, now, jitter: 0 })
    now += CONFIG.paceMinIntervalMs
  }
  const over = paceDecision({ state, config: NO_JITTER, now })
  assert.equal(over.ok, false)
  assert.equal(over.reason, 'rpm')
  // The wait points at the end of the bucket, not at "some time later".
  assert.equal(over.waitMs, state.minuteStart + 60_000 - now)
})

test('P105: the bucket rolls over after a minute instead of staying full forever', () => {
  let state = emptyPaceState()
  let now = 200_000
  for (let i = 0; i < CONFIG.paceMaxPerMinute; i += 1) {
    state = paceCommit({ state, config: NO_JITTER, now, jitter: 0 })
    now += CONFIG.paceMinIntervalMs
  }
  assert.equal(state.minuteCount, CONFIG.paceMaxPerMinute)
  const after = paceDecision({ state, config: NO_JITTER, now: state.minuteStart + 60_001 })
  assert.equal(after.ok, true)
})

test('P106: pacing can be switched off, and only an explicit false does it', () => {
  assert.equal(normalizePaceConfig({ paceEnabled: false }).paceEnabled, false)
  assert.equal(normalizePaceConfig({ paceEnabled: 'nope' }).paceEnabled, true)
  assert.equal(normalizePaceConfig({}).paceEnabled, true)
  const off = paceDecision({ state: emptyPaceState(), config: { ...CONFIG, paceEnabled: false }, now: 0 })
  assert.equal(off.ok, true)
  assert.equal(off.reason, 'disabled')
})

test('P107: the long config names win over the short aliases', () => {
  const config = normalizePaceConfig({ cloudMinIntervalMs: 7_000, paceMinIntervalMs: 1_000, cloudMaxPerMinute: 3 })
  assert.equal(config.paceMinIntervalMs, 7_000)
  assert.equal(config.paceMaxPerMinute, 3)
  // Out-of-range values are clamped rather than trusted.
  const clamped = normalizePaceConfig({ cloudMinIntervalMs: -5, cloudMaxPerMinute: 99_999 })
  assert.equal(clamped.paceMinIntervalMs, 0)
  assert.equal(clamped.paceMaxPerMinute, 600)
})

test('P108: a damaged state reads as "never sent" instead of NaN', () => {
  for (const raw of [null, undefined, 42, 'x', [], { lastSentAt: 'nope', minuteCount: -3 }]) {
    const state = normalizePaceState(raw)
    assert.equal(Number.isFinite(state.lastSentAt), true)
    assert.ok(state.lastSentAt >= 0)
    assert.ok(state.minuteCount >= 0)
  }
})

test('P109: a persisted nextAllowedAt survives a restart and still delays the first call', () => {
  // The previous process wrote "do not send before t+5000" and died.
  const persisted = { version: 1, lastSentAt: 1_000, nextAllowedAt: 6_000, minuteStart: 1_000, minuteCount: 1 }
  const decision = paceDecision({ state: persisted, config: NO_JITTER, now: 4_000 })
  assert.equal(decision.ok, false)
  assert.equal(decision.waitMs, 2_000)
})

// ---------------------------------------------------------------- cloud-pace: the gate

function fakeClock(start = 1_800_000_000_000) {
  let now = start
  return {
    base: start,
    clock: () => now,
    advance: (ms) => {
      now += ms
    },
    sleep: async (ms) => {
      now += ms
    },
  }
}

test('P110: two concurrent acquirers are spaced, not fired together', async () => {
  const time = fakeClock()
  const pacer = new CloudPacer({ config: NO_JITTER, clock: time.clock, sleep: time.sleep, random: () => 0 })
  // Replace the disk-backed store with an in-memory one: this test is about the queue.
  let state = emptyPaceState()
  pacer.store.read = async () => state
  pacer.store.update = async (mutate) => {
    const produced = mutate(state)
    state = produced.state
    return produced
  }

  const order = []
  // v1.24.2: acquire() hands back a slot id, and settle() is what re-arms the interval. Claiming
  // a slot and then settling it is the full lifecycle of one request.
  await Promise.all([
    pacer.acquire().then(async (id) => { await pacer.settle(id); order.push('a') }),
    pacer.acquire().then(async (id) => { await pacer.settle(id); order.push('b') }),
  ])
  assert.deepEqual(order, ['a', 'b'])
  // The second acquisition had to wait out the interval.
  assert.equal(state.lastSentAt, time.base + CONFIG.paceMinIntervalMs)
})

test('P111: an aborted wait rejects with PaceAborted and does not poison the queue', async () => {
  const time = fakeClock()
  const pacer = new CloudPacer({ config: NO_JITTER, clock: time.clock, sleep: time.sleep, random: () => 0 })
  let state = emptyPaceState()
  pacer.store.read = async () => state
  pacer.store.update = async (mutate) => {
    const produced = mutate(state)
    state = produced.state
    return produced
  }

  await pacer.settle(await pacer.acquire())
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(() => pacer.acquire(controller.signal), (err) => err instanceof PaceAborted)
  // Aborting did not consume a slot: exactly one admission was ever committed.
  assert.equal(state.minuteCount, 1)
  // The next caller still gets through, after waiting out the window.
  await pacer.settle(await pacer.acquire())
  assert.equal(state.minuteCount, 2)
})

test('P112: snapshot reports the wait without consuming a slot', async () => {
  const time = fakeClock()
  const pacer = new CloudPacer({ config: NO_JITTER, clock: time.clock, sleep: time.sleep, random: () => 0 })
  let state = emptyPaceState()
  pacer.store.read = async () => state
  pacer.store.update = async (mutate) => {
    const produced = mutate(state)
    state = produced.state
    return produced
  }
  await pacer.acquire()
  const snapshot = await pacer.snapshot()
  assert.equal(snapshot.waitMs, CONFIG.paceMinIntervalMs)
  assert.equal(state.minuteCount, 1, 'snapshot must not count as a send')
})
