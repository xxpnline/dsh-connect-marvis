/**
 * R42 red test: a lock whose owner is provably gone must not cost the writer a timeout.
 *
 * All three locks in this plugin — the async state lock (`withStateLock`), the sync one
 * (`withStateLockSync`), and the credential vault's own (`withVaultLock`) — reclaim a lock only
 * when **both** conditions hold: the mtime is older than the staleness window, and the pid in the
 * body answers ESRCH.
 *
 * The second condition is the one that carries the proof. The first is a *budget* that is longer
 * than every waiter's own timeout:
 *
 * | lock        | waiter gives up | age before reclaim |
 * |-------------|-----------------|--------------------|
 * | vault       | 4 s             | 20 s               |
 * | state       | 5 s             | 30 s               |
 *
 * So after a process is killed inside the section — a force-quit, an updater replacing the app, a
 * debugger stop — the pid in the lock is gone immediately, but for the next 20–30 seconds every
 * writer in the surviving processes throws `MARVIS_STATE_LOCK_TIMEOUT`. The turn that needed a
 * budget check is refused, and the renewal that just succeeded is not written back to the vault
 * (that path swallows the error on purpose). Measured on this machine: a planted dead-pid lock
 * made `renameAccount` fail after 4.0 s and `checkBudgetFile` fail after 5.0 s.
 *
 * The age test still has a job — a lock whose body cannot be read has no pid, so it cannot be
 * proven abandoned and must be waited out. That is R34c, kept as a regression below.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { CODES } from '../.v2-test/targets/errors.js'
import { cloudAccountsPath, renameAccount, upsertAccount } from '../.v2-test/targets/cloud-accounts.js'
import { reclaimLock } from '../.v2-test/targets/state-store.js'
import { checkBudgetFile } from '../.v2-test/targets/usage.js'

/** A pid that cannot be running: beyond any plausible PID_MAX, and never ours. */
const DEAD_PID = 0x7ffffff0

function sandbox(prefix) {
  const home = mkdtempSync(join(tmpdir(), `marvis-r42-${prefix}-`))
  const env = { MARVIS_STATE_DIR: join(home, 'state') }
  const options = { home, env }
  mkdirSync(env.MARVIS_STATE_DIR, { recursive: true })
  return { home, env, options, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function seedAccount(box) {
  upsertAccount(
    {
      openid: 'openid-r42-primary',
      label: 'r42',
      loginType: 'QC',
      accessToken: 'token-abcdefghijklmnop',
      refreshToken: 'refresh-abcdefghijklmnop',
      guid: 'guid-r42',
      expiresAt: Math.floor(Date.now() / 1000) + 86_400,
      savedAt: Math.floor(Date.now() / 1000),
    },
    box.options,
  )
}

/** Plant a lock that is *fresh* (mtime now) but whose body names `pid`. */
function plantFreshLock(lockPath, body) {
  writeFileSync(lockPath, typeof body === 'string' ? body : JSON.stringify(body), { encoding: 'utf8', mode: 0o600 })
}

/** Start a process that stays alive long enough to hold a lock, and return it. */
function liveChild() {
  return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' })
}

/** Run `fn` and answer how long it took, in milliseconds. */
async function timed(fn) {
  const started = Date.now()
  const value = await fn()
  return { value, ms: Date.now() - started }
}

test('R42a: a fresh vault lock owned by a dead pid is reclaimed at once, not after the stale window', async () => {
  const box = sandbox('vault-dead')
  try {
    seedAccount(box)
    const lock = `${cloudAccountsPath(box.options)}.lock`
    plantFreshLock(lock, { pid: DEAD_PID, at: Date.now() })
    const { ms } = await timed(async () => renameAccount('openid-r42-primary', 'r42 renamed', box.options))
    assert.ok(ms < 3_000, `a provably dead holder must not cost the writer its whole budget (waited ${ms}ms)`)
  } finally {
    box.dispose()
  }
})

test('R42b: a fresh state lock owned by a dead pid is reclaimed at once too', async () => {
  const box = sandbox('state-dead')
  try {
    const lock = join(box.env.MARVIS_STATE_DIR, 'usage.json.lock')
    mkdirSync(dirname(lock), { recursive: true })
    plantFreshLock(lock, { pid: DEAD_PID, at: Date.now(), token: 'planted' })
    const config = { budgetEnabled: true, budgetDailyTokens: 1_000_000, budgetFailClosed: true }
    const { value, ms } = await timed(async () => checkBudgetFile({ home: box.home, config, env: box.env, now: Date.now() }))
    assert.equal(value.ok, true)
    assert.ok(ms < 3_000, `the budget gate must not refuse a turn because a dead process left a lock (waited ${ms}ms)`)
  } finally {
    box.dispose()
  }
})

test('R42c: a fresh vault lock held by a live process is still not stolen', async () => {
  const box = sandbox('vault-live')
  const child = liveChild()
  try {
    seedAccount(box)
    const lock = `${cloudAccountsPath(box.options)}.lock`
    plantFreshLock(lock, { pid: child.pid, at: Date.now() })
    assert.throws(
      () => renameAccount('openid-r42-primary', 'stolen', box.options),
      (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
      'liveness is proof of absence, not of presence: a live holder keeps its lock',
    )
  } finally {
    child.kill()
    box.dispose()
  }
})

test('R42d: a fresh vault lock with an unreadable body is still waited out', async () => {
  const box = sandbox('vault-blank')
  try {
    seedAccount(box)
    const lock = `${cloudAccountsPath(box.options)}.lock`
    plantFreshLock(lock, '')
    const old = new Date(Date.now() - 120_000)
    utimesSync(lock, old, old)
    assert.throws(
      () => renameAccount('openid-r42-primary', 'stolen', box.options),
      (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
      'no pid means no proof, and no proof means wait',
    )
  } finally {
    box.dispose()
  }
})

test('R42e: a fresh state lock held by a live process is still not stolen', async () => {
  const box = sandbox('state-live')
  const child = liveChild()
  try {
    const lock = join(box.env.MARVIS_STATE_DIR, 'usage.json.lock')
    mkdirSync(dirname(lock), { recursive: true })
    plantFreshLock(lock, { pid: child.pid, at: Date.now(), token: 'planted' })
    const config = { budgetEnabled: true, budgetDailyTokens: 1_000_000, budgetFailClosed: true }
    await assert.rejects(
      () => checkBudgetFile({ home: box.home, config, env: box.env, now: Date.now() }),
      (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
    )
  } finally {
    child.kill()
    box.dispose()
  }
})

/**
 * R42f: the vault and the state lock share one reclaim implementation.
 *
 * v1.24.31 deleted the byte-for-byte copy that lived in `cloud-accounts.ts`. R42 is what that
 * duplication cost: a rule written twice gets fixed once, and the third call site kept waiting
 * twenty seconds. This test pins the primitive the vault imports, so a later change has to reach
 * every caller through the same function.
 */
test('R42f: the shared reclaim releases a dead holder and never a live one', () => {
  const box = sandbox('r42f')
  try {
    const lock = join(box.env.MARVIS_STATE_DIR, 'shared-reclaim.lock')

    plantFreshLock(lock, { pid: DEAD_PID, at: Date.now(), token: 'dead' })
    assert.equal(reclaimLock(lock), true, 'a dead holder is reclaimed')
    assert.equal(existsSync(lock), false, 'the lock file is gone after reclaim')

    plantFreshLock(lock, { pid: process.pid, at: Date.now(), token: 'live' })
    assert.equal(reclaimLock(lock), false, 'a live holder keeps its lock')
    assert.equal(existsSync(lock), true, 'the lock file survives a refused reclaim')

    writeFileSync(lock, 'not json at all')
    assert.equal(reclaimLock(lock), false, 'an unreadable body is never reclaimed')

    rmSync(lock, { force: true })
    assert.equal(reclaimLock(lock), true, 'a missing lock is treated as already released')
  } finally {
    box.dispose()
  }
})
