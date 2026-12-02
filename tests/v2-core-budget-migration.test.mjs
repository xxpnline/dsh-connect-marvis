/**
 * v1.17.0 — the budget counter changed rule from `input + cached + output` to
 * `input + output`. These tests pin the migration itself: an old counter must be rebuilt
 * exactly from the day entry (not estimated), a same-rule counter must be left alone, and a
 * day boundary must reset. They also pin the two numbers never drifting back together.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  BUDGET_BASIS,
  BUDGET_RULE,
  checkBudget,
  checkBudgetFile,
  dayKey,
  migrateBudget,
  readUsage,
  recordTurnUsage,
  usagePath,
  writeUsageFile,
} from '../.v2-test/targets/usage.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-budget-mig-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-30T09:00:00.000Z')
const TODAY = dayKey(NOW)
const YESTERDAY = '2026-11-29'

function configFor(dir, overrides = {}) {
  return normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...overrides })
}

test('BM01 the rule constant names the arithmetic it stands for', () => {
  assert.equal(BUDGET_RULE, 'input+output')
})

test('BM02 a counter already written under this rule is returned untouched', () => {
  const state = {
    // v1.24.29: the counter also records which calendar its date is on; without that stamp
    // it is a pre-v1.24.29 counter and the migration rewrites it once (see BM02b).
    budget: { date: TODAY, usedTokens: 42, rule: BUDGET_RULE, basis: BUDGET_BASIS },
    days: { [TODAY]: { input: 40, output: 2, cached: 900, total: 942 } },
  }
  const out = migrateBudget(state, NOW)
  assert.equal(out.usedTokens, 42)
  assert.equal(out.rule, BUDGET_RULE)
  assert.equal(out.changed, false, 'nothing to rewrite means nothing to write')
})

test('BM03 an unmarked counter is rebuilt from input + output, not from cached', () => {
  const state = {
    budget: { date: TODAY, usedTokens: 20026156 },
    days: { [TODAY]: { input: 346819, output: 339689, cached: 19339648, total: 20026156 } },
  }
  const out = migrateBudget(state, NOW)
  assert.equal(out.usedTokens, 686508, 'the real ledger this repo hit on 2026-11-30')
  assert.equal(out.changed, true)
  assert.equal(out.rule, BUDGET_RULE)
})

test('BM04 a counter from another day starts at zero and takes today\'s entry', () => {
  const state = {
    budget: { date: YESTERDAY, usedTokens: 999 },
    days: {
      [YESTERDAY]: { input: 900, output: 99, cached: 5000, total: 5999 },
      [TODAY]: { input: 7, output: 3, cached: 100, total: 110 },
    },
  }
  const out = migrateBudget(state, NOW)
  assert.equal(out.date, TODAY)
  assert.equal(out.usedTokens, 10)
  assert.equal(out.changed, true)
})

test('BM05 a same-day counter with no day entry keeps its number instead of forgetting it', () => {
  // Legacy files can carry a counter without the per-day row. Zeroing it would hand back
  // budget the user already spent, so the stored number survives and the rule is stamped.
  const state = { budget: { date: TODAY, usedTokens: 50 } }
  const out = migrateBudget(state, NOW)
  assert.equal(out.usedTokens, 50)
  assert.equal(out.changed, true, 'the missing rule still has to be written')
})

test('BM06 junk in the state file degrades to a zero counter rather than throwing', () => {
  for (const junk of [null, undefined, 0, 'x', [], { budget: 'bad' }, { days: 'nope' }]) {
    const out = migrateBudget(junk, NOW)
    assert.equal(out.usedTokens, 0)
    assert.equal(out.rule, BUDGET_RULE)
  }
})

test('BM07 recordTurnUsage charges input + output and records the cache separately', async () => {
  const dir = tmpDir()
  const config = configFor(dir)
  const file = usagePath({ home: dir, config })
  const r = await recordTurnUsage({
    file,
    tokens: { inputTokens: 10, cacheReadTokens: 5, outputTokens: 3 },
    now: NOW,
  })
  assert.equal(r.cost, 13, 'the gate charged 10 + 3')
  assert.equal(r.total, 18, 'the ledger still counted the 5 cached tokens')
  const state = readUsage({ home: dir, config })
  assert.equal(state.budget.usedTokens, 13)
  assert.equal(state.budget.rule, BUDGET_RULE)
  assert.equal(state.days[TODAY].total, 18)
  assert.equal(state.days[TODAY].cached, 5)
})

test('BM08 a second turn adds to the charged counter, not to the cache-inclusive one', async () => {
  const dir = tmpDir()
  const config = configFor(dir)
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { input: 10, cacheRead: 1000, output: 2 }, now: NOW })
  await recordTurnUsage({ file, tokens: { input: 5, cacheRead: 2000, output: 1 }, now: NOW })
  const state = readUsage({ home: dir, config })
  assert.equal(state.budget.usedTokens, 18, '10 + 2 + 5 + 1')
  assert.equal(state.days[TODAY].total, 3018, 'the ledger kept every token')
})

test('BM09 an old-rule file is migrated by the gate itself and persisted', async () => {
  const dir = tmpDir()
  try {
    const config = configFor(dir, { budgetDailyTokens: 2000 })
    const file = usagePath({ home: dir, config })
    const today = TODAY
    // A counter written before v1.17: no rule marker, the cache-inclusive total.
    const legacy = {
      version: 1,
      updatedAt: new Date(NOW).toISOString(),
      days: { [today]: { input: 600, output: 400, cached: 9000, total: 10000, byAgentTag: {}, byModel: {}, cost: 0 } },
      lastWallet: null,
      walletBaseline: null,
      budget: { date: today, usedTokens: 10000 },
    }
    writeUsageFile({ home: dir, config, state: legacy })

    // Under the old rule 10000 > 2000 refuses; after migration it is 1000 of 2000.
    const out = await checkBudgetFile({ home: dir, config, now: NOW })
    assert.equal(out.used, 1000, 'rebuilt from input + output')
    assert.equal(out.remaining, 1000)

    const after = readUsage({ home: dir, config })
    assert.equal(after.budget.usedTokens, 1000, 'the gate wrote the migration back')
    assert.equal(after.budget.rule, BUDGET_RULE)
    assert.equal(after.days[today].total, 10000, 'the ledger was not rewritten')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('BM10 the migrated counter keeps a long conversation inside its cap', async () => {
  const dir = tmpDir()
  try {
    const config = configFor(dir, { budgetDailyTokens: 1000 })
    const file = usagePath({ home: dir, config })
    // 15 turns of 40 fresh input + 20 output, each with 500 cached: 600 charged, 8100 ledger.
    for (let i = 0; i < 15; i += 1) {
      await recordTurnUsage({ file, tokens: { input: 40, cacheRead: 500, output: 20 }, now: NOW })
    }
    const state = readUsage({ home: dir, config })
    assert.equal(state.budget.usedTokens, 900)
    assert.equal(state.days[TODAY].total, 8400)
    const verdict = checkBudget({ state, config, now: NOW })
    assert.equal(verdict.ok, true, 'the cache alone would have blown a 1000 cap five times over')
    assert.equal(verdict.used, 900)
    assert.equal(verdict.remaining, 100)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('BM11 budgetView-style readers see the same charged number the gate used', async () => {
  const dir = tmpDir()
  try {
    const config = configFor(dir)
    const file = usagePath({ home: dir, config })
    await recordTurnUsage({ file, tokens: { input: 100, cacheRead: 5000, output: 50 }, now: NOW })
    const { readBudget } = await import('../.v2-test/targets/budget.js')
    const view = readBudget({ home: dir, config, env: {}, now: NOW })
    assert.equal(view.usedTokens, 150)
    assert.equal(view.rule, BUDGET_RULE)
    assert.equal(view.inputTokens, 100)
    assert.equal(view.outputTokens, 50)
    assert.equal(view.cachedTokens, 5000)
    assert.equal(view.ledgerTokens, 5150)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('BM12 budgetView reports the migrated counter, not the raw pre-v1.17 field', async () => {
  // The console reads this projection. Before the fix it echoed `state.budget.usedTokens`
  // verbatim, so right after upgrading the panel showed 10000 while the gate had already let
  // the turn through against 1000 — two numbers for one fact.
  const { budgetView } = await import('../.v2-test/targets/web-routes-views.js')
  const legacy = {
    budget: { date: TODAY, usedTokens: 10000 },
    days: { [TODAY]: { input: 600, output: 400, cached: 9000, total: 10000 } },
  }
  const view = budgetView(legacy, { budgetEnabled: true, budgetDailyTokens: 60000000 }, NOW)
  assert.equal(view.usedTokens, 1000, 'the same rebuild the gate uses')
  assert.equal(view.ledgerTokens, 10000)
  assert.equal(view.inputTokens, 600)
  assert.equal(view.outputTokens, 400)
  assert.equal(view.cachedTokens, 9000)
  assert.equal(view.remainingTokens, 59999000)
  assert.equal(view.over, false)
})

test('BM13 the default cap is off: the pool credits are the ceiling', () => {
  // v1.18: a fixed token number either stops the user before the pool is empty or lets them
  // overshoot it. Zero says "let the accounts decide", which is the only number that matches
  // six wallets with independent balances.
  const config = normalizeConfig({})
  assert.equal(config.budgetDailyTokens, 0)
  assert.equal(checkBudget({ state: { budget: { date: TODAY, usedTokens: 900000000 } }, config, now: NOW }).unlimited, true)
})
