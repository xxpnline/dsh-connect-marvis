/**
 * R41 (v1.24.29) — the day the ledger counts is the day the person is living in.
 *
 * `days` was keyed by the UTC date. On a UTC+8 machine that is the wrong calendar for eight
 * hours a day: at 07:30 local the 今日 card showed yesterday's total, and at 08:00 it dropped to
 * near zero while the user had been working since the previous evening. These tests are written
 * so they mean the same thing on any runner: every expectation is derived from `localDayKey`
 * at the same instant, never from a hard-coded zone.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  BUDGET_BASIS,
  BUDGET_RULE,
  checkBudget,
  checkBudgetFile,
  dayKey,
  localDayKey,
  migrateBudget,
  recordTurnUsage,
  summarizeUsage,
} from '../.v2-test/targets/usage.js'
import { readBudget, todayKey } from '../.v2-test/targets/budget.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES } from '../.v2-test/targets/errors.js'

/** One day bucket with every field a real one carries. */
function entry(date, input, output, cached = 0) {
  return { input, output, cached, total: input + output + cached, byAgentTag: {}, source: 'local', date }
}

/** A directory plus the config that points the state store at it. */
function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-localday-'))
  const config = normalizeConfig({ stateDir: home })
  return { home, config, file: join(home, 'usage.json') }
}

test('R41a: the two calendars disagree exactly where the card was wrong', () => {
  // 2026-12-02 07:30 at UTC+8 is still 2026-12-01 in UTC — the eight hours a day the old key
  // reported the wrong day. The explicit offset keeps this meaningful on any runner.
  const t = Date.parse('2026-12-01T23:30:00.000Z')
  assert.equal(dayKey(t), '2026-12-01')
  assert.equal(localDayKey(t, 480), '2026-12-02')
  // Offset 0 is the old behaviour, and the default offset is this machine's own.
  assert.equal(localDayKey(t, 0), dayKey(t))
  assert.equal(localDayKey(t), localDayKey(t, -new Date(t).getTimezoneOffset()))
  // Half an hour either side of local midnight, in a fixed zone: two different days.
  assert.equal(localDayKey(Date.parse('2026-12-01T15:59:00.000Z'), 480), '2026-12-01')
  assert.equal(localDayKey(Date.parse('2026-12-01T16:01:00.000Z'), 480), '2026-12-02')
})

test('R41b: a finished turn is written to both calendars and budgeted on the local one', async () => {
  const box = sandbox()
  const now = Date.parse('2026-12-01T23:30:00.000Z')
  await recordTurnUsage({ file: box.file, tokens: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3 }, now })

  const raw = JSON.parse(readFileSync(box.file, 'utf8'))
  const utc = dayKey(now)
  const local = localDayKey(now)
  assert.equal(raw.days[utc].input, 10, 'the UTC history keeps receiving the turn')
  assert.equal(raw.days[utc].total, 18)
  assert.equal(raw.localDays[local].input, 10, 'the local calendar receives the same turn')
  assert.equal(raw.localDays[local].cached, 3)
  assert.equal(raw.localDays[local].total, 18)
  // The counter charges fresh input + output (v1.17) and is stamped with the local day.
  assert.equal(raw.budget.date, local)
  assert.equal(raw.budget.usedTokens, 15)
  assert.equal(raw.budget.rule, BUDGET_RULE)
  assert.equal(raw.budget.basis, BUDGET_BASIS)
})

test('R41c: 今日 comes from the local bucket, and UTC-only history still shows', () => {
  const now = Date.parse('2026-12-02T03:00:00.000Z')
  const local = localDayKey(now)
  const utc = dayKey(now)
  const state = {
    version: 1,
    updatedAt: 0,
    // The UTC bucket for "now" holds a different number on purpose. When the two keys coincide
    // (a UTC runner) the local bucket must still win, which is the same assertion.
    days: { [utc]: entry(utc, 900, 99), '2026-11-30': entry('2026-11-30', 4, 7) },
    localDays: { [local]: entry(local, 1, 2, 3) },
    lastWallet: null,
    walletBaseline: null,
    budget: { date: local, usedTokens: 3, rule: BUDGET_RULE, basis: BUDGET_BASIS },
  }

  const result = summarizeUsage(state, { days: 7, now })
  assert.equal(result.today, 6, 'today is the local bucket (1+2+3), not the UTC one')
  const byDate = new Map(result.days.map((row) => [row.date, row.total]))
  assert.equal(byDate.get('2026-11-30'), 11, 'a day that only ever had a UTC bucket is not dropped')
  assert.equal(byDate.get(local), 6)
})

test('R41d: the migration rebuilds from the local bucket, and never zeroes a legacy counter', () => {
  const now = Date.parse('2026-12-02T03:00:00.000Z')
  const local = localDayKey(now)
  const utc = dayKey(now)

  // A counter stamped under the previous basis: rebuild from the local bucket (5+7), not from
  // the UTC one (400+100), because the local one is the calendar the setting promises.
  const stale = {
    budget: { date: local, usedTokens: 777, rule: BUDGET_RULE, basis: 'utc-day' },
    days: { [utc]: entry(utc, 400, 100) },
    localDays: { [local]: entry(local, 5, 7) },
  }
  const rebuilt = migrateBudget(stale, now)
  assert.equal(rebuilt.date, local)
  assert.equal(rebuilt.usedTokens, 12)
  assert.equal(rebuilt.changed, true)

  // A file written before the split has no localDays at all and no bucket to rebuild from:
  // the stored number survives the upgrade instead of being reset to zero.
  const legacy = { budget: { date: local, usedTokens: 321, rule: BUDGET_RULE }, days: {} }
  const kept = migrateBudget(legacy, now)
  assert.equal(kept.usedTokens, 321)
  assert.equal(kept.changed, true, 'the basis still has to be stamped once')

  // ...and once stamped, reading it again is a no-op rather than a rewrite every load.
  const settled = migrateBudget({ ...legacy, budget: { date: local, usedTokens: 321, rule: BUDGET_RULE, basis: BUDGET_BASIS } }, now)
  assert.equal(settled.usedTokens, 321)
  assert.equal(settled.changed, false)
})

test('R41e: the gate and the reader agree on which day is today', async () => {
  const box = sandbox()
  const first = Date.parse('2026-12-02T03:00:00.000Z')
  const second = Date.parse('2026-12-03T03:00:00.000Z')
  await recordTurnUsage({ file: box.file, tokens: { inputTokens: 100, outputTokens: 0 }, now: first })
  await recordTurnUsage({ file: box.file, tokens: { inputTokens: 7, outputTokens: 0 }, now: second })

  const raw = JSON.parse(readFileSync(box.file, 'utf8'))
  const localFirst = localDayKey(first)
  const localSecond = localDayKey(second)
  assert.equal(Object.keys(raw.days).length, 2, 'two UTC days were written')
  assert.equal(new Set([localFirst, localSecond]).size, Object.keys(raw.localDays).length)

  const info = readBudget({ home: box.home, config: box.config, now: second })
  assert.equal(info.date, localDayKey(second))
  assert.equal(todayKey(second), localDayKey(second))
  const expected = localFirst === localSecond ? 107 : 7
  assert.equal(info.usedTokens, expected, 'only the turns of the local day count toward it')
  assert.equal(info.inputTokens, expected)

  // The gate itself, on a limit that the day has not reached: it must read the same counter.
  const decision = checkBudget({ state: raw, config: { ...box.config, budgetEnabled: true, budgetDailyTokens: expected + 10 }, now: second })
  assert.equal(decision.used, expected)
  assert.equal(decision.ok, true)
})

test('R41g: the upgrade seeds today instead of dropping the number to zero', async () => {
  const box = sandbox()
  // A file from the previous build: UTC buckets only, and a counter stamped under the old basis.
  const now = Date.parse('2026-12-02T06:00:00.000Z') // 14:00 local at UTC+8, or 06:00 on a UTC runner
  const utc = dayKey(now)
  const local = localDayKey(now)
  const before = {
    version: 1,
    updatedAt: new Date(now - 3600_000).toISOString(),
    days: { [utc]: entry(utc, 40_000, 2_000, 900_000) },
    budget: { date: utc, usedTokens: 42_000, rule: BUDGET_RULE },
  }
  writeFileSync(box.file, JSON.stringify(before))

  await recordTurnUsage({ file: box.file, tokens: { inputTokens: 10, outputTokens: 5 }, now })

  const raw = JSON.parse(readFileSync(box.file, 'utf8'))
  const seeded = raw.localDays[local]
  assert.ok(seeded, 'the local bucket exists after the first turn of the new build')
  if (local === utc) {
    // Same date string: the shared span (08:00 local onwards) is carried over, so the card does
    // not fall from 42,000 to 15 in the middle of the afternoon.
    assert.equal(seeded.input, 40_010)
    assert.equal(seeded.output, 2_005)
    assert.equal(raw.budget.usedTokens, 42_015)
  } else {
    // Two different dates: there is nothing to carry over, and importing the UTC bucket would
    // be counting another day. The new local day starts from this turn alone.
    assert.equal(seeded.input, 10)
    assert.equal(raw.budget.usedTokens, 15)
  }
  assert.equal(raw.budget.basis, BUDGET_BASIS)
  assert.equal(raw.days[utc].input, local === utc ? 40_010 : 10, 'the UTC bucket keeps receiving turns')

  // A second turn the same day must not seed again — that would double the carried number.
  await recordTurnUsage({ file: box.file, tokens: { inputTokens: 1, outputTokens: 1 }, now: now + 60_000 })
  const after = JSON.parse(readFileSync(box.file, 'utf8'))
  assert.equal(after.localDays[local].input, seeded.input + 1)
})

test('R41f: a localDays of the wrong shape fails closed instead of un-spending the day', async () => {
  const box = sandbox()
  const now = Date.parse('2026-12-02T03:00:00.000Z')
  // The counter is rebuilt from a day bucket now, so an unreadable bucket is evidence of a
  // corrupted file — the same class as a malformed counter, and the same fail-closed answer.
  const corrupt = { version: 1, days: {}, localDays: 'nope', budget: { date: localDayKey(now), usedTokens: 5, rule: BUDGET_RULE } }
  writeFileSync(box.file, JSON.stringify(corrupt))
  await assert.rejects(
    () => checkBudgetFile({ home: box.home, config: { ...box.config, budgetEnabled: true, budgetDailyTokens: 1000, budgetFailClosed: true }, now }),
    (err) => err.code === CODES.STATE_CORRUPT && /localDays/.test(String(err.detail ?? err.message)),
  )
  // The documented escape hatch still applies: an operator who knowingly opts out gets a pass.
  const lenient = await checkBudgetFile({ home: box.home, config: { ...box.config, budgetEnabled: true, budgetDailyTokens: 1000, budgetFailClosed: false }, now })
  assert.equal(lenient.ok, true)
})
