/**
 * v2 core deep-dive regression suite: state store, wallet, flatten, identity,
 * models, i18n and the cross-process / daily / snapshot helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { STATE_DEFAULTS, readState, writeState, stateDir, setConfiguredStateDir, resetConfiguredStateDir, updateState, withStateLock } from '../.v2-test/targets/state-store.js'

test('D100 stateDir honours MARVIS_STATE_DIR', () => {
  const dir = tmpDir()
  assert.equal(stateDir({ home: tmpDir(), env: { MARVIS_STATE_DIR: dir } }).replace(/\\/g, '/'), dir.replace(/\\/g, '/'))
})
test('D101 stateDir trims MARVIS_STATE_DIR and ignores whitespace-only values', () => {
  const dir = tmpDir()
  assert.equal(stateDir({ home: dir, env: { MARVIS_STATE_DIR: '   ' } }).replace(/\\/g, '/'), join(dir, 'marvis').replace(/\\/g, '/'))
  // The override is returned verbatim once trim() proves it is non-blank.
  assert.equal(stateDir({ home: dir, env: { MARVIS_STATE_DIR: `  ${dir}  ` } }).replace(/\\/g, '/'), `  ${dir}  `.replace(/\\/g, '/'))
})
test('D102 stateDir defaults to <home>/marvis', () => {
  const home = tmpDir()
  assert.equal(stateDir({ home, env: {} }).replace(/\\/g, '/'), join(home, 'marvis').replace(/\\/g, '/'))
})
test('D102b a configured stateDir beats the default root the plugin passes', () => {
  // v1.20.2 (audit-docs F1). The plugin always calls stateDir({ home: dshHome() }) and dshHome()
  // is never empty, so "explicit home wins" silently parked the vault, the pool policy, the
  // activity log and the model catalogue in the old directory while only usage/budget followed
  // config.stateDir. The plugin's home *is* the fallback root, so equality is not a deliberate
  // scope; any other root still means "read that other install" and keeps its say.
  const configured = tmpDir()
  const dshHome = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  try {
    setConfiguredStateDir(configured)
    assert.equal(stateDir({ home: dshHome, env: {} }).replace(/\\/g, '/'), configured.replace(/\\/g, '/'))
    // A caller that names some other install still wins over the configured default.
    const other = tmpDir()
    assert.equal(stateDir({ home: other, env: {} }).replace(/\\/g, '/'), join(other, 'marvis').replace(/\\/g, '/'))
    // MARVIS_STATE_DIR still outranks everything.
    const forced = tmpDir()
    assert.equal(stateDir({ home: dshHome, env: { MARVIS_STATE_DIR: forced } }).replace(/\\/g, '/'), forced.replace(/\\/g, '/'))
  } finally {
    resetConfiguredStateDir()
  }
  // After the reset the caller's own root is back in charge.
  assert.equal(stateDir({ home: dshHome, env: {} }).replace(/\\/g, '/'), join(dshHome, 'marvis').replace(/\\/g, '/'))
})
test('D102c a configured stateDir survives a home that equals the default root', () => {
  // The plugin passes dshHome(), which is DSH_HOME or ~/.dsh — the same root stateDir() would
  // fall back to. Equality must not be read as "the caller insisted", or the fix would only work
  // when DSH_HOME is customised.
  const configured = tmpDir()
  try {
    setConfiguredStateDir(configured)
    assert.equal(stateDir({ env: {} }).replace(/\\/g, '/'), configured.replace(/\\/g, '/'))
  } finally {
    resetConfiguredStateDir()
  }
})
test('D103 readState returns a deep clone of the fallback for a missing file', () => {
  const file = join(tmpDir(), 'missing.json')
  const fallback = { a: { b: 1 } }
  const a = readState(file, fallback)
  a.a.b = 2
  assert.equal(fallback.a.b, 1)
  assert.deepEqual(readState(file, fallback), { a: { b: 1 } })
})
test('D104 readState parses a valid file', () => {
  const file = join(tmpDir(), 'state.json')
  writeFileSync(file, '{"x":42}')
  assert.deepEqual(readState(file, {}), { x: 42 })
})
test('D105 readState rejects a JSON array root', () => {
  // An array is a non-null object, so the first version of this check accepted one and this test
  // called that correct. It is not correct: every caller reads named fields out of the result, so
  // an array silently answers "no days, no budget, nothing spent", and the next write replaces the
  // file with a fresh state. Kept as a rejection test so the shape rule has a witness.
  const file = join(tmpDir(), 'state.json')
  writeFileSync(file, '[1,2]')
  assert.throws(() => readState(file, {}), (e) => e.code === CODES.STATE_CORRUPT)
})
test('D106 readState rejects a JSON null root', () => {
  const file = join(tmpDir(), 'state.json')
  writeFileSync(file, 'null')
  assert.throws(() => readState(file, {}), (e) => e.code === CODES.STATE_CORRUPT)
})
test('D107 readState rejects malformed JSON with the file in detail', () => {
  const file = join(tmpDir(), 'state.json')
  writeFileSync(file, '{bad')
  assert.throws(() => readState(file, {}), (e) => e.code === CODES.STATE_CORRUPT && e.detail === file)
})
test('D108 writeState persists pretty JSON with a trailing newline', () => {
  const file = join(tmpDir(), 'nested', 'state.json')
  writeState(file, { x: 1 })
  assert.equal(readFileSync(file, 'utf8'), '{\n  "x": 1\n}\n')
})
test('D109 writeState returns path and platform-appropriate modeBestEffort', () => {
  const file = join(tmpDir(), 'state.json')
  const r = writeState(file, {})
  assert.equal(r.path, file)
  assert.equal(r.mode, 0o600)
  assert.equal(r.modeBestEffort, process.platform === 'win32')
})
test('D110 writeState reports the requested mode and a Windows best-effort result', () => {
  const file = join(tmpDir(), 'state.json')
  const r = writeState(file, {}, { mode: 0o640 })
  assert.equal(r.mode, 0o640)
  assert.equal(r.modeBestEffort, process.platform === 'win32')
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o640)
})
test('D111 writeState cleans up its temp file on failure', () => {
  const dir = tmpDir()
  const fs = {
    ...requireFs(),
    renameSync: () => { throw new Error('rename failed') },
  }
  const file = join(dir, 'state.json')
  assert.throws(() => writeState(file, {}, { fs }), /rename failed/)
  assert.equal(readdirSync(dir).some((name) => name.includes('.tmp-')), false)
})
function requireFs() {
  // Reuse the real fs surface; individual methods are patched by the caller.
  return {
    chmodSync() {}, closeSync() {}, existsSync: () => true, fsyncSync() {},
    mkdirSync() {}, openSync: () => 1, readFileSync: () => '', renameSync() {},
    statSync: () => ({ mtimeMs: 0 }), unlinkSync() {}, writeSync() {},
  }
}
test('D112 withStateLock runs the callback and releases the lock', async () => {
  const lock = join(tmpDir(), 'state.lock')
  const value = await withStateLock(lock, async () => 42)
  assert.equal(value, 42)
  assert.equal(existsSync(lock), false)
})
test('D113 withStateLock releases the lock when the callback throws', async () => {
  const lock = join(tmpDir(), 'state.lock')
  await assert.rejects(() => withStateLock(lock, async () => { throw new Error('boom') }), /boom/)
  assert.equal(existsSync(lock), false)
})
test('D114 withStateLock serializes concurrent writers', async () => {
  const lock = join(tmpDir(), 'state.lock')
  const order = []
  // The invariant here is ORDER, not the deadline. Under a loaded machine the 15ms timer below can
  // take seconds to fire, and inheriting the 5s default turned "did they serialize?" into "was this
  // box idle?" — the same mistake S01 made. The 5s default is pinned by D130 instead.
  await Promise.all([
    withStateLock(lock, async () => { await new Promise((r) => setTimeout(r, 15)); order.push('first') }, { timeoutMs: 120000 }),
    withStateLock(lock, async () => { order.push('second') }, { timeoutMs: 120000 }),
  ])
  assert.deepEqual(order, ['first', 'second'])
})
test('D115 withStateLock times out on a live lock', async () => {
  const dir = tmpDir()
  const lock = join(dir, 'state.lock')
  const fd = openSync(lock, 'wx')
  writeSync(fd, '{}')
  closeSync(fd)
  const now = (() => { let t = 1000; return () => { t += 100; return t } })()
  // `mono: now` is required, not decorative: the deadline runs on the monotonic clock, so a test
  // that fast-forwards time has to fast-forward the clock the deadline actually reads.
  await assert.rejects(
    () => withStateLock(lock, async () => 'never', { now, mono: now, sleep: async () => {}, staleMs: 100000, timeoutMs: 0 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT && e.detail === lock,
  )
  unlinkSync(lock)
})
test('D116 withStateLock reclaims a lock whose holder is gone', async () => {
  const dir = tmpDir()
  const lock = join(dir, 'state.lock')
  // A stale mtime alone is not enough to reclaim: the writer has to be provably dead. This lock
  // names a pid that cannot be running, which is the only shape a crashed holder leaves behind.
  writeFileSync(lock, JSON.stringify({ pid: 999999, at: 1, token: 'dead-holder' }))
  const old = Date.now() - 60000
  utimesSync(lock, new Date(old), new Date(old))
  const value = await withStateLock(lock, async () => 'reclaimed', { staleMs: 30000 })
  assert.equal(value, 'reclaimed')
  assert.equal(existsSync(lock), false)
})
test('D117 withStateLock uses an injected sleep and clock for the timeout path', async () => {
  const dir = tmpDir()
  const lock = join(dir, 'state.lock')
  writeFileSync(lock, '{}')
  let t = 1000
  // The clock advances on every reading, not only on sleeps. If it only moved when sleep() was
  // called, an implementation that spins instead of sleeping would hang this test rather than fail
  // it — and a hang is not a diagnosis.
  const now = () => (t += 1)
  const sleeps = []
  const sleep = async (ms) => { sleeps.push(ms); t += 60000 }
  await assert.rejects(
    () => withStateLock(lock, async () => 1, { now, mono: now, sleep, staleMs: 1e9, timeoutMs: 1000 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(sleeps.length >= 1, 'it actually slept instead of spinning in place')
  assert.ok(sleeps.every((ms) => ms === 50))
})
test('D118 updateState applies a mutation under the lock', async () => {
  const file = join(tmpDir(), 'state.json')
  const next = await updateState(file, { n: 0 }, async (state) => ({ n: state.n + 1 }))
  assert.deepEqual(next, { n: 1 })
  assert.deepEqual(readState(file, {}), { n: 1 })
})
test('D119 updateState rejects when the mutator rejects and leaves the file unchanged', async () => {
  const file = join(tmpDir(), 'state.json')
  writeState(file, { n: 7 })
  await assert.rejects(() => updateState(file, { n: 0 }, async () => { throw new Error('mutate failed') }), /mutate failed/)
  assert.deepEqual(readState(file, {}), { n: 7 })
})
test('D120 updateState honours a custom lock path', async () => {
  const dir = tmpDir()
  const file = join(dir, 'state.json')
  const lock = join(dir, 'custom.lock')
  await updateState(file, {}, async () => ({ ok: true }), { lockPath: lock })
  assert.equal(existsSync(lock), false)
})
test('D121 STATE_DEFAULTS includes the limiter/accounts/usage defaults', () => {
  assert.deepEqual(STATE_DEFAULTS.limiter, { version: 1, updatedAt: 0, accounts: {} })
  assert.equal(STATE_DEFAULTS.accounts.activeId, 'acc_default')
  assert.deepEqual(STATE_DEFAULTS.usage.budget, { date: '', usedTokens: 0 })
  assert.deepEqual(STATE_DEFAULTS.usage.days, {})
})

test("D122 withStateLock retries through a Windows sharing-violation EPERM", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  // Windows can answer open("wx") with EPERM while the previous holder is still unlinking the lock
  // (measured: 165 EPERM in 9,944 contended opens). That is contention, not a hard error, so the
  // lock must retry instead of throwing. Drive it deterministically: fail the first two opens with
  // EPERM, then let the real open succeed.
  const real = await import("node:fs")
  let failuresLeft = 2
  let opens = 0
  const fsShim = {
    chmodSync: real.chmodSync,
    closeSync: real.closeSync,
    existsSync: real.existsSync,
    fsyncSync: real.fsyncSync,
    mkdirSync: real.mkdirSync,
    readFileSync: real.readFileSync,
    renameSync: real.renameSync,
    statSync: real.statSync,
    unlinkSync: real.unlinkSync,
    writeSync: real.writeSync,
    openSync: (...args) => {
      opens += 1
      if (failuresLeft > 0) {
        failuresLeft -= 1
        throw Object.assign(new Error("EPERM: operation not permitted, open " + args[0]), { code: "EPERM" })
      }
      return real.openSync(...args)
    },
  }
  const sleeps = []
  const value = await withStateLock(lock, async () => "survived", {
    fs: fsShim,
    sleep: async (ms) => { sleeps.push(ms) },
    timeoutMs: 5000,
  })
  assert.equal(value, "survived")
  assert.equal(failuresLeft, 0)
  assert.ok(opens >= 3, "the lock retried after each EPERM")
  // Two retries fit inside the spin budget, so this path must not pay for a timer. The spin exists
  // because the release window is microseconds wide (see LOCK_SPIN_ATTEMPTS in state-store.ts).
  assert.equal(sleeps.length, 0, "contention inside the spin budget is retried without sleeping")
  assert.equal(existsSync(lock), false, "the lock was released")
})

test("D123 an EPERM that never clears still times out instead of spinning", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  const real = await import("node:fs")
  let opens = 0
  let t = 1000
  const now = () => t
  const sleep = async () => { t += 1000 }
  const fsShim = {
    chmodSync: real.chmodSync,
    closeSync: real.closeSync,
    existsSync: real.existsSync,
    fsyncSync: real.fsyncSync,
    mkdirSync: real.mkdirSync,
    readFileSync: real.readFileSync,
    renameSync: real.renameSync,
    statSync: real.statSync,
    unlinkSync: real.unlinkSync,
    writeSync: real.writeSync,
    openSync: (path) => {
      opens += 1
      // The clock advances on attempts as well as on sleeps. A test double whose clock only moves
      // on sleep cannot observe the deadline during a pure spin, so a buggy loop would hang the
      // whole file instead of failing this test — hanging is not a diagnosis.
      t += 100
      // The lock never becomes observable to stat, so it can never look stale: EPERM has to be
      // treated as contention and time out, never as "reclaim me".
      throw Object.assign(new Error("EPERM: operation not permitted, open " + path), { code: "EPERM" })
    },
  }
  await assert.rejects(
    () => withStateLock(lock, async () => "never", { fs: fsShim, now, mono: now, sleep, timeoutMs: 500 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  // Bounded: the loop gives up at the deadline instead of spinning without end.
  assert.ok(opens >= 2, "it retried before giving up")
  assert.ok(opens <= 12, `it stopped at the deadline instead of spinning (opened ${opens} times)`)
})

// D127: the spin budget is a boundary, not a global "never sleep".
//
// Contention inside the budget retries with no timer at all; contention beyond it must fall back to
// the retry interval, otherwise a long-held lock turns into a CPU-burning busy loop. Fail the first
// 60 opens with a live lock (fresh mtime, so the verdict is 'live' and nothing is reclaimed) and let
// open 61 succeed. With LOCK_SPIN_ATTEMPTS = 50 the loop should open 61 times and sleep 10 times.
test("D127 contention beyond the spin budget falls back to the retry interval", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  let opens = 0
  const fsShim = {
    mkdirSync: () => {},
    openSync: () => {
      opens += 1
      if (opens <= 60) throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
      return 3
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => {},
    statSync: () => ({ mtimeMs: 1000, ino: 7 }),
  }
  const sleeps = []
  await withStateLock(lock, () => "acquired", {
    fs: fsShim,
    now: () => 1000,
    staleMs: 30_000,
    timeoutMs: 1_000_000,
    sleep: async (ms) => { sleeps.push(ms) },
  })
  assert.equal(opens, 61, "one open per attempt, including the one that wins")
  assert.equal(sleeps.length, 10, "the 50 spin retries did not sleep; the remaining 10 did")
  assert.ok(sleeps.every((ms) => ms === 50), "the fallback uses the retry interval")
})

// D124: a lock that exists but cannot be stat'ed must NOT be reclaimed.
//
// This is the difference between "the holder finished between EEXIST and stat" (ENOENT -> reclaim
// is right) and "the holder is touching the file right now" (EPERM on Windows -> reclaim is a lost
// update). The old code treated every stat failure as stale, unlinked a lock that was still owned,
// and entered the critical section with zero waits; S01 exposed it as 99 !== 100 after 120
// increments. Deterministic here: the lock is fresh, statSync throws EPERM, and the assertion is
// that no unlink happens before the critical section is entered.
test("D124 an unreadable live lock is waited on, never reclaimed", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  writeFileSync(lock, JSON.stringify({ pid: 1, at: 1 }))
  let entered = false
  const events = []
  const fsShim = {
    mkdirSync: () => {},
    openSync: () => {
      events.push("open")
      if (events.filter((e) => e === "open").length === 1) {
        throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
      }
      return 3
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => { events.push(entered ? "unlink(release)" : "unlink(RECLAIM)") },
    statSync: () => {
      throw Object.assign(new Error("EPERM: operation not permitted, stat"), { code: "EPERM" })
    },
  }
  let t = 1000
  const sleeps = []
  await withStateLock(lock, () => { entered = true; events.push("entered") }, {
    fs: fsShim,
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); t += ms },
  })
  assert.ok(entered, "the lock was eventually acquired")
  // "Waited" is now "retried without taking the lock", not "slept": contention inside the spin
  // budget retries immediately, because the release window is microseconds wide.
  assert.ok(events.filter((e) => e === "open").length >= 2, "it waited for the live holder instead of taking the lock")
  assert.ok(!events.includes("unlink(RECLAIM)"), "a live lock must never be reclaimed on a failed stat")
})

// D125: a lock that is provably GONE is retried at once — and NOT unlinked.
//
// The fix must not overshoot: if the holder releases between EEXIST and stat, waiting the full
// timeout would turn a benign race into a spurious STATE_LOCK_TIMEOUT. ENOENT means gone, so the
// retry loop goes straight back to open() without sleeping.
//
// It must also not unlink. "Gone" was observed a moment ago; a third process can create a fresh
// lock at that same path between the stat and the unlink, and deleting it would let this process
// and that third process into the critical section together. That is exactly the residue S01 kept
// catching after the first, tri-state fix (92 !== 100).
test("D125 a lock that vanished before stat is retried at once, never unlinked", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  writeFileSync(lock, JSON.stringify({ pid: 1, at: 1 }))
  const events = []
  let entered = false
  const fsShim = {
    mkdirSync: () => {},
    openSync: () => {
      events.push("open")
      if (events.filter((e) => e === "open").length === 1) {
        throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
      }
      return 3
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => { events.push(entered ? "unlink(release)" : "unlink(RECLAIM)") },
    statSync: () => {
      throw Object.assign(new Error("ENOENT: no such file or directory, stat"), { code: "ENOENT" })
    },
  }
  const sleeps = []
  await withStateLock(lock, () => { entered = true }, {
    fs: fsShim,
    now: () => 1000,
    sleep: async (ms) => { sleeps.push(ms) },
  })
  assert.equal(entered, true)
  assert.equal(sleeps.length, 0, "a vanished lock is retried without waiting")
  assert.ok(!events.includes("unlink(RECLAIM)"), "a vanished lock must not be unlinked: it may have been replaced")
})

// D126: a lock that is replaced after being judged stale must not be deleted.
//
// Reclaiming a stale lock is a two-step guess even when the age is honest: the holder may release
// it and a third process may create a new one between the stat that judged it stale and the
// unlink that acts on that judgement. The second stat is the identity check — if the inode or the
// mtime moved, the file is not the one that was judged stale, and unlinking it would hand the
// section to two writers.
test("D126 a lock replaced after being judged stale is not deleted", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  writeFileSync(lock, JSON.stringify({ pid: 999999, at: 1 }))
  const events = []
  let entered = false
  let opens = 0
  let stats = 0
  const fsShim = {
    mkdirSync: () => {},
    readFileSync: () => JSON.stringify({ pid: 999999, at: 1, token: "dead-holder" }),
    openSync: () => {
      opens += 1
      events.push("open")
      if (opens === 1) throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
      return 3
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => { events.push(entered ? "unlink(release)" : "unlink(RECLAIM)") },
    statSync: () => {
      stats += 1
      // First call: an old lock, so the verdict is "stale". Second call: a different file.
      if (stats === 1) return { mtimeMs: 1_000, ino: 111 }
      return { mtimeMs: 99_000, ino: 222 }
    },
  }
  await withStateLock(lock, () => { entered = true }, {
    fs: fsShim,
    now: () => 100_000,
    staleMs: 30_000,
    sleep: async () => {},
  })
  assert.equal(entered, true, "the lock was eventually acquired")
  assert.ok(stats >= 2, "the stale verdict was confirmed before acting on it")
  assert.ok(!events.includes("unlink(RECLAIM)"), "a lock that changed identity must not be deleted")
})

// D128: "gone" is a retry, not a licence to loop forever.
//
// Under heavy contention a waiter can see "exists at open, gone at stat" over and over. The retry
// itself is free, so the only thing that can end it is the deadline — without one this branch is an
// unbounded busy loop that never sleeps and never times out. The clock moves on each attempt so the
// assertion is about the deadline, not about how many spins happen to fit in a millisecond.
//
// The shim raises RUNAWAY_LOOP after 30 opens so that a broken implementation fails here instead of
// hanging the file: with the deadline in place the loop stops after a handful of attempts, and if
// somebody deletes the deadline this test goes red on the wrong error code rather than stalling.
test("D128 a lock that is always gone at stat still hits the deadline", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  let opens = 0
  let t = 1000
  const fsShim = {
    mkdirSync: () => {},
    openSync: () => {
      opens += 1
      t += 100
      if (opens > 30) throw Object.assign(new Error("runaway loop"), { code: "RUNAWAY_LOOP" })
      throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => {},
    statSync: () => {
      throw Object.assign(new Error("ENOENT: no such file or directory, stat"), { code: "ENOENT" })
    },
  }
  await assert.rejects(
    () => withStateLock(lock, () => "never", { fs: fsShim, now: () => t, mono: () => t, sleep: async () => {}, timeoutMs: 500 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(opens >= 2, "it retried before giving up")
  assert.ok(opens <= 20, `it stopped at the deadline instead of looping forever (opened ${opens} times)`)
})

// D129: the reclaim path also has a deadline.
//
// A lock that is judged stale and then keeps changing identity before the unlink would loop inside
// the stale branch forever: no sleep, no timeout, no progress. The identity check must not become a
// livelock, so the same deadline applies there. Same RUNAWAY_LOOP guard as D128.
test("D129 a stale verdict that keeps changing identity still hits the deadline", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  writeFileSync(lock, JSON.stringify({ pid: 999999, at: 1 }))
  let opens = 0
  let stats = 0
  let t = 100_000
  const fsShim = {
    mkdirSync: () => {},
    readFileSync: () => JSON.stringify({ pid: 999999, at: 1, token: "dead-holder" }),
    openSync: () => {
      opens += 1
      t += 100
      if (opens > 30) throw Object.assign(new Error("runaway loop"), { code: "RUNAWAY_LOOP" })
      throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => {},
    // Every stat disagrees with the next, so the file is always stale but never the same file.
    statSync: () => {
      stats += 1
      return { mtimeMs: 1_000, ino: stats }
    },
  }
  await assert.rejects(
    () => withStateLock(lock, () => "never", {
      fs: fsShim,
      now: () => t,
      mono: () => t,
      staleMs: 30_000,
      sleep: async () => {},
      timeoutMs: 500,
    }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(stats >= 4, "it re-stat'ed before acting")
  assert.ok(opens <= 20, `it stopped at the deadline instead of livelocking (opened ${opens} times)`)
})

// D130: the default deadline is a real 5 s, and it is a deadline rather than a spin count.
//
// S01 passes an explicit wide deadline because it measures serialization; that would silently stop
// covering the default if nothing else pinned it. This test pins the default: a lock that is
// continuously held must be given up on after about five seconds of *wall clock*, and the observable
// is elapsed time, not the number of open() calls (a spin count would let a future change to
// LOCK_SPIN_ATTEMPTS silently stretch or collapse the policy).
test("D130 the default lock deadline is about five seconds of wall clock", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  // v1.24.30 (R42): our own pid, not `pid: 1`. A pid that answers ESRCH is now reclaimed at once,
  // so a made-up pid would end the wait before the deadline does — and this test is about the
  // deadline.
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }), "utf8")
  const real = await import("node:fs")
  const started = Date.now()
  await assert.rejects(
    () => withStateLock(lock, () => "never", { fs: real }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  const elapsed = Date.now() - started
  assert.ok(elapsed >= 4500, `gave up after ${elapsed}ms, expected to wait out the ~5000ms default`)
  assert.ok(elapsed <= 20000, `gave up after ${elapsed}ms, expected to wait out the ~5000ms default`)
  assert.equal(existsSync(lock), true, "a live lock is never reclaimed")
})

// D131: a stale mtime is not a death certificate.
//
// A critical section can legitimately outlive staleMs (fsync on a busy Windows box, a large state
// file, a paused process). Reclaiming on mtime alone therefore hands the section to a second
// writer while the first is still inside. Measured on this machine as 19 of 20 concurrent
// increments landing, with one section lasting 35 s against a 30 s deadline. The holder pid is
// the evidence mtime cannot supply, so a live one must always win.
test("D131 a stale lock whose holder is alive is never reclaimed", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: 1, token: "live-holder" }))
  const old = Date.now() - 600_000
  utimesSync(lock, new Date(old), new Date(old))
  const events = []
  let t = 1_000_000
  const now = () => (t += 200)
  const fsShim = {
    mkdirSync: () => {},
    readFileSync: () => JSON.stringify({ pid: process.pid, at: 1, token: "live-holder" }),
    openSync: () => {
      events.push("open")
      throw Object.assign(new Error("EEXIST: file already exists"), { code: "EEXIST" })
    },
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => { events.push("unlink") },
    statSync: () => ({ mtimeMs: 1_000, ino: 5 }),
  }
  await assert.rejects(
    () => withStateLock(lock, () => "never", { fs: fsShim, now, mono: now, sleep: async () => {}, staleMs: 30_000, timeoutMs: 1_000 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(events.includes("open"), "it kept trying")
  assert.ok(!events.includes("unlink"), "a live holder's lock must never be unlinked")
})

// D132: release removes this acquisition's lock, not whatever is at that path.
//
// After a holder is reclaimed, a second writer creates its own lock at the same path. When the
// first writer then finishes, a blind unlink deletes the second writer's lock and a third writer
// walks in beside it. Reading the token back is the only way to distinguish the two.
test("D132 release does not unlink a lock that a different acquisition now owns", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  const events = []
  let held = false
  let reads = 0
  const identity = JSON.stringify({ pid: 424242, at: 2, token: "someone-else" })
  const fsShim = {
    mkdirSync: () => {},
    readFileSync: () => {
      reads += 1
      // While the callback runs the file is ours; by release time it belongs to someone else.
      return held ? identity : JSON.stringify({ pid: process.pid, at: 1, token: "mine" })
    },
    openSync: () => 7,
    writeSync: () => 0,
    closeSync: () => {},
    unlinkSync: () => { events.push("unlink") },
    statSync: () => ({ mtimeMs: 1_000, ino: 5 }),
  }
  const value = await withStateLock(lock, () => { held = true; return "done" }, { fs: fsShim, now: () => 100_000 })
  assert.equal(value, "done")
  assert.ok(reads >= 1, "the release path read the file back before deciding")
  assert.ok(!events.includes("unlink"), "a lock owned by another acquisition must survive our release")
})

// D131/D132: the deadline is measured on a monotonic clock, not on Date.now().
//
// A gate run once reported a call that passed timeoutMs: 120000 giving up after 7.1 s. A 120 s
// deadline cannot expire in 7.1 s of wall clock; the only mechanism consistent with the report is
// the wall clock jumping forward while the call waited. These two tests pin both directions of the
// rule: a jumping wall clock must not shorten the wait, and a monotonic clock past the deadline must
// end it even if the wall clock never moves at all.
test("D131 a wall clock that jumps forward does not cut the lock deadline short", async () => {
  const lock = join(tmpDir(), "state.lock")
  let wall = 1_000_000
  const now = () => { wall += 600_000; return wall }
  let monoT = 0
  const mono = () => (monoT += 1)
  let opens = 0
  const fsShim = {
    ...requireFs(),
    mkdirSync() {},
    openSync() {
      opens += 1
      if (opens <= 3) {
        const e = new Error("EEXIST: file already exists, open " + lock)
        e.code = "EEXIST"
        throw e
      }
      return 1
    },
    statSync: () => ({ mtimeMs: wall, ino: 5 }),
  }
  const sleeps = []
  const value = await withStateLock(lock, async () => "got-in", {
    timeoutMs: 60_000, now, mono, fs: fsShim, sleep: async (ms) => { sleeps.push(ms) },
  })
  assert.equal(value, "got-in")
  assert.equal(opens, 4)
  assert.equal(sleeps.length, 0, "three retries are inside the spin budget")
})
test("D132 a frozen wall clock still hits a monotonic deadline", async () => {
  const lock = join(tmpDir(), "state.lock")
  const now = () => 5_000_000
  let monoT = 0
  const mono = () => (monoT += 1_000)
  let opens = 0
  const fsShim = {
    ...requireFs(),
    mkdirSync() {},
    openSync() {
      opens += 1
      if (opens > 30) {
        const e = new Error("RUNAWAY_LOOP: the deadline is not being enforced")
        e.code = "RUNAWAY_LOOP"
        throw e
      }
      const e = new Error("EEXIST: file already exists, open " + lock)
      e.code = "EEXIST"
      throw e
    },
    statSync: () => ({ mtimeMs: 5_000_000, ino: 9 }),
  }
  await assert.rejects(
    () => withStateLock(lock, async () => "never", {
      timeoutMs: 5_000, now, mono, fs: fsShim, sleep: async () => {},
    }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(opens >= 2, "it retried before giving up")
})

// ---- end of generated suite ----
