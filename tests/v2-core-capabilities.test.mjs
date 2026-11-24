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

import { ACTION_COUNT, ACTION_META, LANE_ACTIONS, OBSERVED_ACTIONS, RISK_LEVELS, VERIFIED_ACTIONS, assertCoverage, lanes, riskBreakdown } from '../.v2-test/targets/capabilities.js'

test('C200 RISK_LEVELS contains exactly the three renderable classes', () => {
  assert.deepEqual([...RISK_LEVELS], ['read', 'write', 'control'])
  assert.equal(Object.isFrozen(RISK_LEVELS), true)
})
test('C201 assertCoverage passes with the shipped matrix', () => {
  assert.deepEqual(assertCoverage(), { verified: VERIFIED_ACTIONS.length, observed: OBSERVED_ACTIONS.length, total: ACTION_COUNT })
})
test('C202 assertCoverage detects a missing row', () => {
  assert.throws(() => assertCoverage({ verified: ['does.not.exist'] }), /ACTION_META is missing 1 action\(s\): does.not.exist/)
})
test('C203 assertCoverage detects an extra row outside the tier lists', () => {
  assert.throws(() => assertCoverage({ verified: [], observed: [] }), /ACTION_META has .* action\(s\) outside the tier lists/)
})
test('C204 assertCoverage rejects an invalid risk level', () => {
  assert.throws(() => assertCoverage({ meta: { 'x.y': { risk: 'danger', summary: 's', summaryEn: 'e' } }, verified: ['x.y'], observed: [] }), /risk must be one of/)
})
test('C205 assertCoverage rejects a row without a summary', () => {
  assert.throws(() => assertCoverage({ meta: { 'x.y': { risk: 'read', summaryEn: 'e' } }, verified: ['x.y'], observed: [] }), /needs summary and summaryEn/)
})
test('C206 assertCoverage rejects a non-object row', () => {
  assert.throws(() => assertCoverage({ meta: { 'x.y': null }, verified: ['x.y'], observed: [] }), /is not an object/)
})
test('C207 VERIFIED_ACTIONS are deduplicated', () => {
  assert.equal(new Set(VERIFIED_ACTIONS).size, VERIFIED_ACTIONS.length)
})
test('C208 OBSERVED_ACTIONS contains the two conversation actions', () => {
  assert.deepEqual([...OBSERVED_ACTIONS], ['conversations.create', 'agent.run'])
})
test('C209 ACTION_COUNT equals the sum of both tiers', () => {
  assert.equal(ACTION_COUNT, VERIFIED_ACTIONS.length + OBSERVED_ACTIONS.length)
  assert.ok(ACTION_COUNT >= 30)
})
test('C210 every verified action has a lane entry', () => {
  const all = LANE_ACTIONS.flatMap((lane) => lane.actions)
  for (const name of VERIFIED_ACTIONS) assert.ok(all.includes(name), name)
})
test('C211 lanes returns one row per action with full metadata', () => {
  const all = lanes()
  assert.equal(all.length, LANE_ACTIONS.length)
  for (const lane of all) {
    assert.equal(lane.count, lane.actions.length)
    assert.equal(lane.rows.length, lane.actions.length)
    assert.equal(lane.tiers.verified + lane.tiers.observed, lane.count)
    assert.equal(lane.byRisk.read + lane.byRisk.write + lane.byRisk.control, lane.count)
    for (const row of lane.rows) {
      assert.ok(row.summary && row.summaryEn)
      assert.ok(RISK_LEVELS.includes(row.risk))
    }
  }
})
test('C212 lanes marks the observed lane', () => {
  const convo = lanes().find((lane) => lane.lane === 'conversation')
  assert.equal(convo.tier, 'observed')
  assert.deepEqual(convo.tiers, { verified: 0, observed: 2 })
})
test('C213 lanes accepts a custom metadata map', () => {
  const name = LANE_ACTIONS[0].actions[0]
  const rows = lanes({ meta: { [name]: { lane: 'misc', tier: 'verified', risk: 'read', summary: 'custom summary', summaryEn: 'custom' } } })
  assert.equal(rows[0].rows[0].summary, 'custom summary')
})
test('C214 riskBreakdown counts the shipped rows', () => {
  const b = riskBreakdown()
  assert.equal(b.read + b.write + b.control, ACTION_COUNT)
  assert.ok(b.control >= 10)
})
test('C215 riskBreakdown works with a custom map', () => {
  assert.deepEqual(riskBreakdown({ a: { risk: 'read' }, b: { risk: 'write' }, c: { risk: 'write' } }), { read: 1, write: 2, control: 0 })
})
test('C216 ACTION_META rows carry matching lane and tier fields', () => {
  for (const [name, row] of Object.entries(ACTION_META)) {
    assert.ok(row.lane && row.tier)
    assert.ok(['verified', 'observed'].includes(row.tier), name)
  }
})

// ---- end of generated suite ----
