/**
 * R3 red test: the credential vault must not lose a write when two processes touch it.
 *
 * `cloud-accounts.json` holds access and refresh tokens in clear text, so it is the one state
 * file whose content absolutely must survive. Every mutator (`upsertAccount`, `selectAccount`,
 * `removeAccount`, `updateAccountTokens`) is a bare read-modify-write with no lock, and the
 * staging name is `${file}.tmp-${pid}` — identical for every writer inside one process.
 *
 * Two DSH instances sharing a state dir is not hypothetical: the desktop profile and a dev
 * profile both land in the same `marvis/` directory unless `MARVIS_STATE_DIR` is overridden, and
 * the renewal loop persists tokens in the background while the console edits accounts. The
 * interleaving below is a real one: A reads, B reads, A writes, B writes — A's account is gone
 * and nobody gets an error.
 *
 * The children are coordinated with barrier files rather than a sleep, so the lost update is
 * deterministic instead of 1-in-100 flaky.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const VAULT = 'cloud-accounts.json'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r3-'))
  const state = join(home, 'state')
  return { home, state, env: { MARVIS_STATE_DIR: state }, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function account(openid, tail) {
  return {
    openid,
    label: `acct ${tail}`,
    loginType: 'QC',
    accessToken: `token-${tail}`,
    refreshToken: `refresh-${tail}`,
    guid: `guid-${tail}`,
    expiresAt: 1_800_000_000,
    savedAt: 1_700_000_000_000,
  }
}

const targetModule = () => decodeURIComponent(new URL('../.v2-test/targets/cloud-accounts.js', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

/**
 * A child that opens the vault, announces readiness, waits for the common go-file, then writes.
 * The read happens before the barrier so both children hold the same snapshot.
 */
const WRITER = `
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { upsertAccount, readCloudAccounts } = require(process.env.VAULT_MODULE)
const [box, go, openid, tail] = process.argv.slice(2)
const paths = { home: box, env: { MARVIS_STATE_DIR: box + '/state' } }
readCloudAccounts(paths)
writeFileSync(box + '/ready-' + process.pid, 'ready')
const sleeper = new Int32Array(new SharedArrayBuffer(4))
while (!existsSync(go)) Atomics.wait(sleeper, 0, 0, 5)
upsertAccount({
  openid, label: 'acct ' + tail, loginType: 'QC',
  accessToken: 'token-' + tail, refreshToken: 'refresh-' + tail,
  guid: 'guid-' + tail, expiresAt: 1800000000, savedAt: 1700000000000,
}, paths)
writeFileSync(box + '/done-' + process.pid, readFileSync(process.env.VAULT_MODULE, 'utf8').length.toString())
`

function runWriter(script, box, go, openid, tail) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, box.home, go, openid, tail], {
      env: { ...process.env, VAULT_MODULE: targetModule() },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`writer ${tail} exited ${code}: ${stderr}`))))
  })
}

test('R3a: two processes inserting different accounts keep both', async () => {
  const box = sandbox()
  try {
    const script = join(box.home, 'writer.cjs')
    writeFileSync(script, WRITER)
    const go = join(box.home, 'go')
    const doneA = join(box.home, 'ready-A')
    const doneB = join(box.home, 'ready-B')
    const pending = [
      runWriter(script, box, go, 'openid-a', 'aaaa'),
      runWriter(script, box, go, 'openid-b', 'bbbb'),
    ]
    const deadline = Date.now() + 15_000
    let readies = 0
    while (Date.now() < deadline && readies < 2) {
      readies = readdirSync(box.home).filter((name) => name.startsWith('ready-')).length
      if (readies < 2) await new Promise((r) => setTimeout(r, 10))
    }
    assert.equal(readies, 2, 'both writers announced readiness')
    writeFileSync(go, 'go')
    await Promise.all(pending)

    const file = join(box.state, VAULT)
    assert.ok(existsSync(file), 'vault was never written')
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual(
      parsed.accounts.map((item) => item.openid).sort(),
      ['openid-a', 'openid-b'],
      'both writers must be represented',
    )
  } finally {
    box.dispose()
  }
})

test('R3b: no staging file outlives a successful write', () => {
  const box = sandbox()
  try {
    const loaded = require(targetModule())
    loaded.upsertAccount(account('openid-a', 'aaaa'), { home: box.home, env: { MARVIS_STATE_DIR: box.state } })
    const names = readdirSync(box.state)
    assert.equal(names.filter((name) => name.includes('.tmp-')).length, 0, `staging leaked: ${names.join(',')}`)
    assert.ok(names.includes(VAULT))
  } finally {
    box.dispose()
  }
})

test('R3c: the vault keeps owner-only permissions where the platform honours them', () => {
  const box = sandbox()
  try {
    const loaded = require(targetModule())
    loaded.upsertAccount(account('openid-a', 'aaaa'), { home: box.home, env: { MARVIS_STATE_DIR: box.state } })
    const file = join(box.state, VAULT)
    assert.ok(readFileSync(file, 'utf8').includes('token-aaaa'), 'sanity: the token really is in the file')
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  } finally {
    box.dispose()
  }
})
