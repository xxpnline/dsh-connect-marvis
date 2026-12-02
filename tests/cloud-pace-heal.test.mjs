/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R40 — a bucket stamped in the future has to heal, not calcify.
 *
 * Found on a real machine, not invented: `~/.dsh/marvis/cloud-pace.json` carried
 * `minuteStart: 1800000060000` (2027-01-15, the base clock of a test run that wrote into the
 * real state directory) next to a `minuteCount` that had climbed to 276 — and kept climbing.
 *
 * `paceDecision` already refused to trust that stamp: a bucket "in the future" cannot be an
 * honest one, so it counted as expired and the machine kept working. `paceCommit` tested only
 * `now - start >= MINUTE_MS`, which for a future stamp is *negative*, i.e. never expired. So the
 * two functions disagreed, the counter incremented once per request without ever resetting, and
 * the file could not heal itself.
 *
 * Treating it as merely cosmetic would be wrong twice over: a rollback to an older build (which
 * trusts the bucket unconditionally) would receive a wait measured in weeks, and the file was
 * lying about a number operators read during an incident.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CLOUD_JITTER_MS, CLOUD_MAX_PER_MINUTE, CLOUD_MIN_INTERVAL_MS, emptyPaceState, paceCommit, paceDecision } from '../.v2-test/targets/cloud-pace.js'

const CONFIG = Object.freeze({
  paceMinIntervalMs: CLOUD_MIN_INTERVAL_MS,
  paceJitterMs: CLOUD_JITTER_MS,
  paceMaxPerMinute: CLOUD_MAX_PER_MINUTE,
  paceEnabled: true,
})

const NO_JITTER = Object.freeze({ ...CONFIG, paceJitterMs: 0 })
const MINUTE = 60_000
/** Real epoch, well away from 0 — `normalizeRecent` treats a 0 stamp as garbage. */
const NOW = 1_796_200_000_000
/** Stamped in the future: a clock that ran ahead, or a file written by another clock. */
const FUTURE = NOW + 400 * 24 * 60 * MINUTE

/** The poisoned shape observed on disk: future bucket, big count, trailing window already empty. */
function poisoned() {
  return { version: 1, lastSentAt: NOW - 90_000, nextAllowedAt: NOW - 88_000, minuteStart: FUTURE, minuteCount: 276, recent: [] }
}

// ------------------------------------------------------------ R40a: the commit heals the stamp

test('R40a: committing on a future-stamped bucket starts a fresh bucket instead of extending it', () => {
  const next = paceCommit({ state: poisoned(), config: NO_JITTER, now: NOW, jitter: 0 })
  assert.equal(next.minuteStart, NOW, 'the bucket has to move to the present')
  assert.equal(next.minuteCount, 1, 'and the count has to restart at one, not resume at 277')
})

// ------------------------------------------------------------ R40b: both sides now agree

test('R40b: after one commit the file is honest enough for the ceiling to work again', () => {
  let state = paceCommit({ state: poisoned(), config: NO_JITTER, now: NOW, jitter: 0 })
  // Eleven more admissions inside the same minute must be allowed, the twelfth must not.
  // Three seconds apart clears the two-second interval without leaving the minute.
  const STEP = 3_000
  for (let i = 1; i < CLOUD_MAX_PER_MINUTE; i += 1) {
    const decision = paceDecision({ state, config: NO_JITTER, now: NOW + i * STEP })
    assert.equal(decision.ok, true, `admission ${i + 1} inside a fresh bucket must pass, got ${decision.reason}`)
    state = paceCommit({ state, config: NO_JITTER, now: NOW + i * STEP, jitter: 0 })
  }
  const blocked = paceDecision({ state, config: NO_JITTER, now: NOW + (CLOUD_MAX_PER_MINUTE - 1) * STEP + 1 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'rpm')
  assert.equal(state.minuteCount, CLOUD_MAX_PER_MINUTE, 'the counter must describe the last minute, not the file history')
})

// ------------------------------------------------------------ R40c: same rule on both sides

test('R40c: the expiry rule is identical in decision and commit for every stamp shape', () => {
  const stamps = [
    ['never used', 0],
    ['live bucket', NOW - 10_000],
    ['just expired', NOW - MINUTE],
    ['long expired', NOW - 5 * MINUTE],
    ['in the future', FUTURE],
  ]
  for (const [label, start] of stamps) {
    const state = { version: 1, lastSentAt: 0, nextAllowedAt: 0, minuteStart: start, minuteCount: 99, recent: [] }
    // `paceDecision` speaks about this bucket only when `recent` is empty, which it is here.
    const decision = paceDecision({ state, config: NO_JITTER, now: NOW })
    const committed = paceCommit({ state, config: NO_JITTER, now: NOW, jitter: 0 })
    const decisionTrusted = decision.ok === false && decision.reason === 'rpm'
    const commitTrusted = committed.minuteStart === start && committed.minuteCount === 100
    assert.equal(decisionTrusted, commitTrusted, `${label}: decision trusted=${decisionTrusted} but commit trusted=${commitTrusted}`)
  }
})

// ------------------------------------------------------------ R40d: ordinary expiry still resets

test('R40d: a bucket that simply expired still restarts at one', () => {
  const state = { ...emptyPaceState(), minuteStart: NOW - MINUTE, minuteCount: 9 }
  const next = paceCommit({ state, config: NO_JITTER, now: NOW, jitter: 0 })
  assert.equal(next.minuteStart, NOW)
  assert.equal(next.minuteCount, 1)
})

// ------------------------------------------------------------ R40e: live buckets are untouched

test('R40e: a live bucket keeps its start and grows by exactly one', () => {
  const state = { ...emptyPaceState(), minuteStart: NOW - 10_000, minuteCount: 5 }
  const next = paceCommit({ state, config: NO_JITTER, now: NOW, jitter: 0 })
  assert.equal(next.minuteStart, NOW - 10_000, 'a bucket inside its minute must not be moved')
  assert.equal(next.minuteCount, 6)
})
