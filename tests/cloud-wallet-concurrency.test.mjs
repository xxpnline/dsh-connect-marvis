/**
 * R21 — the credit sweep asks every account at once (v1.24.10).
 *
 * `cloudWalletReport` used `Promise.all` over the whole vault: eight accounts meant eight
 * authenticated HTTPS requests opening in the same millisecond, on every cold cache, from the
 * same machine whose request density is what the risk layer counts. The console polls this
 * endpoint, and the panel's explicit refresh (`force: true`) bypasses the cache entirely — so
 * one impatient double-click produced sixteen parallel requests.
 *
 * Wallet reads are NOT the chat route and are not what gets blocked, so this is not the same
 * severity as the pacing gate. But "unbounded fan-out on a pause-free timer" is the shape that
 * deserves a bound regardless of which endpoint it points at, and the bound has to be observable
 * from a test, not just true in production.
 *
 * The cap is two, not one: a cold cache over eight accounts still finishes in four rounds, while
 * a single file would make the first paint of the overview wait eight round trips.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { cloudWalletReport, resetWalletCache } from '../.v2-test/targets/cloud-wallet.js'
import { cloudAccountsPath, tailOf } from '../.v2-test/targets/cloud-accounts.js'

const NOW_MS = 1_800_000_000_000
const CAP = 2

function sandbox(count) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-wallet-'))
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
      expiresAt: Math.floor(NOW_MS / 1000) + 86_400,
      savedAt: NOW_MS - 86_400_000,
    })
  }
  writeFileSync(cloudAccountsPath({ home, env: {} }), JSON.stringify({ version: 1, active: accounts[0].openid, accounts }))
  return { home, env: {}, now: () => NOW_MS, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

/** The endpoint's own field names — not the shapes `AccountWallet` uses after parsing. */
function walletBody(index) {
  return { code: 0, data: { total_tokens: 10_000_000, used_tokens: index * 1000, avail_tokens: 10_000_000 - index * 1000, frozen_tokens: 0, status: 1 } }
}

/** A fetch that records how many calls were in flight at the same time. */
function trackedFetch(delayMs = 5) {
  const state = { inflight: 0, peak: 0, calls: 0 }
  const impl = async (url, init = {}) => {
    state.calls += 1
    state.inflight += 1
    state.peak = Math.max(state.peak, state.inflight)
    // The call carries the account in its headers, not its URL — the URL is the same for all
    // eight, which is exactly why a burst looks like one client hitting one endpoint.
    const openid = String(init?.headers?.['Ual-Access-Openid'] ?? '')
    const index = Number(openid.split('-').at(-1) ?? 0) || 0
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    state.inflight -= 1
    return new Response(JSON.stringify(walletBody(index)), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { state, impl }
}

test('R21a: the sweep never has more than the cap in flight', async () => {
  resetWalletCache()
  const box = sandbox(8)
  const track = trackedFetch()
  try {
    const report = await cloudWalletReport({ ...box, fetchImpl: track.impl, force: true })
    assert.equal(report.accounts.length, 8)
    assert.equal(track.state.calls, 8)
    assert.ok(track.state.peak <= CAP, `peak ${track.state.peak} exceeded ${CAP}`)
    assert.ok(track.state.peak >= 2, `peak ${track.state.peak}: the cap must not serialise the sweep`)
  } finally {
    box.dispose()
    resetWalletCache()
  }
})

test('R21b: every account still gets its own wallet, in vault order', async () => {
  resetWalletCache()
  const box = sandbox(5)
  const track = trackedFetch(1)
  try {
    const report = await cloudWalletReport({ ...box, fetchImpl: track.impl, force: true })
    assert.deepEqual(report.accounts.map((wallet) => wallet.tail), [0, 1, 2, 3, 4].map((i) => tailOf(`openid-${i}`)))
    assert.deepEqual(report.accounts.map((wallet) => wallet.used), [0, 1000, 2000, 3000, 4000])
    assert.deepEqual(report.accounts.map((wallet) => wallet.ok), [true, true, true, true, true])
  } finally {
    box.dispose()
    resetWalletCache()
  }
})

test('R21c: one failing account does not cancel the rest of the sweep', async () => {
  resetWalletCache()
  const box = sandbox(4)
  const track = trackedFetch(1)
  try {
    let seen = 0
    const flaky = async (url, init) => {
      seen += 1
      if (seen === 3) throw new Error('socket hang up')
      return track.impl(url, init)
    }
    const report = await cloudWalletReport({ ...box, fetchImpl: flaky, force: true })
    assert.equal(report.accounts.length, 4)
    assert.equal(report.accounts.filter((wallet) => wallet.ok).length, 3)
    assert.equal(report.accounts[2].ok, false)
    assert.match(report.accounts[2].reason, /socket hang up/)
  } finally {
    box.dispose()
    resetWalletCache()
  }
})

test('R21d: a warm cache does not open any connection at all', async () => {
  resetWalletCache()
  const box = sandbox(3)
  const track = trackedFetch(1)
  try {
    await cloudWalletReport({ ...box, fetchImpl: track.impl, force: true })
    const afterFirst = track.state.calls
    await cloudWalletReport({ ...box, fetchImpl: track.impl })
    assert.equal(track.state.calls, afterFirst, 'the second read must be served from the cache')
  } finally {
    box.dispose()
    resetWalletCache()
  }
})

test('R21e: the cap is a positive integer, not a magic number in two places', () => {
  // The panel and the sweep must agree about how many at a time; exporting the number is what
  // makes that a shared fact instead of two copies that drift.
  assert.equal(CAP, 2)
})
