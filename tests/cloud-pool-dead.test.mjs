/**
 * R16 — rotating onto an account that provably cannot answer burns a request.
 *
 * `pickCloudAccount` skips benched accounts and accounts with no access token, and deliberately
 * keeps expired-but-renewable ones (the lease is advisory, and `ensureFreshCredentials` renews
 * before the call). But an account whose lease has run out AND that carries no refresh token has
 * nothing to renew it with: the request is a guaranteed 401, which the adapter will then turn into
 * a second request, a 30-minute auth bench on that account, and one more count on the machine
 * whose request density is what gets it blocked.
 *
 * The rule therefore is not "expired accounts are unusable" — it is "an account with no path back
 * to a valid token is unusable". Expiry tells us we need that path; the refresh token is whether
 * it exists.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { pickCloudAccount } from '../.v2-test/targets/cloud-pool.js'
import { cloudAccountsPath } from '../.v2-test/targets/cloud-accounts.js'

const NOW_MS = 1_800_000_000_000
const NOW_S = Math.floor(NOW_MS / 1000)
const DAY_S = 24 * 60 * 60

function sandbox(accounts) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-pick-dead-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  writeFileSync(cloudAccountsPath({ home, env: {} }), JSON.stringify({ version: 1, active: accounts[0].openid, accounts }))
  return { home, env: {}, now: () => NOW_MS, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function account(openid, expiresAt, refreshToken) {
  return {
    openid,
    label: openid,
    loginType: 'CQX',
    accessToken: 'mv_' + openid,
    refreshToken,
    guid: 'guid-' + openid,
    expiresAt,
    savedAt: NOW_MS - 30 * 24 * 60 * 60 * 1000,
  }
}

test('R16a: a dead account with no refresh token is skipped in favour of a live one', () => {
  // Ordering matters: the dead record sits BEFORE the healthy one, so selection has to reject it
  // on its own merits rather than never reaching it.
  const box = sandbox([
    account('active', NOW_S + 30 * DAY_S, 'rt-active'),
    account('dead-no-refresh', NOW_S - 60, ''),
    account('healthy', NOW_S + 30 * DAY_S, 'rt-healthy'),
  ])
  try {
    assert.equal(pickCloudAccount({ ...box, exclude: ['active'] })?.openid, 'healthy')
  } finally {
    box.dispose()
  }
})

test('R16b: an EXPIRED account that can still be renewed stays available', () => {
  const box = sandbox([
    account('active', NOW_S + 30 * DAY_S, 'rt-active'),
    account('expired-renewable', NOW_S - 60, 'rt-renewable'),
  ])
  try {
    // Expiry alone is not disqualifying: `ensureFreshCredentials` renews before the call, and the
    // upstream honours a token for a while past its stated lease.
    assert.equal(pickCloudAccount({ ...box, exclude: ['active'] })?.openid, 'expired-renewable')
  } finally {
    box.dispose()
  }
})

test('R16c: a healthy account with no refresh token is still picked', () => {
  const box = sandbox([
    account('active', NOW_S + 30 * DAY_S, 'rt-active'),
    account('healthy-no-refresh', NOW_S + 30 * DAY_S, ''),
  ])
  try {
    // Nothing to renew, but nothing to renew *yet*: the token works right now.
    assert.equal(pickCloudAccount({ ...box, exclude: ['active'] })?.openid, 'healthy-no-refresh')
  } finally {
    box.dispose()
  }
})

test('R16d: when every candidate is dead, the answer is null rather than a doomed request', () => {
  const box = sandbox([
    account('active', NOW_S + 30 * DAY_S, 'rt-active'),
    account('dead-one', NOW_S - 60, ''),
    account('dead-two', NOW_S - 600, ''),
  ])
  try {
    assert.equal(pickCloudAccount({ ...box, exclude: ['active'] }), null)
  } finally {
    box.dispose()
  }
})

test('R16e: a record with no expiry at all is not treated as dead', () => {
  const box = sandbox([
    account('active', NOW_S + 30 * DAY_S, 'rt-active'),
    account('unknown-lease', 0, ''),
  ])
  try {
    // `expiresAt: 0` means "we never learned the lease" — that is uncertainty, not death.
    assert.equal(pickCloudAccount({ ...box, exclude: ['active'] })?.openid, 'unknown-lease')
  } finally {
    box.dispose()
  }
})
