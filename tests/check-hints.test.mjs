/**
 * Direct tests for the check-hint table split out of `web-routes-console.ts` in v1.6.0.
 *
 * The value of this table is that it can never contradict the id vocabulary: a row for an id that
 * no longer exists is dead weight, and a check with no row silently loses its advice. Both halves
 * are asserted here against the real check list.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CHECK_HINTS, checkHintFor } from '../.v2-test/targets/check-hints.js'
import { buildChecks } from '../.v2-test/targets/web-routes-console.js'

test('H01 every hint is bilingual and says something in both languages', () => {
  const ids = Object.keys(CHECK_HINTS)
  assert.ok(ids.length >= 10, `expected at least 10 hints, got ${ids.length}`)
  for (const id of ids) {
    const hint = CHECK_HINTS[id]
    assert.equal(typeof hint.zh, 'string', `${id}.zh is a string`)
    assert.equal(typeof hint.en, 'string', `${id}.en is a string`)
    assert.ok(hint.zh.length > 8, `${id}.zh must be advice, not a label`)
    assert.ok(hint.en.length > 8, `${id}.en must be advice, not a label`)
    // A hint that leaked a credential or a UUID would be worse than no hint at all.
    assert.equal(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}/.test(hint.zh + hint.en), false, `${id} leaks a uuid`)
    assert.equal(/token\s*[=:]\s*[A-Za-z0-9]/.test(hint.zh + hint.en), false, `${id} leaks a token assignment`)
  }
})

test('H02 an unknown id yields empty strings rather than a guess', () => {
  assert.equal(JSON.stringify(checkHintFor('no.such.check')), JSON.stringify({ zh: '', en: '' }))
  assert.equal(checkHintFor('gateway.reachable').zh.length > 0, true)
})

test('H03 every check the server emits has a hint, and every hint has a check', () => {
  const facts = {
    now: Date.parse('2026-11-28T00:00:00.000Z'),
    budget: { limit: 10, usedTokens: 0 },
    accounts: [],
    snapshots: { file: 'snapshots.json', at: null },
    wallet: null,
    modelCount: 0,
    // v1.15: BuildFacts carries the cloud vault. An empty vault is still a read, which is what
    // this fixture means by "nothing configured"; null would mean the read threw.
    // v1.21: a live risk cooldown is a verdict of its own, so the fixture has to show one —
    // otherwise the `cloud.risk` hint row would look like dead advice left by a removed check.
    cloud: {
      accounts: 0,
      usable: 0,
      active: null,
      renewing: 0,
      stranded: 0,
      expired: 0,
      nearestDays: null,
      addon: { found: true, version: '1.0.0' },
      riskPausedMs: 30_000,
      // v1.24: a finished window is its own verdict, so the fixture carries one; otherwise
      // the `cloud.riskHistory` hint row would look like dead advice.
      riskWindow: { minutes: 335, open: false, startedAt: 1, endedAt: 2, count: 12 },
    },
  }
  const report = {
    gateway: { host: '127.0.0.1', port: 10123, reachable: false, agentReady: false, authSource: '', maskedToken: '' },
    version: '0.0.0',
    stateDir: '',
    models: [],
    limiter: { enabled: true, minIntervalMs: 100, maxConcurrent: 1, account: { consecutiveRateLimits: 0 } },
    budget: { enabled: true, dailyTokens: 0, usedTokens: 0 },
    errors: [],
  }
  // v1.15: the table has to cover both modes, and which verdicts appear depends on the mode,
  // so both are asked. Every id either path can emit must have a hint row, and every row must
  // belong to some path (otherwise it is dead advice left behind by a removed verdict).
  const gatewayIds = buildChecks({ config: { budgetEnabled: true, cloudOnly: false } }, report, facts).map((item) => item.id)
  const cloudIds = buildChecks({ config: { budgetEnabled: true, cloudOnly: true } }, report, facts).map((item) => item.id)
  const ids = [...gatewayIds, ...cloudIds]
  for (const id of ids) {
    assert.ok(Object.prototype.hasOwnProperty.call(CHECK_HINTS, id), `check ${id} has no hint row`)
  }
  assert.ok(cloudIds.length >= 8, `cloud mode emits its own verdicts, got ${cloudIds.length}`)
  assert.equal(gatewayIds.some((id) => id.startsWith('cloud.')), false, 'gateway mode emits no cloud verdicts')
  const emitted = new Set(ids)
  // `check.error` is the fallback the runner pushes when one check throws; it only appears on a
  // broken input, so it can never be observed here but must still carry advice.
  const synthetic = new Set(['check.error'])
  for (const id of Object.keys(CHECK_HINTS)) {
    if (synthetic.has(id)) continue
    assert.ok(emitted.has(id), `hint row ${id} no longer matches any emitted check`)
  }
})
