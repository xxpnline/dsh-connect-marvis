/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R26 — nothing caps how many sign-in rounds a client may open.
 *
 * Every QR round is a headless Chromium with a throwaway profile (~11 MB measured on this
 * machine) and a debugger port, and it lives for the full four-minute lifetime. The console
 * opens one at a time, so the only way to reach a large number is a client that starts rounds
 * and walks away — a stuck retry loop, a double-clicked button, a second tab. There was no
 * ceiling and no eviction.
 *
 * The first version of this test called `startQrSession` with a bogus browser path, expecting a
 * registered-then-failed session. It threw instead: `findBrowser` rejects before anything is
 * created, which is the correct behaviour and the reason the cap decision is a *pure function*.
 * A rule that can only be checked by launching a browser is a rule that stops being checked.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { QR_MAX_SESSIONS, overCapVictims } from '../.v2-test/targets/qr-login.js'

test('R26a: the cap is a small positive number, not zero and not unbounded', () => {
  assert.equal(Number.isInteger(QR_MAX_SESSIONS), true)
  assert.ok(QR_MAX_SESSIONS >= 1, 'zero would make sign-in impossible')
  assert.ok(QR_MAX_SESSIONS <= 4, 'a large cap is a leak with a nicer name')
})

test('R26b: while there is room nobody is evicted', () => {
  const open = [{ id: 'a', deadline: 100 }, { id: 'b', deadline: 200 }]
  assert.deepEqual(overCapVictims(open.slice(0, QR_MAX_SESSIONS - 1)), [])
  assert.deepEqual(overCapVictims([]) , [])
})

test('R26c: at the cap the earliest deadline goes first, and only one goes', () => {
  const open = [
    { id: 'late', deadline: 900 },
    { id: 'early', deadline: 100 },
    { id: 'middle', deadline: 500 },
  ]
  const victims = overCapVictims(open, 3)
  assert.deepEqual(victims, ['early'], 'the round that expires soonest is the cheapest to lose')
})

test('R26d: a pile-up is trimmed down to the cap in one pass', () => {
  const open = Array.from({ length: 9 }, (_, index) => ({ id: `s${index}`, deadline: 1000 - index }))
  const victims = overCapVictims(open, 2)
  // 9 open + the one about to start must end at 2 or fewer, so 8 have to go, oldest deadline first.
  assert.equal(victims.length, 8)
  assert.deepEqual(victims.slice(0, 2), ['s8', 's7'])
})

test('R26e: a nonsense ceiling falls back to the real cap instead of evicting everything', () => {
  const open = [{ id: 'a', deadline: 1 }, { id: 'b', deadline: 2 }]
  const expected = Math.max(0, open.length - QR_MAX_SESSIONS + 1)
  assert.equal(overCapVictims(open, Number.NaN).length, expected)
  assert.equal(overCapVictims(open, 0).length, expected, 'zero is not a ceiling, it is a bug')
})
