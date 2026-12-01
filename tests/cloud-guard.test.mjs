/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearRiskGuard,
  noteRiskBlock,
  resetRiskGuard,
  riskBlockedUntil,
  riskCooldownFor,
  riskRemainingMs,
  riskStrikes,
  RISK_COOLDOWN_MAX_MS,
  RISK_COOLDOWN_MS,
  RISK_COOLDOWN_STEPS,
} from '../.v2-test/targets/cloud-guard.js'

test('G01 the first rest is thirty seconds', () => {
  assert.equal(RISK_COOLDOWN_MS, 30_000)
  assert.equal(riskCooldownFor(1), 30_000)
})

test('G02 the ladder doubles until it reaches the five-minute ceiling', () => {
  const ladder = [1, 2, 3, 4, 5, 6, 12].map((n) => riskCooldownFor(n))
  assert.deepEqual(ladder.slice(0, 4), [30_000, 60_000, 120_000, 240_000], 'each repeat doubles the wait')
  assert.equal(riskCooldownFor(RISK_COOLDOWN_STEPS + 1), RISK_COOLDOWN_MAX_MS, 'the fourth strike and beyond sit at the ceiling')
  assert.equal(RISK_COOLDOWN_MAX_MS, 300_000)
  for (const ms of ladder) assert.ok(ms <= RISK_COOLDOWN_MAX_MS, 'the ladder never exceeds the ceiling')
})

test('G03 a nonsense strike count still yields the first rung, never NaN', () => {
  for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, 1.7]) {
    const ms = riskCooldownFor(bad)
    assert.ok(Number.isFinite(ms) && ms > 0, `riskCooldownFor(${String(bad)}) must be a positive finite number, got ${ms}`)
  }
  assert.equal(riskCooldownFor(0), 30_000)
  assert.equal(riskCooldownFor(1.7), 30_000)
})

test('G04 no block means no wait', () => {
  resetRiskGuard()
  assert.equal(riskRemainingMs(1_000), 0)
  assert.equal(riskBlockedUntil(), 0)
  assert.equal(riskStrikes(), 0)
})

test('G05 a block refuses sends until its window ends', () => {
  resetRiskGuard()
  const now = 5_000_000
  const ms = noteRiskBlock(now)
  assert.equal(ms, 30_000)
  assert.equal(riskRemainingMs(now), 30_000, 'the full window is left immediately after the block')
  assert.equal(riskRemainingMs(now + 10_000), 20_000, 'the remaining time counts down')
  assert.equal(riskRemainingMs(now + 30_000), 0, 'the exact end is already free')
  assert.equal(riskRemainingMs(now + 60_000), 0)
})

test('G06 repeated blocks escalate and the count is visible', () => {
  resetRiskGuard()
  const now = 1_000
  assert.equal(noteRiskBlock(now), 30_000)
  assert.equal(noteRiskBlock(now), 60_000, 'a second block inside the first window doubles the wait')
  assert.equal(noteRiskBlock(now), 120_000)
  assert.equal(riskStrikes(), 3)
  assert.equal(riskRemainingMs(now), 120_000, 'the newest block owns the window')
})

test('G07 the ceiling holds across a long storm', () => {
  resetRiskGuard()
  const now = 1_000
  let ms = 0
  for (let i = 0; i < 40; i += 1) ms = noteRiskBlock(now)
  assert.equal(ms, RISK_COOLDOWN_MAX_MS, 'a long storm cannot push the wait past five minutes')
})

test('G08 a successful call clears both the window and the strike count', () => {
  resetRiskGuard()
  const now = 1_000
  noteRiskBlock(now)
  noteRiskBlock(now)
  assert.equal(riskStrikes(), 2)
  clearRiskGuard()
  assert.equal(riskRemainingMs(now), 0)
  assert.equal(riskStrikes(), 0, 'the ladder restarts from the bottom after a success')
  assert.equal(noteRiskBlock(now), 30_000, 'the next block is a first strike again, not a third')
})

test('G09 resetRiskGuard is a test seam, not a success signal', () => {
  resetRiskGuard()
  noteRiskBlock(1_000)
  resetRiskGuard()
  assert.equal(riskRemainingMs(1_000), 0)
  assert.equal(riskStrikes(), 0)
})
