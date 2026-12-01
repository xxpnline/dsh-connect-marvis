/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.12 R23 — two clicks on "检查登录状态" must not become two sweeps.
 *
 * R14 gave the sweep a gap between accounts so eight probes would not leave as a burst. That gap
 * only holds inside one sweep: the button is not disabled while the request is in flight, and the
 * route accepts any number of concurrent POSTs. Two clicks interleave two eight-account sweeps,
 * and because each one pauses 1.5s *for its own counter*, the endpoint sees roughly twice the
 * density the gate was tuned for — on the login/probe endpoint, which is the same host whose
 * request density is what the risk layer counts.
 *
 * The fix is single-flight, the same shape already used for the wallet read behind `/summary`:
 * concurrent sweeps with the same scope share one in-flight promise, and the entry is dropped
 * when it settles so a later click starts a fresh one. Keyed by scope (`all` or the account
 * openid) so a single-account check is never answered with another account's result.
 *
 * Deliberately NOT cached beyond the in-flight window: the button exists to ask "is it alive
 * right now", so a result from five seconds ago is a different question.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  cloudCheckPayload,
  resetCloudCheckInflight,
} from '../.v2-test/targets/web-routes-cloud.js'
import { cloudAccountsPath } from '../.v2-test/targets/cloud-accounts.js'

const NOW_MS = 1_800_000_000_000

function sandbox(count) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-check-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  const accounts = []
  for (let i = 0; i < count; i += 1) {
    accounts.push({
      openid: `openid-${i}`,
      label: `acct-${i}`,
      loginType: 'QC',
      accessToken: `mv-${i}`,
      refreshToken: `rt-${i}`,
      guid: `guid-${i}`,
      // Far future: every account reads as live and nothing needs a renewal.
      expiresAt: Math.floor(NOW_MS / 1000) + 86_400 * 30,
      savedAt: NOW_MS - 86_400_000,
    })
  }
  writeFileSync(cloudAccountsPath({ home, env: {} }), JSON.stringify({ version: 1, active: accounts[0].openid, accounts }))
  return { home, env: {}, now: () => NOW_MS, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

/** A slow login probe: counts calls and how many are open at once. */
function slowFetch(delayMs = 20) {
  const state = { calls: 0, inflight: 0, peak: 0 }
  const impl = async () => {
    state.calls += 1
    state.inflight += 1
    state.peak = Math.max(state.peak, state.inflight)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    state.inflight -= 1
    return new Response(JSON.stringify({ code: 0, data: { expires_in: 7200 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { state, impl }
}

const noSleep = async () => {}

test('R23a: two concurrent full sweeps make one pass over the vault', async () => {
  resetCloudCheckInflight()
  const box = sandbox(4)
  const track = slowFetch()
  try {
    const context = { ...box, fetchImpl: track.impl, checkSpacingMs: 0, sleep: noSleep }
    const [first, second] = await Promise.all([cloudCheckPayload(context), cloudCheckPayload(context)])
    assert.equal(first.checked.length, 4)
    assert.equal(second.checked.length, 4)
    assert.equal(track.state.calls, 4, 'a second click must ride on the first sweep, not repeat it')
    assert.deepEqual(first.checked.map((row) => row.openid), second.checked.map((row) => row.openid))
  } finally {
    box.dispose()
    resetCloudCheckInflight()
  }
})

test('R23b: a settled sweep is not remembered — the next click probes again', async () => {
  resetCloudCheckInflight()
  const box = sandbox(3)
  const track = slowFetch(1)
  try {
    const context = { ...box, fetchImpl: track.impl, checkSpacingMs: 0, sleep: noSleep }
    await cloudCheckPayload(context)
    const afterFirst = track.state.calls
    await cloudCheckPayload(context)
    assert.equal(track.state.calls, afterFirst * 2, 'the button means "check now", so a second click must re-probe')
  } finally {
    box.dispose()
    resetCloudCheckInflight()
  }
})

test('R23c: a single-account check is not answered with the whole-vault result', async () => {
  resetCloudCheckInflight()
  const box = sandbox(3)
  const track = slowFetch(10)
  try {
    const context = { ...box, fetchImpl: track.impl, checkSpacingMs: 0, sleep: noSleep }
    const [all, one] = await Promise.all([cloudCheckPayload(context), cloudCheckPayload(context, 'openid-1')])
    assert.equal(all.checked.length, 3)
    assert.equal(one.checked.length, 1, 'a scoped check must never be served by the unscoped sweep')
    assert.equal(one.checked[0].openid, 'openid-1')
  } finally {
    box.dispose()
    resetCloudCheckInflight()
  }
})

test('R23d: a failed sweep is not cached as a failure', async () => {
  resetCloudCheckInflight()
  const box = sandbox(2)
  let calls = 0
  try {
    const flaky = async () => {
      calls += 1
      if (calls === 1) throw new Error('socket hang up')
      return new Response(JSON.stringify({ code: 0, data: { expires_in: 7200 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const context = { ...box, fetchImpl: flaky, checkSpacingMs: 0, sleep: noSleep }
    const first = await cloudCheckPayload(context)
    // `checkLogin` catches its own transport errors and reports `unknown`, so the sweep resolves.
    assert.ok(first.checked.every((row) => row.state === 'unknown' || row.state === 'live'))
    const second = await cloudCheckPayload(context)
    assert.ok(second.checked.some((row) => row.state === 'live'), 'the retry must actually probe again')
  } finally {
    box.dispose()
    resetCloudCheckInflight()
  }
})
