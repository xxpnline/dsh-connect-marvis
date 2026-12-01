/**
 * R1 red test: a persisted `nextAllowedAt` in the far future must not hang the caller.
 *
 * Reproduces a real hazard: `cloud-pace.json` holds an absolute timestamp. If the wall clock
 * moves backwards — NTP correction after sleep/hibernate, a VM restore, a dual-boot machine
 * where Windows and Linux disagree about UTC — `nextAllowedAt - now` becomes hours. The gate
 * then sleeps for hours inside the first token of a conversation, with no error and no log.
 *
 * The second half of the case is the node-specific trap: `setTimeout` takes an int32, so a
 * delay above 2^31-1 fires on the next tick. A large enough skew therefore does not hang —
 * it spins, rewriting the state file as fast as the disk allows.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CLOUD_PACE_DEFAULTS, paceDecision } from '../.v2-test/targets/cloud-pace.js'

const NOW = 1_800_000_000_000

test('R1a: a nextAllowedAt hours ahead is distrusted, not slept through', () => {
  const state = { version: 1, lastSentAt: NOW, nextAllowedAt: NOW + 3 * 3600_000, minuteStart: NOW, minuteCount: 1 }
  // The clock jumped back three hours; the persisted window says "wait 3 hours".
  const decision = paceDecision({ state, config: CLOUD_PACE_DEFAULTS, now: NOW, random: () => 0 })
  assert.equal(decision.ok, true, 'a wait this long can only mean a clock change, so the slot is free')
})

test('R1b: a minute bucket stamped in the future does not block forever', () => {
  // Clock jumped back inside the same bucket: `minuteStart + 60s - now` is huge.
  const state = { version: 1, lastSentAt: 0, nextAllowedAt: 0, minuteStart: NOW + 5 * 3600_000, minuteCount: 99 }
  const decision = paceDecision({ state, config: CLOUD_PACE_DEFAULTS, now: NOW, random: () => 0 })
  assert.equal(decision.ok, true, 'a bucket that starts in the future is corrupt, not full')
})

test('R1c: an honest wait is still honoured, down to the millisecond', () => {
  const state = { version: 1, lastSentAt: NOW - 500, nextAllowedAt: NOW + 1_500, minuteStart: NOW - 500, minuteCount: 1 }
  const decision = paceDecision({ state, config: CLOUD_PACE_DEFAULTS, now: NOW, random: () => 0 })
  assert.equal(decision.ok, false)
  assert.equal(decision.reason, 'interval')
  assert.equal(decision.waitMs, 1_500)
})

test('R1d: the rpm wait is clamped to the remaining bucket, never negative', () => {
  const state = { version: 1, lastSentAt: NOW - 1_000, nextAllowedAt: 0, minuteStart: NOW - 59_000, minuteCount: 12 }
  const decision = paceDecision({ state, config: CLOUD_PACE_DEFAULTS, now: NOW, random: () => 0 })
  assert.equal(decision.ok, false)
  assert.equal(decision.reason, 'rpm')
  assert.equal(decision.waitMs, 1_000)
  assert.ok(decision.waitMs > 0)
})
