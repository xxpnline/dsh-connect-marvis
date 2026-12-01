/**
 * R15 — a blocked afternoon from six months ago is not "上次风控".
 *
 * v1.24 wrote the start and end of a risk window to disk so the console could explain a bad
 * afternoon instead of burying it. But nothing ever aged that record: `riskWindowFresh` was
 * written for exactly this and then never called, so the console renders whatever the file holds.
 * A window from last spring would keep reporting "上次被风控持续 5 小时 35 分" as if it were the
 * most recent thing that happened, and the real message — this machine gets blocked, here is how
 * long it lasted — would be indistinguishable from ancient history.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RISK_HISTORY_WINDOW_MS,
  closeRiskWindow,
  emptyRiskLog,
  freshRiskWindow,
  openRiskWindow,
  riskWindowView,
} from '../.v2-test/targets/risk-log.js'

const T0 = 1_800_000_000_000

test('R15a: a fresh window is reported, a stale one is not', () => {
  const closed = closeRiskWindow(openRiskWindow(emptyRiskLog(), T0), T0 + 60_000)
  const fresh = freshRiskWindow(closed, T0 + RISK_HISTORY_WINDOW_MS - 1)
  assert.notEqual(fresh, null)
  assert.equal(fresh.minutes, 1)
  assert.equal(fresh.count, 1)
  // One millisecond past the window: the record is history, not a finding.
  assert.equal(freshRiskWindow(closed, T0 + 60_000 + RISK_HISTORY_WINDOW_MS + 1), null)
})

test('R15b: an open window is always reported, however old its start', () => {
  const open = openRiskWindow(emptyRiskLog(), T0)
  // Still open means it is happening now, so age cannot disqualify it — a machine blocked for
  // three weeks must not read as "nothing to report".
  const view = freshRiskWindow(open, T0 + RISK_HISTORY_WINDOW_MS * 3)
  assert.notEqual(view, null)
  assert.equal(view.open, true)
})

test('R15c: no window at all stays null', () => {
  assert.equal(freshRiskWindow(emptyRiskLog(), T0), null)
  assert.equal(freshRiskWindow(null, T0), null)
})

test('R15d: the fresh view is the same shape as the plain view', () => {
  const closed = closeRiskWindow(openRiskWindow(emptyRiskLog(), T0), T0 + 19_200_000)
  assert.deepEqual(freshRiskWindow(closed, T0 + 19_200_000), riskWindowView(closed, T0 + 19_200_000))
})
