/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R38 — the per-minute ceiling has to mean *sixty seconds*, not *one bucket*.
 *
 * The gate shipped in v1.24.0 counted admissions in a fixed window keyed on the wall-clock
 * minute (`minuteStart` / `minuteCount`). A fixed window has a known failure mode: the last
 * seconds of one bucket and the first seconds of the next are two separate quotas, so a caller
 * can legally send the full ceiling at 11:59:58 and another full ceiling at 12:00:02. That is
 * twice the advertised density inside a single real minute — and density is the one thing the
 * endpoint refuses this machine for.
 *
 * These tests fail against the fixed-window implementation and pass against the trailing one.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CLOUD_JITTER_MS,
  CLOUD_MAX_PER_MINUTE,
  CLOUD_MIN_INTERVAL_MS,
  emptyPaceState,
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
const MINUTE = 60_000
/** A minute boundary: every fixed-window implementation resets here. */
const BOUNDARY = 1_200_000

/** Admit `count` requests one second apart, ending just before `stopBefore`. */
function fill(state, stopBefore, count) {
  let next = state
  const start = stopBefore - count * 1_000
  for (let i = 0; i < count; i += 1) {
    next = paceCommit({ state: next, config: NO_JITTER, now: start + i * 1_000, jitter: 0 })
  }
  return next
}

// ------------------------------------------------------------ R38a: boundary straddle

test('R38a: no sixty-second span may ever carry two buckets worth of requests', () => {
  // Drive the gate the way a caller actually meets it: the interval gate releases one attempt
  // every couple of seconds, and the ceiling decides when that attempt may start.
  // A fixed window resets 60s after its first admission, so the twelve requests it admitted
  // just before the reset and the twelve it admits right after are 24 requests inside ~48s.
  let state = emptyPaceState()
  const admitted = []
  const step = CLOUD_MIN_INTERVAL_MS
  // A real epoch: the state file drops non-positive timestamps as junk, and a synthetic clock
  // starting at zero would quietly lose the first admission and weaken the very assertion here.
  for (let t = BOUNDARY; t < BOUNDARY + 180_000; t += step) {
    const decision = paceDecision({ state, config: NO_JITTER, now: t, random: () => 0 })
    if (!decision.ok) continue
    state = paceCommit({ state, config: NO_JITTER, now: t, jitter: 0 })
    admitted.push(t)
  }

  let worst = 0
  for (const end of admitted) {
    const inWindow = admitted.filter((at) => at > end - MINUTE && at <= end).length
    if (inWindow > worst) worst = inWindow
  }

  assert.ok(admitted.length > 20, 'the run exercised both sides of a bucket boundary: ' + admitted.length)
  assert.ok(
    worst <= CLOUD_MAX_PER_MINUTE,
    'a trailing minute carried ' + worst + ' requests, ceiling is ' + CLOUD_MAX_PER_MINUTE,
  )
})

test('R38b: a slot frees exactly when the oldest admission leaves the window', () => {
  const oldest = BOUNDARY - 12_000
  const state = fill(emptyPaceState(), BOUNDARY, CLOUD_MAX_PER_MINUTE)

  const justBefore = paceDecision({ state, config: NO_JITTER, now: oldest + MINUTE - 1, random: () => 0 })
  assert.equal(justBefore.ok, false)
  assert.equal(justBefore.waitMs, 1)

  const justAfter = paceDecision({ state, config: NO_JITTER, now: oldest + MINUTE + 1, random: () => 0 })
  assert.equal(justAfter.ok, true, 'one admission aged out, so one slot is free again')
  assert.equal(justAfter.reason, 'ok')
})

// ------------------------------------------------------------ R38c: upgrade path

test('R38c: a file written before the trailing window still reads as busy', () => {
  // A v1.24.26 file: a full bucket, no admission timestamps.
  const legacy = { version: 1, lastSentAt: 0, nextAllowedAt: 0, minuteStart: BOUNDARY, minuteCount: CLOUD_MAX_PER_MINUTE, recent: [] }
  const decision = paceDecision({ state: legacy, config: NO_JITTER, now: BOUNDARY + 30_000, random: () => 0 })

  assert.equal(decision.ok, false, 'upgrading must not hand out a second quota for a bucket already spent')
  assert.equal(decision.reason, 'rpm')
  assert.equal(decision.waitMs, 30_000)
})

test('R38d: once timestamps exist the stale bucket no longer blocks', () => {
  // Same spent bucket, but the trailing window already says the minute is over.
  const state = {
    version: 1,
    lastSentAt: 0,
    nextAllowedAt: 0,
    minuteStart: BOUNDARY,
    minuteCount: CLOUD_MAX_PER_MINUTE,
    recent: [BOUNDARY + 30_000],
  }
  const decision = paceDecision({ state, config: NO_JITTER, now: BOUNDARY + 120_001, random: () => 0 })

  assert.equal(decision.ok, true, 'the bucket it describes elapsed two minutes ago')
})

// ------------------------------------------------------------ R38e: input hygiene

test('R38e: junk timestamps are dropped instead of trusted', () => {
  const state = normalizePaceState({
    recent: ['x', -5, Number.NaN, 0, Number.POSITIVE_INFINITY, 1_234, '1700000000000'],
  })
  assert.deepEqual(state.recent, [1_234, 1_700_000_000_000])

  // A future stamp must not pin the window open: it is not counted, so the gate stays open.
  const future = normalizePaceState({ recent: [Date.now() + 10 * MINUTE] })
  const decision = paceDecision({ state: future, config: NO_JITTER, now: Date.now(), random: () => 0 })
  assert.equal(decision.ok, true, 'a clock that stepped back must not freeze the gate')
})

test('R38f: the recorded window is pruned on every commit', () => {
  let state = emptyPaceState()
  // 400 admissions spread over 400 seconds: only the last minute may survive.
  for (let i = 0; i < 400; i += 1) {
    state = paceCommit({ state, config: NO_JITTER, now: BOUNDARY + i * 1_000, jitter: 0 })
  }
  assert.equal(state.recent.length, 60, 'the window holds the trailing minute, not the whole run')
  assert.equal(state.recent[state.recent.length - 1], BOUNDARY + 399_000, 'the newest admission is kept')
  assert.ok(state.recent[0] > BOUNDARY + 399_000 - MINUTE, 'the oldest entry is inside the trailing minute')

  // The ceiling is not bypassed by the pruning either.
  const decision = paceDecision({ state, config: NO_JITTER, now: BOUNDARY + 399_001, random: () => 0 })
  assert.equal(decision.ok, false)
  assert.equal(decision.reason, 'rpm')
})
