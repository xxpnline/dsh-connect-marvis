/**
 * v2 core deep-dive regression suite. Every test drives the real ported module through
 * `../.v2-test/targets/<module>.js` and asserts concrete values, shapes and error codes.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { checkBudget, readBudget, todayKey, usagePath as budgetUsagePath } from '../.v2-test/targets/budget.js'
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
test('B106 readBudget clamps the limit to at least one', () => {
  const dir = tmpDir()
  const r = readBudget({ home: dir, config: { ...budgetConfig({ stateDir: dir }), budgetDailyTokens: 0 }, env: {}, now: NOW })
  assert.equal(r.limit, 1)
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
test('B116 readBudget ignores a non-object budget field', () => {
  const dir = tmpDir()
  const config = budgetConfig({ stateDir: dir })
  writeState(budgetUsagePath({ home: dir, config, env: {} }), { budget: 'oops' })
  assert.equal(readBudget({ home: dir, config, env: {}, now: NOW }).usedTokens, 0)
})

// ---- end of generated suite ----
