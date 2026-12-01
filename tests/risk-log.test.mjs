/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24 — the durable start/end of a risk-control window.
 *
 * The subtle assertion here is P123: the console calls the "close" path after every single
 * cloud answer, so it has to be a no-op unless a window is actually open. Writing that file
 * unconditionally would put a disk write inside the hot path of every healthy turn.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RISK_HISTORY_WINDOW_MS,
  closeRiskWindow,
  emptyRiskLog,
  normalizeRiskLog,
  openRiskWindow,
  riskWindowFresh,
  riskWindowView,
} from '../.v2-test/targets/risk-log.js'

const T0 = 1_800_000_000_000

test('P120: a first refusal opens a window with one strike', () => {
  const state = openRiskWindow(emptyRiskLog(), T0)
  assert.equal(state.window.startedAt, T0)
  assert.equal(state.window.lastAt, T0)
  assert.equal(state.window.endedAt, 0)
  assert.equal(state.window.count, 1)
})

test('P121: repeated refusals extend the same window instead of starting new ones', () => {
  let state = openRiskWindow(emptyRiskLog(), T0)
  state = openRiskWindow(state, T0 + 60_000)
  state = openRiskWindow(state, T0 + 120_000)
  assert.equal(state.window.startedAt, T0)
  assert.equal(state.window.lastAt, T0 + 120_000)
  assert.equal(state.window.count, 3)
})

test('P122: a success closes the window and a later block opens a fresh one', () => {
  const open = openRiskWindow(emptyRiskLog(), T0)
  const closed = closeRiskWindow(open, T0 + 300_000)
  assert.equal(closed.window.endedAt, T0 + 300_000)
  const again = openRiskWindow(closed, T0 + 900_000)
  assert.equal(again.window.startedAt, T0 + 900_000)
  assert.equal(again.window.count, 1)
})

test('P123: closing a window with nothing open is a no-op, not a rewrite', () => {
  assert.equal(closeRiskWindow(emptyRiskLog(), T0), null)
  const closed = closeRiskWindow(openRiskWindow(emptyRiskLog(), T0), T0 + 1_000)
  assert.equal(closeRiskWindow(closed, T0 + 2_000), null)
})

test('P124: the view reports whole minutes and whether the window is still open', () => {
  const open = openRiskWindow(emptyRiskLog(), T0)
  assert.deepEqual(riskWindowView(open, T0 + 90_000), { minutes: 2, open: true, startedAt: T0, endedAt: 0, count: 1 })
  const closed = closeRiskWindow(open, T0 + 19_200_000)
  const view = riskWindowView(closed, T0 + 99_000_000)
  assert.equal(view.open, false)
  assert.equal(view.minutes, 320)
})

test('P125: a window is fresh for a week and stale afterwards', () => {
  const closed = closeRiskWindow(openRiskWindow(emptyRiskLog(), T0), T0 + 1_000)
  assert.equal(riskWindowFresh(closed, T0 + 1_000 + RISK_HISTORY_WINDOW_MS - 1), true)
  assert.equal(riskWindowFresh(closed, T0 + 1_000 + RISK_HISTORY_WINDOW_MS + 1), false)
  // An open window is always fresh: it is happening now.
  assert.equal(riskWindowFresh(openRiskWindow(emptyRiskLog(), T0), T0 + RISK_HISTORY_WINDOW_MS * 3), true)
})

test('P126: a damaged log reads as "no history" and never as a block', () => {
  for (const raw of [null, undefined, 'x', 7, [], { window: { startedAt: 'nope' } }, { window: { startedAt: 0 } }]) {
    assert.equal(normalizeRiskLog(raw).window, null)
  }
  assert.equal(riskWindowView({ window: { startedAt: 0 } }, T0), null)
})
