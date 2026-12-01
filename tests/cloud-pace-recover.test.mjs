/**
 * R33 red test: the pacing gate must be able to come back from its fallback.
 *
 * v1.24.2 taught `CloudPacer` to degrade to an in-process clock when `cloud-pace.json` cannot
 * be locked (another instance holds it, or a killed process left a lock behind). That direction
 * is right. What it never learned is how to climb back: `#degraded` is set once and never reset,
 * so a transient 750 ms lock timeout permanently removes this process from the shared clock.
 *
 * The consequence is the exact failure the gate exists to prevent. Two DSH windows each pace
 * themselves at "one request per 2 s", which together is one per second — and the drift survives
 * every later call for as long as the process lives. Degrading is a safety valve; a safety valve
 * that never closes is a leak.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { CLOUD_PACE_RECOVER_MS, CloudPacer, createCloudPaceStore } from '../.v2-test/targets/cloud-pace.js'

const T0 = 1_800_000_000_000

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r33-'))
  return {
    home,
    env: { MARVIS_STATE_DIR: join(home, 'state') },
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** A lock owned by this very process: fresh, therefore not reclaimable, therefore a denial. */
function holdLock(storePath) {
  mkdirSync(dirname(storePath), { recursive: true })
  const lock = `${storePath}.lock`
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: T0, token: 'held-by-r33' }), { encoding: 'utf8', mode: 0o600 })
  return lock
}

function paceFile(storePath) {
  if (!existsSync(storePath)) return null
  return JSON.parse(readFileSync(storePath, 'utf8'))
}

/**
 * A clock the pacer advances through its own sleeps, so a forty-second interval costs no time.
 * `sleep` is injected exactly so tests can do this.
 */
function fakeClock(start = T0) {
  const box = { now: start }
  return {
    box,
    clock: () => box.now,
    sleep: async (ms) => {
      box.now += Math.max(0, ms)
    },
  }
}

test('R33a: after the recovery window the gate goes back to the shared file', async () => {
  const box = sandbox()
  try {
    const time = fakeClock()
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    const lock = holdLock(store.path)
    const pacer = new CloudPacer({
      home: box.home,
      env: box.env,
      store,
      clock: time.clock,
      sleep: time.sleep,
      random: () => 0,
      config: { paceMinIntervalMs: 300, paceJitterMs: 0, paceMaxPerMinute: 60 },
    })

    // Inside the window the gate is local by design: no file, no error, a slot all the same.
    const first = await pacer.acquire()
    await pacer.settle(first)
    assert.equal(paceFile(store.path), null, 'the degraded path does not write the shared file')

    // The lock goes away, and enough time passes for the gate to trust the file again.
    unlinkSync(lock)
    time.box.now += CLOUD_PACE_RECOVER_MS + 1
    const second = await pacer.acquire()
    await pacer.settle(second)

    const file = paceFile(store.path)
    assert.ok(file !== null, 'the shared file is being used again')
    assert.equal(file.lastSentAt, time.box.now, 'the send was recorded against the shared clock')
  } finally {
    box.dispose()
  }
})

test('R33b: the private deadline is carried over, so recovery is not a burst', async () => {
  const box = sandbox()
  try {
    const time = fakeClock()
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    const lock = holdLock(store.path)
    // An interval longer than the recovery window: if the private deadline were dropped on the
    // way back, the gate would admit at the moment it re-joined instead of waiting it out.
    const pacer = new CloudPacer({
      home: box.home,
      env: box.env,
      store,
      clock: time.clock,
      sleep: time.sleep,
      random: () => 0,
      config: { paceMinIntervalMs: 40_000, paceJitterMs: 0, paceMaxPerMinute: 60 },
    })

    const first = await pacer.acquire()
    await pacer.settle(first) // private deadline is now T0 + 40s
    unlinkSync(lock)
    time.box.now = T0 + CLOUD_PACE_RECOVER_MS + 1 // re-join attempt happens before that deadline

    const second = await pacer.acquire()
    await pacer.settle(second)

    const file = paceFile(store.path)
    assert.ok(file !== null, 'the file was written')
    assert.equal(file.lastSentAt, T0 + 40_000, `recovery must honour the private deadline, send was at ${file.lastSentAt - T0}ms`)
  } finally {
    box.dispose()
  }
})

test('R33c: inside the window it stays local instead of hammering the lock', async () => {
  const box = sandbox()
  try {
    const time = fakeClock()
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    holdLock(store.path)
    let attempts = 0
    const counting = {
      path: store.path,
      read: () => store.read(),
      update: (mutate) => {
        attempts += 1
        return store.update(mutate)
      },
    }
    const pacer = new CloudPacer({
      home: box.home,
      env: box.env,
      store: counting,
      clock: time.clock,
      sleep: time.sleep,
      random: () => 0,
      config: { paceMinIntervalMs: 100, paceJitterMs: 0, paceMaxPerMinute: 60 },
    })

    const first = await pacer.acquire()
    await pacer.settle(first)
    const afterFirst = attempts
    for (let i = 0; i < 3; i += 1) {
      time.box.now += 500
      const slot = await pacer.acquire()
      await pacer.settle(slot)
    }
    assert.equal(attempts, afterFirst, 'a degraded gate must not retry the lock on every turn')
  } finally {
    box.dispose()
  }
})

test('R33d: a failed recovery waits a full new window before trying again', async () => {
  const box = sandbox()
  try {
    const time = fakeClock()
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    holdLock(store.path)
    let attempts = 0
    const counting = {
      path: store.path,
      read: () => store.read(),
      update: (mutate) => {
        attempts += 1
        return store.update(mutate)
      },
    }
    const pacer = new CloudPacer({
      home: box.home,
      env: box.env,
      store: counting,
      clock: time.clock,
      sleep: time.sleep,
      random: () => 0,
      config: { paceMinIntervalMs: 100, paceJitterMs: 0, paceMaxPerMinute: 60 },
    })

    const first = await pacer.acquire()
    await pacer.settle(first)
    // One recovery attempt after the window, which fails because the lock is still held.
    time.box.now += CLOUD_PACE_RECOVER_MS + 1
    const second = await pacer.acquire()
    await pacer.settle(second)
    const afterRetry = attempts
    // The next turn must wait out a full new window rather than retrying immediately.
    time.box.now += 100
    const third = await pacer.acquire()
    await pacer.settle(third)
    assert.equal(attempts, afterRetry, 'a failed recovery restarts the countdown, it does not remove it')
  } finally {
    box.dispose()
  }
})

test('R33e: the minute bucket survives the trip back, so recovery is not a fresh allowance', async () => {
  const box = sandbox()
  try {
    const time = fakeClock()
    const store = createCloudPaceStore({ home: box.home, env: box.env })
    const lock = holdLock(store.path)
    const pacer = new CloudPacer({
      home: box.home,
      env: box.env,
      store,
      clock: time.clock,
      sleep: time.sleep,
      random: () => 0,
      config: { paceMinIntervalMs: 10, paceJitterMs: 0, paceMaxPerMinute: 5 },
    })

    // Spend the whole allowance while degraded, inside one minute window.
    for (let i = 0; i < 5; i += 1) {
      time.box.now += 20
      const slot = await pacer.acquire()
      await pacer.settle(slot)
    }
    unlinkSync(lock)
    time.box.now = T0 + CLOUD_PACE_RECOVER_MS + 1

    // The file says "zero sent this minute"; the private count says five. Five is what counts.
    let waited = false
    const started = time.box.now
    const slot = await pacer.acquire()
    await pacer.settle(slot)
    waited = time.box.now > started
    assert.ok(waited, 'the re-joined gate must honour the requests already spent this minute')

    const file = paceFile(store.path)
    assert.ok(file !== null, 'the file was written after recovery')
    assert.ok(file.minuteCount >= 1, `the merged bucket was written, got ${file.minuteCount}`)
  } finally {
    box.dispose()
  }
})
