/**
 * P3 usage/daily tests (U01–U07, PLAN §4.2).
 *
 * The fixture is the *real* `token.usage_logs` payload captured on 2026-11-23
 * (`scripts/fixtures/usage-logs.json`): 20 string-typed items spread over 6 dates, with a
 * hole between 2026-10-31 and 2026-11-22. Tests intentionally keep the sparse shape —
 * a tidy synthetic week would hide the "missing days" behaviour the summary must survive.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  checkBudget,
  dayKey,
  normalizeUsageLogs,
  readUsage,
  recordTurnUsage,
  summarizeUsage,
  usagePath,
} from '../.v2-test/targets/usage.js'
import { writeDailySnapshot } from '../.v2-test/targets/daily.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES } from '../.v2-test/targets/errors.js'

const FIXTURE = JSON.parse(readFileSync(new URL('../scripts/fixtures/usage-logs.json', import.meta.url), 'utf8'))
const NOW = Date.parse('2026-11-23T04:00:00.000Z')

function tmpDir(prefix = 'marvis-usage-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('U01 normalizeUsageLogs keeps string totals and sums input+output', () => {
  const normalized = normalizeUsageLogs(FIXTURE, { now: NOW })
  assert.equal(Object.keys(normalized.days).length, 6)
  const day = normalized.days['2026-11-23']
  assert.equal(day.input, 4706920)
  assert.equal(day.output, 8671)
  assert.equal(day.cached, 0)
  assert.equal(day.total, 4706920 + 8671)
  assert.equal(day.source, 'usage_logs')
  assert.equal(day.byAgentTag.main, 4674133)
})

test('U02 summarizeUsage windows a sparse calendar (2 of 7 days present)', () => {
  const state = { days: normalizeUsageLogs(FIXTURE, { now: NOW }).days }
  const summary = summarizeUsage(state, { days: 7, now: NOW })
  assert.deepEqual(summary.days.map((row) => row.date), ['2026-11-23', '2026-11-22'])
  assert.equal(summary.window.start, '2026-11-17')
  assert.equal(summary.last7, 4715591 + 89616)
  assert.equal(summary.today, 4715591)
  assert.equal(summary.observedDays, 2)
  assert.equal(summary.source, 'usage_logs')
})

test('U03 summarizeUsage merges byAgentTag across the window', () => {
  const state = { days: normalizeUsageLogs(FIXTURE, { now: NOW }).days }
  const summary = summarizeUsage(state, { days: 7, now: NOW })
  assert.equal(summary.byAgentTag.main, 4674133 + 81124)
  assert.equal(summary.byAgentTag.kb, 20435 + 690)
  assert.equal(summary.byAgentTag.auto_discovery, 21023 + 7802)
})

test('U04 recordTurnUsage counts input + cacheRead + output into today and budget', async () => {
  const dir = tmpDir()
  const config = normalizeConfig({ budgetDailyTokens: 1000, stateDir: dir })
  const file = usagePath({ home: dir, config })
  const result = await recordTurnUsage({
    file,
    tokens: { inputTokens: 10, cacheReadTokens: 5, outputTokens: 3 },
    accountId: 'acc_test',
    now: NOW,
  })
  // v1.17: the gate charges fresh input + output only; the ledger still counts cache.
  assert.equal(result.cost, 13)
  assert.equal(result.total, 18)
  const state = readUsage({ home: dir, config })
  assert.equal(state.budget.date, dayKey(NOW))
  assert.equal(state.budget.usedTokens, 13)
  assert.equal(state.budget.rule, 'input+output')
  assert.equal(state.days[dayKey(NOW)].total, 18)
  assert.equal(state.days[dayKey(NOW)].input, 10)
  assert.equal(state.days[dayKey(NOW)].cached, 5)
})

test('U05 estimatedDaysLeft is null with fewer than 2 observed days', () => {
  const days = normalizeUsageLogs(FIXTURE, { now: NOW }).days
  const sparse = summarizeUsage(
    { days: { '2026-11-23': days['2026-11-23'] }, lastWallet: { avail: 700, total: 1000, used: 300 } },
    { days: 7, now: NOW },
  )
  assert.equal(sparse.estimatedDaysLeft, null)
  assert.equal(sparse.remainingPct, 70)

  const enough = summarizeUsage(
    { days, lastWallet: { avail: 700, total: 1000, used: 300 } },
    { days: 7, now: NOW },
  )
  // avg = (4715591 + 89616) / 7 = 686458.14..., avail 700 → 0.00 days left (rounded).
  assert.equal(enough.estimatedDaysLeft, Math.round((700 / ((4715591 + 89616) / 7)) * 100) / 100)
})

test('U06 daily snapshot is idempotent (second call created:false, mtime unchanged)', async () => {
  const home = tmpDir('marvis-daily-')
  const config = normalizeConfig({})
  const payload = {
    date: '2026-11-23',
    account: { id: 'acc_a1' },
    wallet: { avail: 1, total: 2, used: 1, frozen: 0 },
    usage: { today: 7, last7: 70, byAgentTag: { main: 70 }, source: 'usage_logs' },
    limiter: { cooldownUntil: 0, consecutiveRateLimits: 0 },
  }
  const first = await writeDailySnapshot({ home, config, ...payload, now: NOW })
  assert.equal(first.created, true)
  assert.equal(first.payload.checkin.supported, false)
  assert.equal(first.payload.checkin.evidence, 'docs/CHECKIN-REALITY.md')
  const before = statSync(first.path).mtimeMs
  const second = await writeDailySnapshot({ home, config, ...payload, now: NOW })
  assert.equal(second.created, false)
  assert.equal(statSync(second.path).mtimeMs, before)
})

test('U07 budget is fail-closed by default and only warns when opened', () => {
  const config = normalizeConfig({ budgetDailyTokens: 100 })
  const usedUp = { budget: { date: dayKey(NOW), usedTokens: 100 } }
  assert.throws(
    () => checkBudget({ state: usedUp, config, now: NOW }),
    (error) => error.code === CODES.BUDGET_EXCEEDED,
  )
  const open = normalizeConfig({ budgetDailyTokens: 100, budgetFailClosed: false })
  const warned = checkBudget({ state: usedUp, config: open, now: NOW })
  assert.equal(warned.ok, true)
  assert.equal(warned.over, true)
  const disabled = checkBudget({ state: usedUp, config: normalizeConfig({ budgetEnabled: false }), now: NOW })
  assert.equal(disabled.skipped, true)
})

test('U28 recordTurnUsage attributes the turn to provider/model in byAgentTag', async () => {
  // Measured defect this pins: `byAgentTag` was populated ONLY by mergeUsageLogs, which reads the
  // LOCAL gateway's `token.usage_logs`. On a cloud-only machine that gateway does not exist, so
  // every day entry carried `byAgentTag: {}` forever — verified against the real ledger on this
  // machine: 15 recorded days, 15 of them empty. The field the CLI prints and the daily snapshot
  // stores could never attribute anything. `attribution` gives it a real source.
  const dir = tmpDir()
  const config = normalizeConfig({ stateDir: dir })
  const file = usagePath({ home: dir, config })

  await recordTurnUsage({
    file,
    tokens: { inputTokens: 100, outputTokens: 50 },
    attribution: 'marvis-cloud/main-auto',
    now: NOW,
  })
  await recordTurnUsage({
    file,
    tokens: { inputTokens: 10, outputTokens: 5 },
    attribution: 'marvis-cloud/hy3',
    now: NOW,
  })
  const state = readUsage({ home: dir, config })
  const day = state.days[dayKey(NOW)]
  assert.equal(day.byAgentTag['marvis-cloud/main-auto'], 150)
  assert.equal(day.byAgentTag['marvis-cloud/hy3'], 15)
  // Totals are unaffected: attribution is a label, not a second counter.
  assert.equal(day.total, 165)
})

test('U29 a turn with no attribution leaves byAgentTag alone rather than inventing a label', async () => {
  const dir = tmpDir()
  const config = normalizeConfig({ stateDir: dir })
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { inputTokens: 7, outputTokens: 3 }, now: NOW })
  const state = readUsage({ home: dir, config })
  assert.deepEqual(state.days[dayKey(NOW)].byAgentTag, {})
  assert.equal(state.days[dayKey(NOW)].total, 10)
})
