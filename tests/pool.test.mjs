/**
 * P01–P09: the pool policy module (`lib/pool.js`).
 *
 * These assertions are the contract the adapter relies on: a policy file can only narrow the
 * shipped defaults, a corrupt file never breaks a turn, and the switch decision is a pure
 * function of the failure code plus the flags (so A09–A12 can drive the real adapter).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { CODES } from '../.v2-test/targets/errors.js'
import {
  DEFAULT_POLICY,
  POLICY_SCHEMA,
  benchMsFor,
  describeCandidates,
  normalizePolicy,
  policyPath,
  readPolicy,
  switchableOn,
  writePolicy,
} from '../.v2-test/targets/pool.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-pool-'))
}

test('P01 defaults: switching is off, and the per-reason switches stay ready', () => {
  // v1.22: off by default. The cloud endpoint's risk control is decided per machine, so
  // rotation cannot find a clean account -- it only raises the density that caused the block.
  assert.equal(DEFAULT_POLICY.autoSwitch, false)
  assert.equal(DEFAULT_POLICY.switchOnAuth, true)
  assert.equal(DEFAULT_POLICY.switchOnQuota, true)
  assert.equal(DEFAULT_POLICY.switchOnRateLimit, true)
  assert.equal(DEFAULT_POLICY.maxSwitchesPerCall, 2)
})

test('P02 normalizePolicy drops unknown keys and clamps the numbers', () => {
  const policy = normalizePolicy({
    autoSwitch: 'yes',
    switchOnQuota: false,
    maxSwitchesPerCall: 99,
    benchQuotaMs: -5,
    benchAuthMs: 1e12,
    evil: 'rm -rf',
  })
  assert.equal(policy.autoSwitch, false, 'non-boolean keeps the default')
  assert.equal(policy.switchOnQuota, false)
  assert.equal(policy.maxSwitchesPerCall, 5, 'capped at 5')
  assert.equal(policy.benchQuotaMs, 0, 'negative clamps to 0')
  assert.equal(policy.benchAuthMs, 24 * 60 * 60 * 1000, 'capped at a day')
  assert.equal('evil' in policy, false)
})

test('P03 policyPath follows MARVIS_STATE_DIR and the plugin state directory', () => {
  const dir = tempDir()
  assert.equal(policyPath(dir, {}), join(dir, 'marvis', 'pool-policy.json'))
  const custom = join(dir, 'elsewhere')
  assert.equal(policyPath(dir, { MARVIS_STATE_DIR: custom }), join(custom, 'pool-policy.json'))
})

test('P04 a missing file means defaults, not an error', () => {
  const dir = tempDir()
  const policy = readPolicy({ home: dir, env: {} })
  assert.equal(policy.autoSwitch, false)
  assert.equal(policy.file, policyPath(dir, {}))
})

test('P05 a corrupt file degrades to defaults instead of failing the turn', () => {
  const dir = tempDir()
  const file = policyPath(dir, {})
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '{ this is not json', 'utf8')
  const policy = readPolicy({ home: dir, env: {} })
  assert.equal(policy.autoSwitch, false)
  assert.equal(policy.switchOnQuota, true)
})

test('P06 writePolicy persists a sanitized partial patch and returns the merge', async () => {
  const dir = tempDir()
  const policy = await writePolicy({ home: dir, env: {} }, { autoSwitch: false, maxSwitchesPerCall: 1, junk: true })
  assert.equal(policy.autoSwitch, false)
  assert.equal(policy.maxSwitchesPerCall, 1)
  const stored = JSON.parse(readFileSync(policyPath(dir, {}), 'utf8'))
  assert.equal(stored.autoSwitch, false)
  assert.equal(stored.junk, undefined)
  assert.equal(typeof stored.updatedAt, 'string')
  assert.equal(JSON.stringify(stored).includes('token'), false)
})

test('P07 switchableOn maps each code to its flag and respects the master switch', () => {
  // v1.22: the defaults now have the master switch off, so the per-code expectations turn it
  // back on explicitly -- this test is about the mapping, not about the shipped default.
  const base = { ...DEFAULT_POLICY, autoSwitch: true }
  assert.equal(switchableOn(CODES.AUTH, base), true)
  assert.equal(switchableOn(CODES.QUOTA, base), true)
  assert.equal(switchableOn(CODES.RATE_LIMITED, base), true)
  assert.equal(switchableOn(CODES.COOLDOWN, base), true)
  assert.equal(switchableOn(CODES.TIMEOUT, base), false, 'transport problems do not rotate')
  // v1.21: a risk block is provider-wide; rotating is what causes it, so the default is off.
  assert.equal(switchableOn(CODES.RISK_BLOCKED, base), false, 'a risk block must never rotate: rotating is what causes it')
  assert.equal(
    switchableOn(CODES.RISK_BLOCKED, { ...base, switchOnAuth: true, switchOnQuota: true, switchOnRateLimit: true }),
    false,
    'no combination of the three switches may rotate a provider-wide risk block',
  )
  assert.equal(switchableOn(CODES.INTERNAL, base), false)
  assert.equal(switchableOn(CODES.AUTH, { ...base, autoSwitch: false }), false)
  assert.equal(switchableOn(CODES.QUOTA, { ...base, switchOnQuota: false }), false)
  assert.equal(switchableOn(CODES.RATE_LIMITED, { ...base, switchOnRateLimit: false }), false)
})

test('P08 benchMsFor picks the window per failure kind', () => {
  const policy = { ...DEFAULT_POLICY, benchAuthMs: 1, benchQuotaMs: 2, benchRateLimitMs: 3 }
  assert.equal(benchMsFor(CODES.AUTH, policy), 1)
  assert.equal(benchMsFor(CODES.QUOTA, policy), 2)
  assert.equal(benchMsFor(CODES.RATE_LIMITED, policy), 3)
  assert.equal(benchMsFor(CODES.COOLDOWN, policy), 3)
  assert.equal(benchMsFor(CODES.RISK_BLOCKED, policy), 3, 'a risk block uses the short window, never the 30-minute auth bench')
})

test('P09 describeCandidates explains an empty pool: benched vs usable', () => {
  const now = 1_000_000
  const rows = describeCandidates(
    [
      { id: 'a', label: 'a', active: true, benchedUntil: now + 5000, lastError: { code: CODES.QUOTA }, wallet: { avail: 0 } },
      { id: 'b', label: 'b', benchedUntil: 0, lastOkAt: '2026-11-23T00:00:00.000Z' },
    ],
    now,
  )
  assert.equal(rows[0].benched, true)
  assert.equal(rows[0].benchedReason, CODES.QUOTA)
  assert.equal(rows[1].benched, false)
  assert.equal(rows[1].benchedUntil, null)
  assert.equal(rows[0].active, true)
  assert.deepEqual(Object.keys(POLICY_SCHEMA).sort(), [
    'autoSwitch',
    'benchAuthMs',
    'benchQuotaMs',
    'benchRateLimitMs',
    'maxSwitchesPerCall',
    'switchOnAuth',
    'switchOnQuota',
    'switchOnRateLimit',
  ])
})
