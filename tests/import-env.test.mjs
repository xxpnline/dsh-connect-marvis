/**
 * R32 — importing the live account ignores the environment it was told to use.
 *
 * `importLiveAccount(options)` accepts `{ home, env }` like every other vault mutator, and the
 * HTTP route hands it the request context. But it calls `readCredentials()` with no arguments, so
 * `defaultCookieDb()` reads `process.env` instead of `options.env`. On a portable profile, a
 * second Windows account, or a test that deliberately points APPDATA somewhere else, the import
 * silently reads the machine's real cookie jar — the one thing the caller was trying to avoid.
 *
 * It also means the path cannot be tested without touching the real profile, which is why nothing
 * caught this: the only way to reach it was to run it for real.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { importLiveAccount, readCloudAccounts } from '../.v2-test/targets/cloud-accounts.js'
import { defaultCookieDb } from '../.v2-test/targets/cloud-credentials.js'

function makeHome() {
  return mkdtempSync(join(tmpdir(), 'marvis-import-env-'))
}

/** Write a Chromium-shaped cookie jar holding one Marvis session. */
function writeJar(dbPath, values) {
  mkdirSync(join(dbPath, '..'), { recursive: true })
  const db = new DatabaseSync(dbPath)
  try {
    db.exec('CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT)')
    const insert = db.prepare('INSERT INTO cookies (host_key, name, value, encrypted_value, path) VALUES (?, ?, ?, ?, ?)')
    for (const [name, value] of Object.entries(values)) insert.run('.qq.com', name, value, null, '/')
  } finally {
    db.close()
  }
}

test('R32a: the cookie db path follows APPDATA from the supplied env, not process.env', () => {
  const roaming = mkdtempSync(join(tmpdir(), 'marvis-roaming-'))
  const expected = join(roaming, 'Tencent', 'Marvis', 'electron_data', 'Network', 'Cookies')
  assert.equal(defaultCookieDb({ APPDATA: roaming }), expected)
})

test('R32b: importLiveAccount reads the jar named by options.env', () => {
  const roaming = mkdtempSync(join(tmpdir(), 'marvis-roaming-'))
  const dbPath = join(roaming, 'Tencent', 'Marvis', 'electron_data', 'Network', 'Cookies')
  writeJar(dbPath, {
    accesstoken: 'token-from-the-imported-jar',
    openid: 'openid-from-options-env',
    guid: 'guid-from-options-env',
    nickname: 'fixture user',
    access_token_expire_time: '4102444800',
  })
  const home = makeHome()
  const view = importLiveAccount({ home, env: { APPDATA: roaming }, now: () => 1_800_000_000_000 })
  assert.equal(view.openid, 'openid-from-options-env')
  const state = readCloudAccounts({ home, env: {} })
  assert.equal(state.accounts.length, 1)
  assert.equal(state.accounts[0]?.openid, 'openid-from-options-env')
})

test('R32c: an env with no jar fails closed instead of falling back to the real profile', () => {
  const roaming = mkdtempSync(join(tmpdir(), 'marvis-roaming-empty-'))
  const home = makeHome()
  assert.throws(
    () => importLiveAccount({ home, env: { APPDATA: roaming }, now: () => 1_800_000_000_000 }),
    (error) => error && error.code === 'MARVIS_AUTH',
  )
})
