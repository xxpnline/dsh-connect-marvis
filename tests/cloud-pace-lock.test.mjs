/**
 * R2 red test: a pacing gate that cannot read its state file must not fail the turn.
 *
 * `cloud-pace.json` is updated inside `withStateLock`. A lock left behind by a killed process
 * (or by a second instance of DSH) is not reclaimable until `LOCK_STALE_MS` (30 s) has passed,
 * and acquisition gives up after `LOCK_TIMEOUT_MS` (5 s). Before this fix that error travelled
 * out of `CloudPacer.acquire`, through `CloudAdapter`, and ended the turn with
 * `MARVIS_STATE_LOCK_TIMEOUT` — a *rate-limiting* mechanism taking the whole conversation down.
 *
 * The right failure direction for a guard like this is open: pacing is an optimisation on top of
 * a request that would otherwise work. Losing the file costs at most one early request. Blocking
 * costs the user every request until an unrelated lock ages out.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { CloudPacer, PaceAborted, createCloudPaceStore } from '../.v2-test/targets/cloud-pace.js'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r2c-'))
  return { home, env: { MARVIS_STATE_DIR: join(home, 'state') }, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

/** A lock whose mtime is fresh and whose owner pid is this very process: holdable, not stale. */
function holdLock(storePath) {
  mkdirSync(dirname(storePath), { recursive: true })
  const lock = `${storePath}.lock`
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'held-by-test' }), { encoding: 'utf8', mode: 0o600 })
  return lock
}

test('R2c: an unacquirable state lock degrades to in-memory pacing instead of failing', async () => {
  const box = sandbox()
  try {
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    holdLock(store.path)
    const pacer = new CloudPacer({ home: box.home, env: box.env, store })
    const started = Date.now()
    const slot = await pacer.acquire()
    const elapsed = Date.now() - started
    assert.equal(typeof slot, 'number', 'the slot id is a number')
    assert.ok(elapsed < 6_000, `acquire must not sit out the 5 s lock timeout, took ${elapsed}ms`)
  } finally {
    box.dispose()
  }
})

test('R2d: the in-memory fallback still spaces two callers apart', async () => {
  const box = sandbox()
  try {
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    holdLock(store.path)
    const pacer = new CloudPacer({ home: box.home, env: box.env, store, config: { paceMinIntervalMs: 300, paceJitterMs: 0 } })
    const stamps = []
    await Promise.all([
      pacer.acquire().then(async (id) => { await pacer.settle(id); stamps.push(Date.now()) }),
      pacer.acquire().then(async (id) => { await pacer.settle(id); stamps.push(Date.now()) }),
    ])
    const gap = Math.abs(stamps[1] - stamps[0])
    assert.ok(gap >= 250, `fallback gap ${gap}ms`)
  } finally {
    box.dispose()
  }
})

test('R2e: abort still wins inside the fallback path', async () => {
  const box = sandbox()
  try {
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    holdLock(store.path)
    const pacer = new CloudPacer({ home: box.home, env: box.env, store, config: { paceMinIntervalMs: 5_000, paceJitterMs: 0 } })
    await pacer.acquire()
    const controller = new AbortController()
    const pending = pacer.acquire(controller.signal)
    setTimeout(() => controller.abort(), 200)
    await assert.rejects(pending, (err) => err instanceof PaceAborted)
  } finally {
    box.dispose()
  }
})

test('R2f: a stale lock left by a dead process is reclaimed quickly', async () => {
  const box = sandbox()
  try {
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    mkdirSync(dirname(store.path), { recursive: true })
    const lock = `${store.path}.lock`
    writeFileSync(lock, JSON.stringify({ pid: 999_999, at: 1 }), { encoding: 'utf8', mode: 0o600 })
    const old = new Date(Date.now() - 120_000)
    utimesSync(lock, old, old)
    const started = Date.now()
    await store.update((current) => ({ state: current, result: null }))
    const elapsed = Date.now() - started
    assert.ok(elapsed < 5_000, `stale lock cost ${elapsed}ms`)
  } finally {
    box.dispose()
  }
})
