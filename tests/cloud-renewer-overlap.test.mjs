/**
 * R29 — the background renewer can overlap itself.
 *
 * `startRenewalLoop` fires `renewDueAccounts` on an interval with no re-entrancy guard. A sweep
 * is up to eight accounts with a 3 s gap plus a network round-trip each; if the endpoint stalls
 * (or a machine sleeps and resumes), the next tick starts a second sweep while the first is still
 * walking the same vault — and both refresh the same accounts. That doubles traffic on the login
 * endpoint for one user action nobody even triggered.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { createSweepRunner, startRenewalLoop } from '../.v2-test/targets/cloud-renewer.js'

test('R29a: a second tick while one sweep is in flight is dropped', async () => {
  let calls = 0
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  const run = createSweepRunner(async () => { calls += 1; await gate })
  assert.equal(run(), true, 'the first tick starts a sweep')
  assert.equal(run(), false, 'the second tick is dropped')
  assert.equal(run(), false, 'and so is the third')
  assert.equal(run.busy(), true)
  // The body is scheduled, not called inline: the guard has to be set before any user code runs,
  // otherwise the sweep could settle between the check and the flag.
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(calls, 1, 'the sweep body ran once')
  release()
  await gate
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(run.busy(), false, 'the runner is free again once the sweep settles')
})

test('R29b: the next tick after the sweep settles does start a sweep', async () => {
  let calls = 0
  const run = createSweepRunner(async () => { calls += 1 })
  assert.equal(run(), true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(run(), true, 'a settled runner accepts the next tick')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(calls, 2)
})

test('R29c: a rejected sweep does not wedge the runner', async () => {
  let calls = 0
  const run = createSweepRunner(async () => { calls += 1; throw new Error('boom') })
  assert.equal(run(), true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(run.busy(), false, 'the failure released the runner')
  assert.equal(run(), true, 'and the next tick is accepted')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(calls, 2)
})

test('R29d: the loop still hands back an idempotent stop function', () => {
  let calls = 0
  const stop = startRenewalLoop({
    firstDelayMs: 60_000,
    tickMs: 60_000,
    refresh: async () => { calls += 1; return { ok: false, expiresInSeconds: 0, accessToken: '', reason: 'test' } },
  })
  assert.equal(typeof stop, 'function')
  stop()
  stop()
  assert.equal(calls, 0, 'stopping before the first tick never sweeps')
})
