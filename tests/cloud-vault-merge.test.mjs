/**
 * R4 red test: re-importing an account must not throw away what the vault already knows.
 *
 * `importLiveAccount()` reads the live Marvis cookie and calls `upsertAccount()`, which does
 * `{ ...existing, ...record }`. The cookie is explicitly allowed to carry an empty
 * `refreshToken` (cloud-credentials.ts documents "may be empty — the refresh endpoint accepts an
 * empty refreshToken"), and `readCredentials()` returns '' for anything the cookie lacks.
 *
 * So a re-import of an account that was already in the vault replaces a working refresh token
 * with ''. Nothing errors: the account keeps working until its access token expires, then the
 * renewal loop calls refresh with an empty token, gets refused, and the account dies — weeks
 * after the import that caused it, with no log line connecting the two.
 *
 * The same shape destroys the other two fields that only the vault can know:
 *   - `expiresAt: 0` (cookie has no expiry) wipes a real expiry;
 *   - `savedAt: Date.now()` resets the lease start used by `shouldRefresh`, which turns a
 *     60-day lease into a freshly-measured one and re-arms the "renew too late" bug of v0.9.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r4-'))
  return { home, env: { MARVIS_STATE_DIR: join(home, 'state') }, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function account(openid, overrides = {}) {
  return {
    openid,
    label: 'acct',
    loginType: 'QC',
    accessToken: 'live-token',
    refreshToken: 'good-refresh-token',
    guid: 'guid-1',
    expiresAt: 1_900_000_000,
    savedAt: 1_700_000_000_000,
    ...overrides,
  }
}

const mod = () => require(decodeURIComponent(new URL('../.v2-test/targets/cloud-accounts.js', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1'))

test('R4a: an empty refreshToken on re-import keeps the stored one', () => {
  const box = sandbox()
  try {
    const vault = mod()
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    vault.upsertAccount(account('openid-a', { refreshToken: '' }), options)
    const record = vault.readCloudAccounts(options).accounts.find((item) => item.openid === 'openid-a')
    assert.equal(record.refreshToken, 'good-refresh-token', 'a blank capture must not erase a working refresh token')
  } finally {
    box.dispose()
  }
})

test('R4b: a live capture with no expiry keeps the stored expiry', () => {
  const box = sandbox()
  try {
    const vault = mod()
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    vault.upsertAccount(account('openid-a', { expiresAt: 0, refreshToken: '' }), options)
    const record = vault.readCloudAccounts(options).accounts.find((item) => item.openid === 'openid-a')
    assert.equal(record.expiresAt, 1_900_000_000, 'expiresAt 0 means "unknown", not "expired at the epoch"')
  } finally {
    box.dispose()
  }
})

test('R4c: a non-empty live token still wins — this is a merge, not a freeze', () => {
  const box = sandbox()
  try {
    const vault = mod()
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    vault.upsertAccount(account('openid-a', { accessToken: 'newer-token', refreshToken: 'newer-refresh' }), options)
    const record = vault.readCloudAccounts(options).accounts.find((item) => item.openid === 'openid-a')
    assert.equal(record.accessToken, 'newer-token')
    assert.equal(record.refreshToken, 'newer-refresh')
  } finally {
    box.dispose()
  }
})

test('R4d: importing a brand-new account keeps the empty values as given', () => {
  const box = sandbox()
  try {
    const vault = mod()
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-b', { refreshToken: '', expiresAt: 0 }), options)
    const record = vault.readCloudAccounts(options).accounts.find((item) => item.openid === 'openid-b')
    assert.equal(record.refreshToken, '')
    assert.equal(record.expiresAt, 0)
  } finally {
    box.dispose()
  }
})
