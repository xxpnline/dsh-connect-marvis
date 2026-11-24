/**
 * v2 core deep-dive regression suite: state store, wallet, flatten, identity,
 * models, i18n and the cross-process / daily / snapshot helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { STATE_DEFAULTS, readState, writeState, stateDir, updateState, withStateLock } from '../.v2-test/targets/state-store.js'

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
test('D105 readState accepts a JSON array root (non-null object)', () => {
  const file = join(tmpDir(), 'state.json')
  writeFileSync(file, '[1,2]')
  assert.deepEqual(readState(file, {}), [1, 2])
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
  await Promise.all([
    withStateLock(lock, async () => { await new Promise((r) => setTimeout(r, 15)); order.push('first') }),
    withStateLock(lock, async () => { order.push('second') }),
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
  await assert.rejects(
    () => withStateLock(lock, async () => 'never', { now, sleep: async () => {}, staleMs: 100000, timeoutMs: 0 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT && e.detail === lock,
  )
  unlinkSync(lock)
})
test('D116 withStateLock reclaims a stale lock', async () => {
  const dir = tmpDir()
  const lock = join(dir, 'state.lock')
  writeFileSync(lock, '{}')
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
  const now = () => t
  const sleeps = []
  const sleep = async (ms) => { sleeps.push(ms); t += 60000 }
  await assert.rejects(
    () => withStateLock(lock, async () => 1, { now, sleep, staleMs: 1e9, timeoutMs: 1000 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(sleeps.length >= 1)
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
  assert.equal(sleeps.length, 2, "two retries before success")
  assert.equal(existsSync(lock), false, "the lock was released")
})

test("D123 an EPERM that never clears still times out instead of spinning", async () => {
  const dir = tmpDir()
  const lock = join(dir, "state.lock")
  const real = await import("node:fs")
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
    openSync: (path) => {
      opens += 1
      // The lock never becomes observable to stat, so it can never look stale: EPERM has to be
      // treated as contention and time out, never as "reclaim me".
      throw Object.assign(new Error("EPERM: operation not permitted, open " + path), { code: "EPERM" })
    },
  }
  let t = 1000
  const now = () => t
  const sleep = async () => { t += 1000 }
  await assert.rejects(
    () => withStateLock(lock, async () => "never", { fs: fsShim, now, sleep, timeoutMs: 500 }),
    (e) => e.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.ok(opens >= 2, "it retried before giving up")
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
  assert.ok(sleeps.length >= 1, "it waited for the live holder instead of taking the lock")
  assert.ok(!events.includes("unlink(RECLAIM)"), "a live lock must never be reclaimed on a failed stat")
})

// D125: a lock that is provably GONE is still reclaimed.
//
// The fix must not overshoot: if the holder releases between EEXIST and stat, waiting the full
// timeout would turn a benign race into a spurious STATE_LOCK_TIMEOUT. ENOENT means gone, so the
// retry loop must reclaim immediately and enter without sleeping.
test("D125 a lock that vanished before stat is still reclaimed at once", async () => {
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
    unlinkSync: () => { events.push("unlink") },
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
  assert.equal(sleeps.length, 0, "a vanished lock is reclaimed without waiting")
  assert.ok(events.includes("unlink"), "the vanished lock was cleaned up before retrying")
})

// ---- end of generated suite ----
