/**
 * v2 core deep-dive regression suite — usage accounting, budget gate, wallet fallback and lock behavior.
 *
 * Every test drives the real ported module through `.v2-test/targets/<module>.js`.
 * The suite is intentionally exhaustive: each branch, boundary, malformed-input and
 * error path gets a named test with concrete assertions derived from the shipped
 * implementation, not from a re-implementation inside the test file.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync, chmodSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CODES, MarvisError, fromGatewayError, codeForStatus, toFailure } from '../.v2-test/targets/errors.js'
import { normalizeConfig, DEFAULTS as CONFIG_DEFAULTS, Config, envDefaults } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const NOW = Date.parse('2026-11-24T04:00:00.000Z')

// ---- shared helper: the first frame of a gateway turn (used by a few error tests) ----
function evt(data) {
  return { type: 'event', event: 'ag_ui_event', data }
}

import {
  USAGE_FILE, STATE_DEFAULTS as USAGE_DEFAULTS, dayKey, emptyUsageState, normalizeUsageLogs,
  usagePath, readUsage, writeUsageFile, recordTurnUsage, checkBudget, checkBudgetFile,
  summarizeUsage, mergeUsageLogs, rememberWallet, fetchUsageLogs,
} from '../.v2-test/targets/usage.js'
import { summarizeWallet, normalizeWallet, assertQuota } from '../.v2-test/targets/wallet.js'
import { writeState, readState, withStateLock } from '../.v2-test/targets/state-store.js'

test("U100 dayKey uses UTC ISO date boundaries", async () => {
assert.equal(dayKey(NOW), '2026-11-24')
  assert.equal(dayKey(0), '1970-01-01')
  assert.equal(dayKey(Date.UTC(2000, 0, 1)), '2000-01-01')
  assert.equal(dayKey(Date.UTC(2024, 1, 29)), '2024-02-29')
})

test("U101 dayKey is independent of local timezone", async () => {
const ts = Date.parse('2026-12-31T23:30:00.000Z')
  assert.equal(dayKey(ts), '2026-12-31')
})

test("U102 USAGE_FILE constant is stable", async () => {
assert.equal(USAGE_FILE, 'usage.json')
})

test("U103 emptyUsageState has the documented shape", async () => {
const s = emptyUsageState()
  assert.equal(s.version, 1)
  assert.equal(s.updatedAt, 0)
  assert.deepEqual(s.days, {})
  assert.equal(s.lastWallet, null)
  assert.equal(s.walletBaseline, null)
  assert.deepEqual(s.budget, { date: '', usedTokens: 0 })
})

test("U104 emptyUsageState returns a fresh object each call", async () => {
const a = emptyUsageState()
  const b = emptyUsageState()
  a.days.x = 1
  assert.deepEqual(b.days, {})
})

test("U105 usagePath uses config.stateDir verbatim", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  assert.equal(usagePath({ home: dir, config }).replace(/\\/g, '/'), join(dir, 'usage.json').replace(/\\/g, '/'))
})

test("U106 usagePath ignores home when config.stateDir is set", async () => {
const dir = tmpDir()
  const config = normalizeConfig({ stateDir: '/explicit/path' })
  assert.equal(usagePath({ home: dir, config }), '/explicit/path/usage.json')
})

test("U107 usagePath falls back to stateDir() using MARVIS_STATE_DIR", async () => {
const dir = tmpDir()
  const env = { MARVIS_STATE_DIR: dir }
  const p = usagePath({ home: tmpDir(), env })
  assert.equal(p.replace(/\\/g, '/'), join(dir, 'usage.json').replace(/\\/g, '/'))
})

test("U108 usagePath falls back to <home>/marvis without env override", async () => {
const home = tmpDir()
  assert.equal(usagePath({ home, env: {} }).replace(/\\/g, '/'), join(home, 'marvis', 'usage.json').replace(/\\/g, '/'))
})

test("U109 readUsage on a missing file returns the empty state", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const state = readUsage({ home: dir, config })
  assert.deepEqual(state.days, {})
  assert.equal(state.budget.usedTokens, 0)
})

test("U110 writeUsageFile then readUsage round-trips", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const state = emptyUsageState()
  state.days['2026-11-24'] = { input: 1, output: 2, cached: 3, total: 6, byAgentTag: { a: 6 }, source: 'local', date: '2026-11-24' }
  writeUsageFile({ home: dir, config, state })
  const back = readUsage({ home: dir, config })
  assert.equal(back.days['2026-11-24'].total, 6)
  assert.equal(back.days['2026-11-24'].byAgentTag.a, 6)
})

test("U111 writeUsageFile refuses a day table it would have to replace", async () => {
  // This test used to assert that `days: 'not-an-object'` came back as `{}` -- that the writer
  // repaired the file. Writing is the moment the loss becomes permanent: the old table is gone
  // and nothing says it ever existed. Refusing is the only behaviour that keeps the bytes.
  const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  assert.throws(
    () => writeUsageFile({ home: dir, config, state: { days: 'not-an-object', budget: 42, lastWallet: 0 } }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  assert.equal(existsSync(usagePath({ home: dir, config })), false, 'a refused write writes nothing')
})

test("U111b writeUsageFile still fills in what is missing and keeps a numeric zero", async () => {
  const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  writeUsageFile({ home: dir, config, state: { lastWallet: 0 } })
  const state = readUsage({ home: dir, config })
  assert.deepEqual(state.days, {})
  assert.deepEqual(state.budget, { date: '', usedTokens: 0 })
  assert.equal(state.lastWallet, 0, 'a numeric zero survives ensureUsageState because ?? only rejects null/undefined')
})

test("U112 readUsage throws STATE_CORRUPT on invalid JSON", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeFileSync(file, '{not json')
  assert.throws(() => readUsage({ home: dir, config }), (err) => err instanceof MarvisError && err.code === CODES.STATE_CORRUPT)
})

test("U113 normalizeUsageLogs accepts a bare array", async () => {
const n = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 10, output_tokens: 2 }], { now: NOW })
  assert.equal(n.days['2026-11-24'].input, 10)
  assert.equal(n.days['2026-11-24'].output, 2)
})

test("U114 normalizeUsageLogs accepts items/logs/list/days/data wrappers", async () => {
for (const key of ['items', 'logs', 'list', 'days', 'data']) {
    const n = normalizeUsageLogs({ [key]: [{ log_date: '2026-11-24', input_tokens: 5 }] }, { now: NOW })
    assert.equal(n.days['2026-11-24'].input, 5, key)
  }
})

test("U115 normalizeUsageLogs ignores unknown wrappers and invalid roots", async () => {
for (const raw of [null, 42, 'x', {}, { unknown: [{ log_date: '2026-11-24' }] }]) {
    const n = normalizeUsageLogs(raw, { now: NOW })
    assert.deepEqual(n.days, {})
  }
})

test("U116 normalizeUsageLogs skips malformed items", async () => {
const n = normalizeUsageLogs([
    null, 42, 'x', [],
    { input_tokens: 5 },
    { log_date: 'bad', input_tokens: 5 },
    // A full ISO timestamp is accepted: normalizeUsageLogs slices its first 10 chars.
    { log_date: '2026-11-24T12:00:00Z', input_tokens: 5 },
    { log_date: '2026-11-24' },
  ], { now: NOW })
  assert.deepEqual(Object.keys(n.days), ['2026-11-24'])
  assert.equal(n.days['2026-11-24'].input, 5, 'the ISO-timestamp row survives; the other malformed rows do not')
  assert.equal(n.days['2026-11-24'].total, 5)
})

test("U117 normalizeUsageLogs sums values across items and tags", async () => {
const n = normalizeUsageLogs([
    { log_date: '2026-11-24', input_tokens: 10, output_tokens: 2, total_tokens: 12, agent_tag: 'main' },
    { log_date: '2026-11-24', input_tokens: 5, output_tokens: 1, agent_tag: 'main' },
    { log_date: '2026-11-24', input_tokens: 3, output_tokens: 1, agent_tag: 'kb' },
  ], { now: NOW })
  const d = n.days['2026-11-24']
  assert.equal(d.input, 18)
  assert.equal(d.output, 4)
  assert.equal(d.total, 12 + 6 + 4)
  assert.equal(d.byAgentTag.main, 18)
  assert.equal(d.byAgentTag.kb, 4)
})

test("U118 normalizeUsageLogs accepts camelCase fields", async () => {
const n = normalizeUsageLogs([{ date: '2026-11-24', inputTokens: 7, outputTokens: 3, cachedTokens: 2, agentTag: 'x' }], { now: NOW })
  const d = n.days['2026-11-24']
  assert.equal(d.input, 7)
  assert.equal(d.output, 3)
  assert.equal(d.cached, 2)
  assert.equal(d.total, 10)
  assert.equal(d.byAgentTag.x, 10)
})

test("U119 normalizeUsageLogs coerces string numbers and ignores NaN", async () => {
const n = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: '12', output_tokens: 'x', cached_tokens: '3.5', total_tokens: 'oops' }], { now: NOW })
  const d = n.days['2026-11-24']
  assert.equal(d.input, 12)
  assert.equal(d.output, 0)
  assert.equal(d.cached, 3.5)
  assert.equal(d.total, 12)
})

test("U120 normalizeUsageLogs uses default tag when missing and sets updatedAt", async () => {
const n = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 1 }], { now: NOW })
  assert.equal(n.days['2026-11-24'].byAgentTag.default, 1)
  assert.equal(n.updatedAt, new Date(NOW).toISOString())
  assert.equal(n.version, 1)
})

test("U121 recordTurnUsage charges fresh input only, and still tallies the cache", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const r = await recordTurnUsage({ file: usagePath({ home: dir, config }), tokens: { inputTokens: 10, cacheReadTokens: 5, outputTokens: 3 }, now: NOW })
  assert.equal(r.cost, 13)
  assert.equal(r.total, 18)
  assert.equal(r.input, 10)
  assert.equal(r.cached, 5)
  assert.equal(r.output, 3)
  assert.equal(r.date, '2026-11-24')
})

test("U122 recordTurnUsage accumulates across turns under the same lock", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { input: 10, output: 2 }, now: NOW })
  await recordTurnUsage({ file, tokens: { input: 5, cacheRead: 3, output: 1 }, now: NOW })
  const state = readUsage({ home: dir, config })
  const day = state.days['2026-11-24']
  assert.equal(day.input, 15)
  assert.equal(day.output, 3)
  assert.equal(day.cached, 3)
  assert.equal(day.total, 21)
  // v1.17: 15 + 3 charged, the 3 cached tokens are recorded but not billed.
  assert.equal(state.budget.usedTokens, 18)
})

test("U123 recordTurnUsage resets budget when the date changes", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { input: 100 }, now: NOW })
  await recordTurnUsage({ file, tokens: { input: 7 }, now: NOW + 86400000 })
  const state = readUsage({ home: dir, config })
  assert.equal(state.budget.date, '2026-11-25')
  assert.equal(state.budget.usedTokens, 7)
  assert.equal(state.days['2026-11-24'].total, 100)
  assert.equal(state.days['2026-11-25'].total, 7)
})

test("U124 recordTurnUsage stores accountId on the day entry", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { input: 1 }, accountId: 'acc_a', now: NOW })
  assert.equal(readUsage({ home: dir, config }).days['2026-11-24'].accountId, 'acc_a')
})

test("U125 recordTurnUsage tolerates corrupt state and rebuilds it", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeFileSync(file, '{bad')
  await assert.rejects(() => recordTurnUsage({ file, tokens: { input: 1 }, now: NOW }), (err) => err.code === CODES.STATE_CORRUPT)
})

test("U126 recordTurnUsage refuses a state whose day table it cannot read", async () => {
  // Formerly "handles malformed-but-valid JSON state": it recorded the turn into `days: 'bad'`,
  // and the write replaced the whole table. That is the erasure itself, certified as handling.
  const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeState(file, { days: 'bad', budget: null })
  await assert.rejects(
    () => recordTurnUsage({ file, tokens: { input: 4 }, now: NOW }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  assert.deepEqual(readState(file), { days: 'bad', budget: null }, 'the damaged state is left exactly as it was')
})

test("U127 recordTurnUsage updates updatedAt from the injected clock", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  await recordTurnUsage({ file, tokens: { input: 1 }, now: NOW })
  assert.equal(readUsage({ home: dir, config }).updatedAt, new Date(NOW).toISOString())
})

test("U128 recordTurnUsage with empty tokens records a zero-cost turn", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  const r = await recordTurnUsage({ file, now: NOW })
  assert.equal(r.cost, 0)
  assert.equal(readUsage({ home: dir, config }).days['2026-11-24'].total, 0)
})

test("U129 checkBudget skips entirely when budgetEnabled is false", async () => {
const r = checkBudget({ state: { budget: { date: '2026-11-24', usedTokens: 9999 } }, config: { budgetEnabled: false, budgetDailyTokens: 100 }, now: NOW })
  assert.deepEqual(r, { ok: true, skipped: true, used: 0, limit: 100, remaining: 100 })
})

test("U130 checkBudget returns remaining tokens with a valid budget", async () => {
const r = checkBudget({ state: { budget: { date: '2026-11-24', usedTokens: 30 } }, config: { budgetDailyTokens: 100 }, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.used, 30)
  assert.equal(r.limit, 100)
  assert.equal(r.remaining, 70)
  assert.equal(r.date, '2026-11-24')
})

test("U131 checkBudget ignores a stale-date budget", async () => {
const r = checkBudget({ state: { budget: { date: '2026-11-23', usedTokens: 90 } }, config: { budgetDailyTokens: 100 }, now: NOW })
  assert.equal(r.used, 0)
  assert.equal(r.remaining, 100)
})

test("U132 checkBudget clamps remaining to zero when over budget", async () => {
const r = checkBudget({ state: { budget: { date: '2026-11-24', usedTokens: 150 } }, config: { budgetDailyTokens: 100, budgetFailClosed: false }, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.over, true)
  assert.equal(r.remaining, 0)
})

test("U133 checkBudget throws BUDGET_EXCEEDED when fail-closed", async () => {
assert.throws(() => checkBudget({ state: { budget: { date: '2026-11-24', usedTokens: 100 } }, config: { budgetDailyTokens: 100 }, now: NOW }), (err) => err instanceof MarvisError && err.code === CODES.BUDGET_EXCEEDED)
})

test("U134 checkBudget treats a missing limit as zero, which now means no local cap", async () => {
  // v1.18: a limit of 0 stopped being "zero tokens allowed" and became "no local ceiling":
  // the accounts' credits are what stops a turn. The old assertion here pinned the opposite
  // reading, and it would have refused the very first request on a fresh install.
  const r = checkBudget({ state: { budget: { date: '2026-11-24', usedTokens: 900 } }, config: {}, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.unlimited, true)
  assert.equal(r.remaining, 0)
  assert.equal(checkBudget({ state: {}, config: { budgetDailyTokens: 0 }, now: NOW }).unlimited, true)
})

test("U135 checkBudget fails closed on a malformed budget field", async () => {
  // A malformed budget must not read as "nothing spent": that is a silent budget reset, and this
  // is the function the adapter calls before every turn. The old body of this test asserted
  // used === 0, which made the fail-open look verified.
  assert.throws(
    () => checkBudget({ state: { budget: 'bad' }, config: { budgetDailyTokens: 10 }, now: NOW }),
    (err) => err.code === CODES.STATE_CORRUPT,
  )
  const relaxed = checkBudget({
    state: { budget: 'bad' },
    config: { budgetDailyTokens: 10, budgetFailClosed: false },
    now: NOW,
  })
  assert.equal(relaxed.used, 0)
  assert.equal(relaxed.remaining, 10)
})

test("U136 checkBudgetFile reads the shared state file under the lock", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeState(file, { budget: { date: '2026-11-24', usedTokens: 50 } })
  const r = await checkBudgetFile({ home: dir, config, now: NOW })
  assert.equal(r.used, 50)
  assert.equal(r.remaining, 950)
})

test("U137 checkBudgetFile propagates STATE_CORRUPT", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  writeFileSync(usagePath({ home: dir, config }), '{bad')
  await assert.rejects(() => checkBudgetFile({ home: dir, config, now: NOW }), (err) => err.code === CODES.STATE_CORRUPT)
})

test("U138 checkBudgetFile respects budgetEnabled=false", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, budgetEnabled: false })
  const r = await checkBudgetFile({ home: dir, config, now: NOW })
  assert.equal(r.skipped, true)
  assert.equal(r.used, 0)
  assert.equal(r.remaining, 1000)
})

test("U139 summarizeUsage marks source=none when no days and no wallet", async () => {
const s = summarizeUsage(emptyUsageState(), { days: 7, now: NOW })
  assert.equal(s.source, 'none')
  assert.deepEqual(s.days, [])
  assert.equal(s.today, null)
  assert.equal(s.last7, 0)
})

test("U140 summarizeUsage derives today from a wallet baseline when no day row exists", async () => {
const state = emptyUsageState()
  state.lastWallet = { avail: 700, total: 1000, used: 300 }
  state.walletBaseline = { date: '2026-11-24', used: 100 }
  const s = summarizeUsage(state, { days: 7, now: NOW })
  assert.equal(s.today, 200)
  assert.equal(s.source, 'wallet_delta')
})

test("U141 summarizeUsage ignores a negative wallet delta", async () => {
const state = emptyUsageState()
  state.lastWallet = { avail: 700, total: 1000, used: 50 }
  state.walletBaseline = { date: '2026-11-24', used: 100 }
  assert.equal(summarizeUsage(state, { now: NOW }).today, null)
})

test("U142 summarizeUsage ignores a wallet baseline from a different day", async () => {
const state = emptyUsageState()
  state.lastWallet = { avail: 700, total: 1000, used: 300 }
  state.walletBaseline = { date: '2026-11-23', used: 100 }
  assert.equal(summarizeUsage(state, { now: NOW }).today, null)
})

test("U143 summarizeUsage prefers stored day rows over the wallet fallback", async () => {
const state = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 5, output_tokens: 2 }], { now: NOW })
  state.lastWallet = { avail: 700, total: 1000, used: 300 }
  state.walletBaseline = { date: '2026-11-24', used: 100 }
  const s = summarizeUsage(state, { now: NOW })
  assert.equal(s.today, 7)
  assert.equal(s.source, 'usage_logs')
})

test("U144 summarizeUsage sorts rows newest-first", async () => {
const state = normalizeUsageLogs([
    { log_date: '2026-11-20', input_tokens: 1 },
    { log_date: '2026-11-24', input_tokens: 2 },
    { log_date: '2026-11-22', input_tokens: 3 },
  ], { now: NOW })
  const s = summarizeUsage(state, { now: NOW })
  assert.deepEqual(s.days.map((d) => d.date), ['2026-11-24', '2026-11-22', '2026-11-20'])
})

test("U145 summarizeUsage excludes rows outside the window", async () => {
const state = normalizeUsageLogs([
    { log_date: '2026-11-01', input_tokens: 1 },
    { log_date: '2026-11-24', input_tokens: 2 },
    { log_date: '2026-11-25', input_tokens: 3 },
  ], { now: NOW })
  const s = summarizeUsage(state, { days: 7, now: NOW })
  assert.deepEqual(s.days.map((d) => d.date), ['2026-11-24'])
})

test("U146 summarizeUsage respects a custom window length", async () => {
const state = normalizeUsageLogs([
    { log_date: '2026-11-23', input_tokens: 1 },
    { log_date: '2026-11-24', input_tokens: 2 },
  ], { now: NOW })
  const s = summarizeUsage(state, { days: 2, now: NOW })
  assert.equal(s.window.days, 2)
  assert.equal(s.window.start, '2026-11-23')
  assert.equal(s.last7, 3)
})

test("U147 summarizeUsage clamps fractional days below one to one", async () => {
const s = summarizeUsage(emptyUsageState(), { days: 0.5, now: NOW })
  assert.equal(s.window.days, 1)
  assert.equal(s.window.start, '2026-11-24')
})

test("U148 summarizeUsage defaults invalid days to 7", async () => {
for (const days of [NaN, 'x', null]) {
    const s = summarizeUsage(emptyUsageState(), { days, now: NOW })
    assert.equal(s.window.days, 7)
  }
})

test("U149 summarizeUsage counts observed days only when total > 0", async () => {
const state = normalizeUsageLogs([
    { log_date: '2026-11-24', input_tokens: 1, output_tokens: 2 },
    { log_date: '2026-11-23', input_tokens: 0, output_tokens: 0 },
  ], { now: NOW })
  const s = summarizeUsage(state, { now: NOW })
  assert.equal(s.observedDays, 1)
})

test("U150 summarizeUsage merges byAgentTag across all rows", async () => {
const state = normalizeUsageLogs([
    { log_date: '2026-11-24', input_tokens: 5, agent_tag: 'a' },
    { log_date: '2026-11-23', input_tokens: 3, agent_tag: 'a' },
    { log_date: '2026-11-23', input_tokens: 2, agent_tag: 'b' },
  ], { now: NOW })
  const s = summarizeUsage(state, { now: NOW })
  assert.equal(s.byAgentTag.a, 8)
  assert.equal(s.byAgentTag.b, 2)
})

test("U151 summarizeUsage uses the wallet summary for derived metrics", async () => {
const state = emptyUsageState()
  state.lastWallet = { avail: 50, total: 1000, used: 950 }
  state.days['2026-11-24'] = { total: 10, input: 10, output: 0, cached: 0, source: 'local', byAgentTag: {} }
  state.days['2026-11-23'] = { total: 10, input: 10, output: 0, cached: 0, source: 'local', byAgentTag: {} }
  const s = summarizeUsage(state, { now: NOW })
  assert.equal(s.remainingPct, 5)
  assert.equal(s.lowQuota, false)
  assert.ok(s.estimatedDaysLeft > 0)
})

test("U152 summarizeUsage respects a custom quotaLowPct", async () => {
const state = emptyUsageState()
  state.lastWallet = { avail: 50, total: 1000, used: 950 }
  const s = summarizeUsage(state, { now: NOW, quotaLowPct: 10 })
  assert.equal(s.lowQuota, true)
})

test("U153 mergeUsageLogs overwrites stored days with fetched ones", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeState(file, { days: { '2026-11-24': { total: 100, source: 'local' } } })
  const normalized = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 7 }], { now: NOW })
  const result = await mergeUsageLogs({ home: dir, config, normalized, now: NOW })
  assert.equal(result, file)
  const state = readUsage({ home: dir, config })
  assert.equal(state.days['2026-11-24'].total, 7)
  assert.equal(state.days['2026-11-24'].source, 'usage_logs')
  assert.equal(state.lastSource, undefined, 'ensureUsageState drops lastSource when reading the file back')
})

test("U154 mergeUsageLogs preserves unrelated days", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  writeState(file, { days: { '2026-11-20': { total: 42, source: 'local' } } })
  const normalized = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 7 }], { now: NOW })
  await mergeUsageLogs({ home: dir, config, normalized, now: NOW })
  assert.equal(readUsage({ home: dir, config }).days['2026-11-20'].total, 42)
})

test("U155 mergeUsageLogs with no normalized days still updates metadata", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  await mergeUsageLogs({ home: dir, config, normalized: {}, now: NOW })
  const state = readUsage({ home: dir, config })
  assert.equal(state.lastSource, undefined, 'lastSource is not part of ensureUsageState output')
  assert.equal(state.updatedAt, new Date(NOW).toISOString())
})

test("U156 rememberWallet stores a normalized wallet snapshot", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  await rememberWallet({ home: dir, config, wallet: { avail: 700, total: 1000, used: 300 }, now: NOW })
  const state = readUsage({ home: dir, config })
  assert.equal(state.lastWallet.avail, 700)
  assert.equal(state.lastWallet.used, 300)
  assert.equal(state.lastWallet.at, NOW)
})

test("U157 rememberWallet keeps the first baseline for the same day", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const wallet = { avail: 700, total: 1000, used: 300 }
  await rememberWallet({ home: dir, config, wallet, now: NOW })
  await rememberWallet({ home: dir, config, wallet: { ...wallet, used: 400 }, now: NOW + 1000 })
  assert.equal(readUsage({ home: dir, config }).walletBaseline.used, 300)
})

test("U158 rememberWallet resets the baseline on a new day", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  await rememberWallet({ home: dir, config, wallet: { used: 300 }, now: NOW })
  await rememberWallet({ home: dir, config, wallet: { used: 400 }, now: NOW + 86400000 })
  const state = readUsage({ home: dir, config })
  assert.equal(state.walletBaseline.date, '2026-11-25')
  assert.equal(state.walletBaseline.used, 400)
})

test("U159 rememberWallet coerces missing wallet numbers to zero", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  await rememberWallet({ home: dir, config, wallet: {}, now: NOW })
  const w = readUsage({ home: dir, config }).lastWallet
  assert.equal(w.avail, 0)
  assert.equal(w.total, 0)
  assert.equal(w.used, 0)
})

test("U160 fetchUsageLogs throws AUTH without a token", async () => {
await assert.rejects(() => fetchUsageLogs({ token: '' }), (err) => err instanceof MarvisError && err.code === CODES.AUTH)
})

test("U161 fetchUsageLogs drives a factory gateway and closes it", async () => {
let connected = false
  let closed = false
  let requested = null
  const gatewayFactory = () => ({
    async connect() { connected = true },
    async request(event, payload, opts) {
      requested = { event, payload, opts }
      return { payload: { items: [{ log_date: '2026-11-24', input_tokens: 5 }] } }
    },
    async close() { closed = true },
  })
  const result = await fetchUsageLogs({ token: 't', gatewayFactory, timeoutMs: 1234 })
  assert.equal(connected, true)
  assert.equal(closed, true)
  assert.equal(requested.event, 'token.usage_logs')
  assert.deepEqual(requested.payload, {})
  assert.equal(requested.opts.timeoutMs, 1234)
  assert.equal(result.items, 1)
  assert.equal(result.days['2026-11-24'].total, 5)
})

test("U162 fetchUsageLogs reads ack.data when payload is absent", async () => {
const gatewayFactory = () => ({
    async connect() {},
    async request() { return { ack: { data: { logs: [{ log_date: '2026-11-24', output_tokens: 9 }] } } } },
    async close() {},
  })
  const result = await fetchUsageLogs({ token: 't', gatewayFactory })
  assert.equal(result.days['2026-11-24'].output, 9)
})

test("U163 fetchUsageLogs tolerates a missing close method", async () => {
const gatewayFactory = () => ({ async connect() {}, async request() { return { payload: {} } } })
  const result = await fetchUsageLogs({ token: 't', gatewayFactory })
  assert.deepEqual(result.days, {})
})

test("U164 fetchUsageLogs closes the gateway even when request throws", async () => {
let closed = false
  const gatewayFactory = () => ({ async connect() {}, async request() { throw new Error('boom') }, async close() { closed = true } })
  await assert.rejects(() => fetchUsageLogs({ token: 't', gatewayFactory }), /boom/)
  assert.equal(closed, true)
})

test("U165 concurrent recordTurnUsage calls serialize under one lock", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000, ...{} })
  const file = usagePath({ home: dir, config })
  // The invariant is "all twenty land", not "in under five seconds". Twenty contenders on one
  // lock file, under a machine also running a gate matrix, is exactly when the production deadline
  // is the wrong thing to measure; the default stays pinned by D130.
  await Promise.all(
    Array.from({ length: 20 }, (_, i) => recordTurnUsage({ file, tokens: { input: 1, output: i % 2 }, now: NOW, timeoutMs: 120_000 })),
  )
  const state = readUsage({ home: dir, config })
  assert.equal(state.days['2026-11-24'].input, 20)
  assert.equal(state.budget.usedTokens, 30)
})

test("U166 a live lock makes recordTurnUsage fail instead of writing unsafely", async () => {
const dir = tmpDir('marvis-usage-')
  const config = normalizeConfig({ stateDir: dir, budgetDailyTokens: 1000 })
  const file = usagePath({ home: dir, config })
  const lockPath = file + '.lock'
  const fd = openSync(lockPath, 'wx', 0o600)
  writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }))
  closeSync(fd)
  try {
    await assert.rejects(
      () => recordTurnUsage({ file, tokens: { input: 1 }, now: NOW }),
      (err) => err instanceof MarvisError && err.code === CODES.STATE_LOCK_TIMEOUT && err.detail === lockPath,
    )
    assert.equal(existsSync(file), false, 'no usage file was written while the lock was held')
  } finally {
    try { unlinkSync(lockPath) } catch {}
  }
})

test("U167 STATE_DEFAULTS.usage exposes the same budget shape", async () => {
assert.ok(USAGE_DEFAULTS.usage)
  assert.equal(USAGE_DEFAULTS.usage.budget.date, '')
  assert.equal(USAGE_DEFAULTS.usage.budget.usedTokens, 0)
})

test("U168 normalizeWallet coerces all wallet string fields", async () => {
const w = normalizeWallet({ avail_tokens: '10', total_tokens: '20', used_tokens: '5', frozen_tokens: '1', saved_tokens: '2', status: '3' })
  assert.deepEqual(w, { avail: 10, total: 20, used: 5, frozen: 1, saved: 2, status: 3 })
})

test("U169 assertQuota rejects an avail below minAvail", async () => {
assert.throws(() => assertQuota({ avail: 5, minAvail: 10 }), (err) => err.code === CODES.QUOTA)
})

test("U170 assertQuota accepts an avail at or above minAvail", async () => {
assert.doesNotThrow(() => assertQuota({ avail: 10, minAvail: 10 }))
  assert.doesNotThrow(() => assertQuota({ avail: 99, minAvail: 10 }))
  assert.doesNotThrow(() => assertQuota({ avail: 0, minAvail: 0 }))
})

test("U171 summarizeWallet reports nulls for an invalid wallet", async () => {
const s = summarizeWallet({ avail: 5, total: 0 })
  assert.equal(s.remainingPct, null)
  assert.equal(s.estimatedDaysLeft, null)
  assert.equal(s.lowQuota, false)
})

test("U172 summarizeWallet computes remainingPct and lowQuota", async () => {
const s = summarizeWallet({ avail: 3, total: 100 }, { quotaLowPct: 5 })
  assert.equal(s.remainingPct, 3)
  assert.equal(s.lowQuota, true)
})

test("U173 summarizeWallet estimates days only with two observed days", async () => {
const a = summarizeWallet({ avail: 100, total: 1000 }, { avgDaily: 10, observedDays: 1 })
  assert.equal(a.estimatedDaysLeft, null)
  const b = summarizeWallet({ avail: 100, total: 1000 }, { avgDaily: 10, observedDays: 2 })
  assert.equal(b.estimatedDaysLeft, 10)
})

test('B118a a finished turn is not written over a day table it cannot read', async () => {
  // Reading a non-object `days` as "no days" is not a reporting choice: `recordTurnUsage`
  // writes the whole state back, so the next finished turn would replace the history with an
  // empty table and nobody would ever see the damage.
  const dir = tmpDir()
  const config = normalizeConfig({ stateDir: dir })
  const file = usagePath({ home: dir, config })
  const corrupt = JSON.stringify({ days: ['not', 'a', 'table'] })
  writeFileSync(file, corrupt)
  await assert.rejects(
    () => recordTurnUsage({ file, tokens: { input: 10, output: 2 }, now: NOW }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  assert.equal(readFileSync(file, 'utf8'), corrupt, 'the file it could not read is untouched')
})
// ---- end of generated suite ----
