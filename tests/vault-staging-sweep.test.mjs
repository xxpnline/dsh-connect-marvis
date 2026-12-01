/**
 * R35 red test: crashed vault writes must not leave token-bearing staging files behind.
 *
 * `writeCloudAccounts` stages into `cloud-accounts.json.tmp-<pid>-<hex>` and renames it into
 * place. If the process dies between the write and the rename, the staging file stays — and it
 * is a byte-for-byte copy of every access and refresh token, in a directory the user picked.
 *
 * `discardStaging()` exists for exactly this, and has never matched since v1.24.1 R3 changed the
 * staging name to carry random bytes (it still looks for `.tmp-<pid>`, the pre-R3 shape). It is
 * also never called, so even the wrong-shaped leftovers it would have found are still there.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { cloudAccountsPath, discardStaging, upsertAccount } from '../.v2-test/targets/cloud-accounts.js'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r35-'))
  const env = { MARVIS_STATE_DIR: join(home, 'state') }
  const options = { home, env }
  const file = cloudAccountsPath(options)
  mkdirSync(dirname(file), { recursive: true })
  return { home, env, options, file, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function leftovers(file) {
  const dir = dirname(file)
  const base = file.slice(dir.length + 1)
  return readdirSync(dir).filter((name) => name.startsWith(`${base}.tmp-`))
}

test('R35a: a staging file from a dead writer is swept', () => {
  const box = sandbox()
  try {
    upsertAccount(
      {
        openid: 'openid-r35',
        label: 'r35',
        loginType: 'QC',
        accessToken: 'token-abcdefghijklmnop',
        refreshToken: 'refresh-abcdefghijklmnop',
        guid: 'guid-r35',
        expiresAt: Math.floor(Date.now() / 1000) + 86_400,
        savedAt: Math.floor(Date.now() / 1000),
      },
      box.options,
    )
    // The shape a crashed writer leaves: current naming, a pid that is not running any more.
    const dead = join(dirname(box.file), `${box.file.slice(dirname(box.file).length + 1)}.tmp-2147483646-deadbeef`)
    writeFileSync(dead, JSON.stringify({ version: 1, active: null, accounts: [{ accessToken: 'leaked-token' }] }), { encoding: 'utf8', mode: 0o600 })
    assert.equal(leftovers(box.file).length, 1, 'the fixture is in place')

    discardStaging(box.options)

    assert.equal(leftovers(box.file).length, 0, 'a token-bearing staging file must not survive')
    assert.equal(existsSync(dead), false)
  } finally {
    box.dispose()
  }
})

test('R35b: a staging file of a *live* writer is left alone', () => {
  const box = sandbox()
  try {
    upsertAccount(
      {
        openid: 'openid-r35b',
        label: 'r35b',
        loginType: 'QC',
        accessToken: 'token-abcdefghijklmnop',
        refreshToken: 'refresh-abcdefghijklmnop',
        guid: 'guid-r35b',
        expiresAt: Math.floor(Date.now() / 1000) + 86_400,
        savedAt: Math.floor(Date.now() / 1000),
      },
      box.options,
    )
    // Our own pid: this is a write in flight right now, not debris.
    const mine = `${box.file}.tmp-${process.pid}-cafebabe`
    writeFileSync(mine, '{}', { encoding: 'utf8', mode: 0o600 })

    discardStaging(box.options)

    assert.equal(existsSync(mine), true, 'another writer inside this process may still be staging')
  } finally {
    box.dispose()
  }
})

test('R35c: the sweep does not touch files that merely share the directory', () => {
  const box = sandbox()
  try {
    const neighbour = join(dirname(box.file), 'cloud-pool.json')
    writeFileSync(neighbour, '{"version":1,"benched":{}}', { encoding: 'utf8', mode: 0o600 })
    const stray = join(dirname(box.file), 'cloud-accounts.json.bak')
    writeFileSync(stray, '{}', { encoding: 'utf8', mode: 0o600 })

    discardStaging(box.options)

    assert.equal(existsSync(neighbour), true, 'other state files are not staging files')
    assert.equal(existsSync(stray), true, 'only the `.tmp-` shape is debris')
  } finally {
    box.dispose()
  }
})

test('R35d: a successful write leaves no staging file of its own', () => {
  const box = sandbox()
  try {
    upsertAccount(
      {
        openid: 'openid-r35d',
        label: 'r35d',
        loginType: 'QC',
        accessToken: 'token-abcdefghijklmnop',
        refreshToken: 'refresh-abcdefghijklmnop',
        guid: 'guid-r35d',
        expiresAt: Math.floor(Date.now() / 1000) + 86_400,
        savedAt: Math.floor(Date.now() / 1000),
      },
      box.options,
    )
    assert.equal(leftovers(box.file).length, 0, 'the rename consumed the staging file')
  } finally {
    box.dispose()
  }
})
