/**
 * v1.18.0 — the local daily cap stopped being a number. Zero now means "no local ceiling":
 * the accounts' own credits decide when a turn is refused. These tests pin that reading on
 * every layer that used to turn 0 into 1 — the config clamp, the gate, the reader, the HTTP
 * projection and the diagnostics line — because a single survivor would quietly brick the
 * first request of a fresh install.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BUDGET_BASIS, checkBudget, dayKey } from '../.v2-test/targets/usage.js'
import { readBudget } from '../.v2-test/targets/budget.js'
import { Config, normalizeConfig } from '../.v2-test/targets/config.js'
import { budgetView } from '../.v2-test/targets/web-routes-views.js'

const NOW = Date.parse('2026-11-30T09:00:00.000Z')
const TODAY = dayKey(NOW)

function tmpDir(prefix = 'marvis-unlimited-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('U201 the default configuration sets no local ceiling', () => {
  const config = normalizeConfig({})
  assert.equal(config.budgetDailyTokens, 0)
  assert.equal(config.budgetEnabled, true, 'the counter still runs; only the refusal is gone')
})

test('U202 zero survives normalisation and stays the documented floor', () => {
  assert.equal(normalizeConfig({ budgetDailyTokens: 0 }).budgetDailyTokens, 0)
  assert.equal(normalizeConfig({ budgetDailyTokens: -50 }).budgetDailyTokens, 0)
  assert.equal(normalizeConfig({ budgetDailyTokens: '0' }).budgetDailyTokens, 0)
  assert.equal(normalizeConfig({ budgetDailyTokens: 500 }).budgetDailyTokens, 500)
  assert.equal(normalizeConfig({ budgetDailyTokens: 1e12 }).budgetDailyTokens, 100000000)
})

test('U203 the gate never refuses when the limit is zero, however much was spent', () => {
  const state = { budget: { date: TODAY, usedTokens: 999999999 } }
  const r = checkBudget({ state, config: normalizeConfig({ budgetDailyTokens: 0 }), now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.unlimited, true)
  assert.equal(r.skipped, true)
  assert.equal(r.limit, 0)
  assert.equal(r.remaining, 0)
  assert.equal(r.used, 999999999, 'the counter is still reported, it just does not gate')
})

test('U204 a positive limit still refuses, so the switch did not disarm the gate', () => {
  const state = { budget: { date: TODAY, usedTokens: 150 } }
  assert.throws(
    () => checkBudget({ state, config: normalizeConfig({ budgetDailyTokens: 100 }), now: NOW }),
    (err) => err.code === 'MARVIS_BUDGET_EXCEEDED',
  )
  const warned = checkBudget({
    state,
    config: normalizeConfig({ budgetDailyTokens: 100, budgetFailClosed: false }),
    now: NOW,
  })
  assert.equal(warned.over, true)
  assert.equal(warned.unlimited, undefined)
})

test('U205 readBudget reports the zero limit as unlimited instead of "one"', () => {
  const home = tmpDir()
  try {
    const r = readBudget({ home, config: normalizeConfig({ budgetDailyTokens: 0 }), env: {}, now: NOW })
    assert.equal(r.limit, 0)
    assert.equal(r.unlimited, true)
    assert.equal(r.remaining, 0)
    assert.equal(r.usedTokens, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('U206 the HTTP projection carries unlimited and keeps the ledger visible', () => {
  const state = {
    budget: { date: TODAY, usedTokens: 12345678, rule: 'input+output', basis: BUDGET_BASIS },
    days: { [TODAY]: { input: 5000, output: 4000, cached: 12300000, total: 12309000 } },
  }
  const view = budgetView(state, normalizeConfig({ budgetDailyTokens: 0 }), NOW)
  assert.equal(view.unlimited, true)
  assert.equal(view.dailyTokens, 0)
  assert.equal(view.usedTokens, 12345678)
  assert.equal(view.remainingTokens, 0)
  assert.equal(view.over, false, 'unlimited must never look like an exceeded budget')
  assert.equal(view.cachedTokens, 12300000)
})

const { buildChecks } = await import('../.v2-test/targets/web-routes-console.js')

function report() {
  return {
    gateway: { host: '127.0.0.1', port: 10123, reachable: true, agentReady: true, authSource: 'file', maskedToken: 'x' },
    version: '0.0.0',
    stateDir: '',
    models: [],
    limiter: { enabled: true, minIntervalMs: 100, maxConcurrent: 1, account: { consecutiveRateLimits: 0 } },
    budget: { enabled: true, dailyTokens: 0, usedTokens: 0 },
    errors: [],
  }
}

function facts(budget) {
  return {
    now: NOW,
    budget,
    accounts: [],
    snapshots: { file: 'snapshots.json', at: NOW },
    wallet: null,
    modelCount: 1,
    cloud: { accounts: 0, usable: 0, active: null, renewing: 0, stranded: 0, expired: 0, nearestDays: null },
  }
}

test('U207 the diagnostics line says "no local cap" instead of printing zero', () => {
  const checks = buildChecks({ config: { budgetEnabled: true, budgetDailyTokens: 0, cloudOnly: false } }, report(), facts({ limit: 0, usedTokens: 7000000 }))
  const item = checks.find((check) => check.id === 'budget.over')
  assert.equal(item.level, 'ok')
  assert.match(item.detail, /跟随账号积分|credits/)
  assert.doesNotMatch(item.detail, /0\//)
})

test('U208 a real cap still reports the failure line', () => {
  const checks = buildChecks({ config: { budgetEnabled: true, budgetDailyTokens: 100, cloudOnly: false } }, report(), facts({ limit: 100, usedTokens: 150 }))
  const item = checks.find((check) => check.id === 'budget.over')
  assert.equal(item.level, 'fail')
  assert.match(item.detail, /150\/100/)
})

test('U209 the schema documents zero as "no ceiling"', () => {
  // The form metadata is the only place a user learns what 0 means, so it has to say it. Read
  // it off the exported Config rather than restating the sentence in a second place.
  const node = Config.toJSON().dict.budgetDailyTokens
  assert.equal(node.meta.default, 0)
  assert.match(node.meta.description, /0 = no local ceiling/i)
})
