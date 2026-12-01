/**
 * R6 red test: the vault file is readable by anyone who can reach the folder.
 *
 * Windows is where this plugin actually runs, and on Windows `chmodSync(file, 0o600)` does
 * nothing: `writeState`/`writeCloudAccounts` both call it inside a `try {} catch {}` "best
 * effort" block, so a fresh `cloud-accounts.json` inherits the ACL of its parent directory.
 * Under `%USERPROFILE%\.dsh` that is usually fine — but `MARVIS_STATE_DIR` exists precisely so
 * users can put state on another drive or a shared dev folder, and then the file that holds
 * eight live access tokens and eight refresh tokens is readable by every local account.
 *
 * The plugin cannot replace the ACL of a user-chosen directory. What it *can* do is refuse to
 * stay silent about it: `summarizeFile()` (the diagnostics projection) must be able to report
 * the vault's real exposure, and the console must be able to say "this file is readable by
 * other users" instead of showing eight green rows.
 *
 * This round lands the *observable* half: a projection that reports the mode the file actually
 * has, whether it is wider than owner-only, and whether the platform even honours the bit.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, chmodSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const target = (name) => decodeURIComponent(new URL(`../.v2-test/targets/${name}.js`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r6-'))
  return { home, env: { MARVIS_STATE_DIR: join(home, 'state') }, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function account(openid) {
  return {
    openid,
    label: 'acct',
    loginType: 'QC',
    accessToken: `token-${openid}`,
    refreshToken: `refresh-${openid}`,
    guid: 'guid-1',
    expiresAt: 1_900_000_000,
    savedAt: 1_700_000_000_000,
  }
}

test('R6a: the exposure report names the real mode and never the token', () => {
  const box = sandbox()
  try {
    const vault = require(target('cloud-accounts'))
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    const report = vault.vaultExposure(options)
    assert.equal(report.exists, true)
    assert.equal(typeof report.mode, 'string', 'mode is a string like "600" so the JSON stays stable')
    // `ownerOnly` answers "is this file owner-only AND does that mean anything here". On Windows
    // the bit is recorded but not enforced, so the honest answer is false — claiming true would
    // be exactly the green tick this round is about removing.
    assert.equal(report.ownerOnly, report.enforced && !report.wider)
    // Windows synthesises the mode from the read-only attribute, so the bits are reported but
    // flagged unmeasured — the console must not print a confident green tick there.
    assert.equal(report.note, report.enforced ? 'ok' : 'unmeasured')
    // The whole point of the projection is that it is safe to print.
    const json = JSON.stringify(report)
    assert.equal(json.includes('token-openid-a'), false, 'the report must not echo a token')
    assert.equal(json.includes('refresh-openid-a'), false)
    assert.equal(json.includes('openid-a'), false, 'not even the openid')
  } finally {
    box.dispose()
  }
})

test('R6b: a world-readable vault is reported as wider-than-owner', () => {
  if (process.platform === 'win32') return // chmod is a no-op there; covered by R6c instead
  const box = sandbox()
  try {
    const vault = require(target('cloud-accounts'))
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    const file = join(box.state, 'cloud-accounts.json')
    chmodSync(file, 0o644)
    const report = vault.vaultExposure(options)
    assert.equal(report.mode, '644')
    assert.equal(report.ownerOnly, false)
    assert.equal(report.wider, true)
    assert.equal(report.note, 'wider-than-owner')
  } finally {
    box.dispose()
  }
})

test('R6c: on a platform that ignores the bit, the report says so instead of pretending', () => {
  const box = sandbox()
  try {
    const vault = require(target('cloud-accounts'))
    const options = { home: box.home, env: { MARVIS_STATE_DIR: box.state } }
    vault.upsertAccount(account('openid-a'), options)
    const report = vault.vaultExposure(options)
    assert.equal(typeof report.enforced, 'boolean')
    if (process.platform === 'win32') {
      // The write path asks for 0600 and Windows accepts the call while ignoring it. The report
      // must not claim the bits mean anything there.
      assert.equal(report.enforced, false)
    }
  } finally {
    box.dispose()
  }
})

test('R6d: a missing vault is reported as absent, not as an error', () => {
  const box = sandbox()
  try {
    const vault = require(target('cloud-accounts'))
    const report = vault.vaultExposure({ home: box.home, env: { MARVIS_STATE_DIR: box.state } })
    assert.equal(report.exists, false)
    assert.equal(report.mode, '')
    assert.equal(report.wider, false)
    assert.equal(report.note, 'unmeasured')
  } finally {
    box.dispose()
  }
})
