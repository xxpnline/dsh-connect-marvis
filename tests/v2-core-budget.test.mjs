/**
 * v2 core deep-dive regression suite. Every test drives the real ported module through
 * `../.v2-test/targets/<module>.js` and asserts concrete values, shapes and error codes.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { checkBudget, readBudget, todayKey, usagePath as budgetUsagePath } from '../.v2-test/targets/budget.js'
import { checkBudgetFile } from '../.v2-test/targets/usage.js'
import { writeState, readState } from '../.v2-test/targets/state-store.js'

function budgetConfig(overrides = {}) {
  return normalizeConfig({ budgetDailyTokens: 1000, ...overrides })
}
test('B100 todayKey uses the UTC ISO date', () => {
  assert.equal(todayKey(NOW), '2026-11-24')
  assert.equal(todayKey(0), '1970-01-01')
})
test('B101 budgetUsagePath honours config.stateDir', () => {
  const dir = tmpDir()
  assert.equal(budgetUsagePath({ home: dir, config: { stateDir: dir } }).replace(/\\/g, '/'), join(dir, 'usage.json').replace(/\\/g, '/'))
})
test('B102 readBudget on a missing file reports zero usage', () => {
  const dir = tmpDir()
  const r = readBudget({ home: dir, config: budgetConfig({ stateDir: dir }), env: {}, now: NOW })
  assert.equal(r.usedTokens, 0)
  assert.equal(r.limit, 1000)
  assert.equal(r.remaining, 1000)
  assert.equal(r.date, '2026-11-24')
})
test('B103 readBudget reads today usedTokens from usage.json', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: { date: '2026-11-24', usedTokens: 250 } })
  const r = readBudget({ home: dir, config, env: {}, now: NOW })
  assert.equal(r.usedTokens, 250)
  assert.equal(r.remaining, 750)
})
test('B104 readBudget ignores a stale budget date', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: { date: '2026-11-20', usedTokens: 250 } })
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 0)
})
test('B105 readBudget floors and clamps fractional and negative usage', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  const file = budgetUsagePath({ home: dir, config, env: {} })
  writeState(file, { budget: { date: '2026-11-24', usedTokens: 12.9 } })
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 12)
  writeState(file, { budget: { date: '2026-11-24', usedTokens: -5 } })
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 0)
})
test('B106 readBudget keeps a zero limit and reports it as unlimited', () => {
  // v1.18: 0 is not "a limit of one", it is "no local ceiling" — the credits are the ceiling.
  const dir = tmpDir()
  const r = readBudget({ home: dir, config: { ...budgetConfig({ stateDir: dir }), budgetDailyTokens: 0 }, env: {}, now: NOW })
  assert.equal(r.limit, 0)
  assert.equal(r.unlimited, true)
  assert.equal(r.remaining, 0)
})
test('B107 readBudget fails closed on corrupt state when configured', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir, budgetFailClosed: true })
  writeFileSync(budgetUsagePath({ home: dir, config, env: {} }), '{bad')
  assert.throws(() => readBudget({ home: dir, config, env: {}, now: NOW }), (e) => e.code === CODES.STATE_CORRUPT)
})
test('B108 readBudget fails closed on corrupt state with the default configuration', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeFileSync(budgetUsagePath({ home: dir, config, env: {} }), '{bad')
  assert.throws(() => readBudget({ home: dir, config, env: {}, now: NOW }), (e) => e.code === CODES.STATE_CORRUPT)
})
test('B109 checkBudget skips the gate when budgetEnabled is false', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir, budgetEnabled: false })
  const r = checkBudget({ home: dir, config, env: {}, now: NOW })
  assert.equal(r.skipped, true)
  assert.equal(r.usedTokens, 0)
  assert.equal(r.date, '2026-11-24')
})
test('B110 checkBudget passes when usage is below the limit', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: { date: '2026-11-24', usedTokens: 999 } })
  const r = checkBudget({ home: dir, config, env: {}, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.remaining, 1)
  assert.equal(r.limit, 1000)
})
test('B111 checkBudget throws BUDGET_EXCEEDED at the limit', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: { date: '2026-11-24', usedTokens: 1000 } })
  assert.throws(
    () => checkBudget({ home: dir, config, env: {}, now: NOW }),
    (e) => e instanceof MarvisError && e.code === CODES.BUDGET_EXCEEDED && /1000\/1000/.test(e.detail),
  )
})
test('B112 checkBudget honours budgetFailClosed=false opt-in', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir, budgetFailClosed: false })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: { date: '2026-11-24', usedTokens: 1000 } })
  const r = checkBudget({ home: dir, config, env: {}, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.over, true)
  assert.equal(r.remaining, 0)
})
test('B113 checkBudget includes the resolved state path', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  const r = checkBudget({ home: dir, config, env: {}, now: NOW })
  assert.equal(r.path.replace(/\\/g, '/'), join(dir, 'usage.json').replace(/\\/g, '/'))
})
test('B114 readBudget defaults to now when no timestamp is supplied', () => {
  const dir = tmpDir()
  const r = readBudget({ home: dir, config: budgetConfig({ stateDir: dir }), env: {} })
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/)
})
test('B115 readBudget degrades to zero usage on corrupt state when budgetFailClosed is false', () => {
  const dir = tmpDir()
  const config = { ...budgetConfig({ stateDir: dir }), budgetFailClosed: false }
  writeFileSync(budgetUsagePath({ home: dir, config, env: {} }), '{bad')
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 0)
})
test('B116 readBudget fails closed on a non-object budget field', () => {
  // A file that parses but has the wrong shape must not read as "nothing spent today": that is a
  // silent budget reset, which is the one thing the fail-closed rule exists to prevent.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: 'oops' })
  assert.throws(
    () => readBudget({ home: dir, config, env: {}, now: NOW }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
})

test('B116b a wrong-shaped budget degrades to zero only when budgetFailClosed is false', () => {
  const dir = tmpDir()
  const config = { ...budgetConfig({ stateDir: dir }), budgetFailClosed: false }
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: 'oops' })
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 0)
})

test('B116c a budget with a non-numeric usedTokens fails closed instead of reading as zero', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), {
    budget: { date: '2026-01-01', usedTokens: 'lots' },
  })
  assert.throws(
    () => readBudget({ home: dir, config, env: {}, now: NOW }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
})

test('B116d a null budget field is corrupt, not an empty day', () => {
  // null is a present field. Reading it as zero would un-spend the day, which is exactly the
  // fail-open B116 was written to stop; a missing field stays tolerated, a null one does not.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: null })
  assert.throws(
    () => readBudget({ home: dir, config, env: {}, now: NOW }),
    (err) => err.code === "MARVIS_STATE_CORRUPT",
  )
  const relaxed = { ...config, budgetFailClosed: false }
  assert.equal(readBudget({ home: dir, config: relaxed, env: {}, now: NOW }).usedTokens, 0)
})

test('B117 the budget gate fails closed on a malformed budget field', async () => {
  // checkBudgetFile is what src/adapter.ts and src/cloud-adapter.ts call before every turn.
  // ensureUsageState() used to replace a non-record budget with the empty one, so the gate saw
  // "nothing spent today" and let the request through. The file on disk is the evidence; judge
  // it before normalising it away.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  const file = budgetUsagePath({ home: dir, config, env: {} })
  writeState(file, { budget: "oops" })
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === "MARVIS_STATE_CORRUPT",
  )
})

test('B117b the gate degrades to zero only when budgetFailClosed is false', async () => {
  const dir = tmpDir()
  const config = { ...budgetConfig({ stateDir: dir }), budgetFailClosed: false }
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: "oops" })
  const res = await checkBudgetFile({ home: dir, config, env: {} })
  assert.equal(res.ok, true)
  assert.equal(res.used, 0)
})

test('B117c the gate rejects a null budget and a non-numeric usedTokens', async () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  const file = budgetUsagePath({ home: dir, config, env: {} })
  writeState(file, { budget: null })
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === "MARVIS_STATE_CORRUPT",
  )
  writeState(file, { budget: { date: todayKey(Date.now()), usedTokens: "lots" } })
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === "MARVIS_STATE_CORRUPT",
  )
})

test('B117d the gate still honours a well-formed budget from a previous day', async () => {
  // The rule must not turn a new day into a failure: a different date legitimately means 0 spent.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), {
    budget: { date: "2000-01-01", usedTokens: 999999 },
  })
  const res = await checkBudgetFile({ home: dir, config, env: {} })
  assert.equal(res.used, 0)
  assert.equal(res.ok, true)
})

test('B117e the gate rejects an array where the budget object belongs', async () => {
  // An array is an object, so the first version of `budgetShapeError` said the field was fine:
  // the gate opened on `used: 0` while `readBudget` threw on the same bytes. One file, one
  // question, two answers -- and the answer that decided whether a request may run was the
  // wrong one.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: [] })
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT' && /budget is not an object/.test(String(err.detail ?? '')),
  )
})

test('B118 a broken day table stops the gate instead of being read as no spending', async () => {
  // A reversal, and the reason is a demonstrated hole rather than a preference. While the gate
  // tolerated a broken `days`, it answered "0 spent" -- and `recordTurnUsage` threw on the same
  // file for the same reason, so `budget.usedTokens` never advanced. Every turn reported
  // `used: 0` and the daily cap was silently unenforced. The 400 real tokens below are exactly
  // the case that must not be answered with "fine".
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), {
    days: ['not', 'a', 'table'],
    budget: { date: todayKey(Date.now()), usedTokens: 400 },
  })
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT' && /days is not an object/.test(String(err.detail ?? '')),
  )
})

test('B118b a JSON array at the root of usage.json stops the gate', async () => {
  // The file-boundary half of the same rule. `readState` used to accept any non-null object root,
  // so `[]` reached the gate as "no budget, nothing spent" -- and the next accounting write put a
  // fresh state object over it. The gate must refuse the file before it guesses at its contents.
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  const file = budgetUsagePath({ home: dir, config, env: {} })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '[]')
  await assert.rejects(
    () => checkBudgetFile({ home: dir, config, env: {} }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  assert.equal(readFileSync(file, 'utf8'), '[]', 'the damaged file is left exactly as it was')
})
// ---- end of generated suite ----
