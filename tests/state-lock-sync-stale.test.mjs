/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.14 R25 — the synchronous lock reclaims a holder that is still alive.
 *
 * The async `withStateLock` learned this the hard way in an earlier round: an mtime older than
 * `staleMs` is *necessary but not sufficient*. A critical section can legitimately outlive the
 * deadline — an fsync on a busy Windows machine, a large usage file, a process paused by the
 * debugger — and reclaiming such a lock hands the section to a second writer while the first is
 * still inside. That produced 19 of 20 increments lost, and the fix was to require
 * `holderIsGone(pid) === true` before reclaiming.
 *
 * The synchronous lock — the one the credential vault and the bench table use — never got that
 * fix. `reclaimSync` decides purely on `Date.now() - stat.mtimeMs > staleMs`. So every write that
 * goes through the sync path can still steal a live lock, and the two writers are the two that
 * matter most: the vault holds tokens, the bench table holds the cooldowns that keep a blocked
 * account from being retried.
 *
 * This is the same defect the async path already fixed, in the path that handles secrets.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { withStateLockSync } from '../.v2-test/targets/state-store.js'

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-sync-lock-'))
  return { dir, lock: join(dir, 'vault.json.lock'), dispose: () => rmSync(dir, { recursive: true, force: true }) }
}

/** Write a lock file that looks old but whose holder (this process) is provably alive. */
function writeOldLiveLock(lockPath, ageMs = 120_000) {
  const at = Date.now() - ageMs
  writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at, token: 'held-by-a-live-process' }))
  const seconds = at / 1000
  utimesSync(lockPath, seconds, seconds)
}

test('R25a: a lock whose holder is alive but slow is not stolen', () => {
  const box = sandbox()
  try {
    writeOldLiveLock(box.lock)
    let entered = false
    assert.throws(
      () => withStateLockSync(box.lock, () => { entered = true; return 'inside' }, { timeoutMs: 250, pollMs: 10 }),
      /STATE_LOCK_TIMEOUT|lock/i,
      'a live holder must not be overrun just because its mtime is old',
    )
    assert.equal(entered, false, 'the critical section must not have been entered')
  } finally {
    box.dispose()
  }
})

test('R25b: a lock whose holder is provably gone is still reclaimed', () => {
  const box = sandbox()
  try {
    // A pid that cannot be running: pick one far above any plausible live pid and also verify it
    // is not our own. Windows allows large pids; the point is only that `kill(pid, 0)` says ESRCH.
    const deadPid = 0x7ffffff0
    const at = Date.now() - 120_000
    writeFileSync(box.lock, JSON.stringify({ pid: deadPid, at, token: 'dead' }))
    const seconds = at / 1000
    utimesSync(box.lock, seconds, seconds)
    const value = withStateLockSync(box.lock, () => 'reclaimed', { timeoutMs: 500, pollMs: 10 })
    assert.equal(value, 'reclaimed')
  } finally {
    box.dispose()
  }
})

test('R25c: a fresh lock is never reclaimed, live pid or not', () => {
  const box = sandbox()
  try {
    writeFileSync(box.lock, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'fresh' }))
    let entered = false
    assert.throws(
      () => withStateLockSync(box.lock, () => { entered = true }, { timeoutMs: 200, pollMs: 10 }),
      /STATE_LOCK_TIMEOUT|lock/i,
    )
    assert.equal(entered, false)
  } finally {
    box.dispose()
  }
})

test('R25d: an unreadable lock is treated as live, not as reclaimable', () => {
  const box = sandbox()
  try {
    // No pid we can trust -> the reclaim must not guess. This is the same rule the async path
    // documents: "an unreadable or reused pid is not proof, so it waits".
    const at = Date.now() - 120_000
    writeFileSync(box.lock, 'not json at all')
    const seconds = at / 1000
    utimesSync(box.lock, seconds, seconds)
    let entered = false
    assert.throws(
      () => withStateLockSync(box.lock, () => { entered = true }, { timeoutMs: 200, pollMs: 10 }),
      /STATE_LOCK_TIMEOUT|lock/i,
    )
    assert.equal(entered, false)
  } finally {
    box.dispose()
  }
})
