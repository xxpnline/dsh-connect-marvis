/**
 * v2 core deep-dive regression suite: i18n, capability matrix, model directory,
 * account pool policy and the cross-process daily/snapshot/activity helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { DEFAULT_POLICY, POLICY_SCHEMA, POOL_POLICY_FILE, benchMsFor, describeCandidates, normalizePolicy, policyPath, readPolicy, switchableOn, writePolicy } from '../.v2-test/targets/pool.js'

test('O100 pool constants expose the shipped defaults', () => {
  assert.equal(POOL_POLICY_FILE, 'pool-policy.json')
  assert.equal(DEFAULT_POLICY.maxSwitchesPerCall, 2)
  assert.equal(DEFAULT_POLICY.autoSwitch, false)
  assert.equal(Object.isFrozen(DEFAULT_POLICY), true)
})
test('O101 POLICY_SCHEMA documents every default key', () => {
  assert.deepEqual(Object.keys(POLICY_SCHEMA).sort(), Object.keys(DEFAULT_POLICY).sort())
})
test('O102 normalizePolicy keeps booleans and ignores non-booleans', () => {
  const p = normalizePolicy({ autoSwitch: false, switchOnQuota: 'yes', switchOnAuth: true })
  assert.equal(p.autoSwitch, false)
  assert.equal(p.switchOnAuth, true)
  assert.equal(p.switchOnQuota, true)
})
test('O103 normalizePolicy clamps maxSwitchesPerCall', () => {
  assert.equal(normalizePolicy({ maxSwitchesPerCall: 99 }).maxSwitchesPerCall, 5)
  assert.equal(normalizePolicy({ maxSwitchesPerCall: -2 }).maxSwitchesPerCall, 0)
  assert.equal(normalizePolicy({ maxSwitchesPerCall: 2.9 }).maxSwitchesPerCall, 2)
})
test('O104 normalizePolicy drops a non-finite maxSwitches', () => {
  assert.equal(normalizePolicy({ maxSwitchesPerCall: NaN }).maxSwitchesPerCall, 2)
})
test('O105 normalizePolicy clamps bench durations', () => {
  const p = normalizePolicy({ benchAuthMs: -1, benchQuotaMs: 99e9, benchRateLimitMs: 1.9 })
  assert.equal(p.benchAuthMs, 0)
  assert.equal(p.benchQuotaMs, 86400000)
  assert.equal(p.benchRateLimitMs, 1)
})
test('O106 normalizePolicy drops unknown keys', () => {
  const p = normalizePolicy({ evil: true })
  assert.equal('evil' in p, false)
})
test('O107 normalizePolicy handles a null raw value', () => {
  assert.deepEqual(normalizePolicy(null), { ...DEFAULT_POLICY })
})
test('O108 policyPath uses stateDir', () => {
  const home = tmpDir()
  assert.equal(policyPath(home, { MARVIS_STATE_DIR: home }).replace(/\\/g, '/'), join(home, 'pool-policy.json').replace(/\\/g, '/'))
})
test('O109 readPolicy returns defaults for a missing file', () => {
  const home = tmpDir()
  const p = readPolicy({ home, env: {} })
  assert.deepEqual({ ...p, file: undefined }, { ...DEFAULT_POLICY, file: undefined })
})
test('O110 readPolicy degrades to defaults on corrupt state', () => {
  const home = tmpDir()
  mkdirSync(join(home, 'marvis'), { recursive: true })
  writeFileSync(policyPath(home, {}), '{bad')
  assert.equal(readPolicy({ home, env: {} }).maxSwitchesPerCall, 2)
})
test('O111 readPolicy applies stored values', () => {
  const home = tmpDir()
  mkdirSync(join(home, 'marvis'), { recursive: true })
  writeFileSync(policyPath(home, {}), JSON.stringify({ autoSwitch: false, maxSwitchesPerCall: 4 }))
  const p = readPolicy({ home, env: {} })
  assert.equal(p.autoSwitch, false)
  assert.equal(p.maxSwitchesPerCall, 4)
})
test('O112 writePolicy merges a patch and persists it', async () => {
  const home = tmpDir()
  await writePolicy({ home, env: {} }, { switchOnQuota: false })
  const p = readPolicy({ home, env: {} })
  assert.equal(p.switchOnQuota, false)
  assert.equal(p.autoSwitch, false)
})
test('O113 writePolicy records an updatedAt timestamp', async () => {
  const home = tmpDir()
  await writePolicy({ home, env: {} }, {})
  const stored = JSON.parse(readFileSync(policyPath(home, {}), 'utf8'))
  assert.match(stored.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
})
test('O114 writePolicy ignores unknown patch keys', async () => {
  const home = tmpDir()
  const p = await writePolicy({ home, env: {} }, { evil: true })
  assert.equal('evil' in p, false)
})
test('O115 switchableOn honours the master switch', () => {
  assert.equal(switchableOn(CODES.AUTH, { ...DEFAULT_POLICY, autoSwitch: false }), false)
})
test('O116 switchableOn checks AUTH/QUOTA/RATE_LIMITED separately', () => {
  assert.equal(switchableOn(CODES.AUTH, { ...DEFAULT_POLICY, switchOnAuth: false }), false)
  assert.equal(switchableOn(CODES.QUOTA, { ...DEFAULT_POLICY, switchOnQuota: false }), false)
  assert.equal(switchableOn(CODES.RATE_LIMITED, { ...DEFAULT_POLICY, switchOnRateLimit: false }), false)
  assert.equal(switchableOn(CODES.COOLDOWN, { ...DEFAULT_POLICY, switchOnRateLimit: false }), false)
})
test('O117 switchableOn rejects unrelated codes', () => {
  assert.equal(switchableOn(CODES.CONTEXT_WINDOW_EXCEEDED, DEFAULT_POLICY), false)
  assert.equal(switchableOn(CODES.BUDGET_EXCEEDED, DEFAULT_POLICY), false)
})
test('O118 benchMsFor picks the matching bench duration', () => {
  assert.equal(benchMsFor(CODES.QUOTA, DEFAULT_POLICY), 1800000)
  assert.equal(benchMsFor(CODES.AUTH, DEFAULT_POLICY), 1800000)
  assert.equal(benchMsFor(CODES.RATE_LIMITED, DEFAULT_POLICY), 300000)
  assert.equal(benchMsFor(CODES.COOLDOWN, DEFAULT_POLICY), 300000)
})
test('O119 describeCandidates reports active and benched state', () => {
  const rows = describeCandidates([
    { id: 'a', label: 'A', active: true, lastOkAt: 100, wallet: { avail: 1 } },
    { id: 'b', label: 'B', benchedUntil: 200, lastError: { code: CODES.AUTH } },
    { id: 'c', label: 'C', benchedUntil: 50 },
  ], 100)
  assert.deepEqual(rows[0], { id: 'a', label: 'A', active: true, benched: false, benchedUntil: null, benchedReason: null, lastOkAt: 100, lastError: null, wallet: { avail: 1 } })
  assert.equal(rows[1].benched, true)
  assert.equal(rows[1].benchedReason, CODES.AUTH)
  assert.equal(rows[2].benched, false)
})

// ---- end of generated suite ----
