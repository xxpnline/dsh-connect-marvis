/**
 * R34 red test: the vault lock must not steal from a holder that is still alive.
 *
 * R25 taught the *shared* state lock (`withStateLockSync` in `state-store.ts`) that "old mtime"
 * is a necessary but not a sufficient condition for reclaiming a lock: you also have to prove
 * the owner is gone. Without that, a writer that is merely slow — a suspended process, a
 * checkpointed container, a laptop waking from sleep with the clock jumped — has its lock taken
 * out from under it, and two writers then interleave on `cloud-accounts.json`.
 *
 * The vault has its **own** lock (v1.24.1 R3, `withVaultLock` in `cloud-accounts.ts`), written
 * before R25 existed. It still reclaims on age alone, after 20 seconds. Everything R25 fixed is
 * therefore still broken on the one file that holds every token.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { CODES } from '../.v2-test/targets/errors.js'
import { cloudAccountsPath, readCloudAccounts, renameAccount, upsertAccount } from '../.v2-test/targets/cloud-accounts.js'

/** A pid that cannot be running: beyond any plausible PID_MAX, and never ours. */
const DEAD_PID = 0x7ffffff0

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r34-'))
  const env = { MARVIS_STATE_DIR: join(home, 'state') }
  const options = { home, env }
  const file = cloudAccountsPath(options)
  mkdirSync(dirname(file), { recursive: true })
  return { home, env, options, file, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function seedAccount(box, openid = 'openid-r34-primary') {
  upsertAccount(
    {
      openid,
      label: 'r34',
      loginType: 'QC',
      accessToken: 'token-abcdefghijklmnop',
      refreshToken: 'refresh-abcdefghijklmnop',
      guid: 'guid-r34',
      expiresAt: Math.floor(Date.now() / 1000) + 86_400,
      savedAt: Math.floor(Date.now() / 1000),
    },
    box.options,
  )
}

/** Plant a lock whose mtime was dragged far enough into the past to look abandoned. */
function plantStaleLock(box, pid) {
  const lock = `${box.file}.lock`
  writeFileSync(lock, JSON.stringify({ pid, at: Date.now() - 120_000 }), { encoding: 'utf8', mode: 0o600 })
  const old = new Date(Date.now() - 120_000)
  utimesSync(lock, old, old)
  return lock
}

test('R34a: a stale-looking lock held by a live process is not stolen', () => {
  const box = sandbox()
  try {
    seedAccount(box)
    // `at` and mtime both say two minutes ago, but the owner is this very process: alive.
    plantStaleLock(box, process.pid)
    const before = statSync(`${box.file}.lock`).mtimeMs
    assert.throws(
      () => renameAccount('openid-r34-primary', 'stolen', box.options),
      (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
      'a live holder must be waited out, not evicted',
    )
    const after = statSync(`${box.file}.lock`).mtimeMs
    assert.equal(after, before, 'the lock file must still be the one the live holder owns')
    // And the vault was not touched behind the holder's back.
    assert.equal(readCloudAccounts(box.options).accounts[0].label, 'r34')
  } finally {
    box.dispose()
  }
})

test('R34b: a stale lock whose owner is provably gone is still reclaimed', () => {
  const box = sandbox()
  try {
    seedAccount(box)
    plantStaleLock(box, DEAD_PID)
    // Otherwise a killed process would block the vault until somebody deleted the file by hand.
    const state = renameAccount('openid-r34-primary', 'recovered', box.options)
    assert.equal(state.accounts[0].label, 'recovered')
  } finally {
    box.dispose()
  }
})

test('R34c: a lock with no readable pid is treated as live, not as garbage', () => {
  const box = sandbox()
  try {
    seedAccount(box)
    const lock = `${box.file}.lock`
    // Damage of the kind a truncated write leaves: empty file, no pid to check.
    writeFileSync(lock, '', { encoding: 'utf8', mode: 0o600 })
    const old = new Date(Date.now() - 120_000)
    utimesSync(lock, old, old)
    assert.throws(
      () => renameAccount('openid-r34-primary', 'stolen', box.options),
      (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
      'an unreadable lock cannot be proven abandoned, so it is not reclaimed',
    )
  } finally {
    box.dispose()
  }
})

test('R34d (superseded by R42a): a fresh lock owned by a dead pid is reclaimed', () => {
  const box = sandbox()
  try {
    seedAccount(box)
    const lock = `${box.file}.lock`
    // v1.24.30 (R42) changed this case. R34 required age *and* liveness, on the theory that the
    // age test protects against a reused pid — but a reused pid answers "alive" and keeps the lock
    // either way, so age only postponed recovery past the 4 s a writer is willing to wait. A dead
    // pid is proof on its own; see `tests/lock-liveness-budget.test.mjs` for the timing assertion.
    writeFileSync(lock, JSON.stringify({ pid: DEAD_PID, at: Date.now() }), { encoding: 'utf8', mode: 0o600 })
    renameAccount('openid-r34-primary', 'taken-over', box.options)
    assert.equal(readCloudAccounts(box.options).accounts[0].label, 'taken-over')
  } finally {
    box.dispose()
  }
})
