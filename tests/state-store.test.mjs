/**
 * State store tests (S01–S06). These are the durable-state guarantees the v0.2 gates
 * depend on: cross-process atomic increments, 0600 + fsync + rename ordering, fail-closed
 * corruption, lock timeouts, and best-effort permissions on Windows.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { readState, stateDir, updateState, withStateLock, writeState } from '../.v2-test/targets/state-store.js'
import { CODES } from '../.v2-test/targets/errors.js'

const execFileAsync = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const fixture = join(here, '..', 'scripts', 'fixtures', 'state-increment.mjs')

function tempDir(label) {
  return mkdtempSync(join(tmpdir(), `marvis-${label}-`))
}

/** Real fs with overridable/spied members (S02, S05, S06). */
function spyFs(overrides = {}) {
  const calls = []
  const fs = {
    chmodSync: (...args) => {
      calls.push(['chmod', ...args])
      return chmodSync(...args)
    },
    closeSync: (...args) => {
      calls.push(['close'])
      return closeSync(...args)
    },
    existsSync: (...args) => existsSync(...args),
    fsyncSync: (...args) => {
      calls.push(['fsync'])
      return fsyncSync(...args)
    },
    mkdirSync: (...args) => mkdirSync(...args),
    openSync: (...args) => {
      calls.push(['open', args[0], args[1], args[2]])
      return openSync(...args)
    },
    readFileSync: (...args) => readFileSync(...args),
    renameSync: (...args) => {
      calls.push(['rename', args[0], args[1]])
      return renameSync(...args)
    },
    statSync: (...args) => statSync(...args),
    unlinkSync: (...args) => {
      calls.push(['unlink', args[0]])
      return unlinkSync(...args)
    },
    writeSync: (...args) => {
      calls.push(['write'])
      return writeSync(...args)
    },
    calls,
    ...overrides,
  }
  return fs
}

// S01: two OS processes, 50 increments each, lose nothing and leave no temp files.
//
// The deadline here is a watchdog, not the lock policy. Measured on this machine with the same
// code: 200 increments take 2168 ms idle (92.3/s) and 153596 ms while two full test suites run
// (1.3/s) — 71x slower with zero lost updates. Any deadline near the idle cost therefore fails
// on scheduling delay alone, which is why a 60 s value still timed out at 128 s inside the
// matrix. Ten minutes is far above the slowest measurement and still bounds a real deadlock
// (a wedged lock never finishes at all). The 5 s *default* is a policy and stays pinned by D130;
// S04/D123/D128/D129 pin the boundary behaviour.
test('S01 cross-process increments are serialized (100 of 100, no tmp leftovers)', async () => {
  const dir = tempDir('s01')
  const file = join(dir, 'counter.json')
  await Promise.all([
    execFileAsync(process.execPath, [fixture, file, '50', '600000']),
    execFileAsync(process.execPath, [fixture, file, '50', '600000']),
  ])
  const state = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(state.count, 100)
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.tmp-')), [])
  rmSync(dir, { recursive: true, force: true })
})

// S02: temp file is opened 0600, fsynced, then renamed over the target.
test('S02 writeState uses 0600 tmp + fsync before rename', () => {
  const dir = tempDir('s02')
  const file = join(dir, 'order.json')
  const fs = spyFs()
  const result = writeState(file, { hello: 'world' }, { fs })
  assert.equal(result.modeBestEffort, process.platform === 'win32')
  const open = fs.calls.find((call) => call[0] === 'open')
  assert.ok(open, 'openSync was called')
  assert.equal(open[2], 'wx')
  assert.equal(open[3], 0o600)
  assert.match(open[1], /order\.json\.tmp-/)
  const order = ['open', 'write', 'fsync', 'close', 'rename', 'chmod']
  const indexes = order.map((name) => fs.calls.findIndex((call) => call[0] === name))
  for (let i = 1; i < indexes.length; i += 1) assert.ok(indexes[i] > indexes[i - 1], `${order[i]} happens after ${order[i - 1]}`)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).hello, 'world')
  rmSync(dir, { recursive: true, force: true })
})

// S03: corrupt JSON fails closed; a later mutation must not silently reset the file.
test('S03 corrupt state throws MARVIS_STATE_CORRUPT and is not reset', async () => {
  const dir = tempDir('s03')
  const file = join(dir, 'limiter.json')
  writeFileSync(file, '{not json', 'utf8')
  assert.throws(() => readState(file, { accounts: {} }), (err) => err.code === CODES.STATE_CORRUPT)
  await assert.rejects(
    updateState(file, { accounts: {} }, (state) => ({ ...state, touched: true })),
    (err) => err.code === CODES.STATE_CORRUPT,
  )
  assert.equal(readFileSync(file, 'utf8'), '{not json')
  rmSync(dir, { recursive: true, force: true })
})

// S04: a fresh lock blocks past timeoutMs, the mutation never runs and nothing is written.
test('S04 lock timeout throws MARVIS_STATE_LOCK_TIMEOUT without writing', async () => {
  const dir = tempDir('s04')
  const target = join(dir, 'target.json')
  const lock = join(dir, 'target.json.lock')
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8')
  let ran = false
  await assert.rejects(
    withStateLock(lock, async () => {
      ran = true
    }, { timeoutMs: 120 }),
    (err) => err.code === CODES.STATE_LOCK_TIMEOUT,
  )
  assert.equal(ran, false)
  assert.equal(existsSync(target), false)
  rmSync(dir, { recursive: true, force: true })
})

// S05: chmod failure (or non-POSIX semantics) degrades to modeBestEffort instead of failing.
test('S05 chmod failure degrades to modeBestEffort', () => {
  const dir = tempDir('s05')
  const file = join(dir, 'perm.json')
  const fs = spyFs({
    chmodSync: () => {
      throw Object.assign(new Error('EPERM chmod'), { code: 'EPERM' })
    },
  })
  const result = writeState(file, { ok: true }, { fs })
  assert.equal(result.modeBestEffort, true)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).ok, true)
  rmSync(dir, { recursive: true, force: true })
})

// S06: if rename fails the previous file survives untouched and no half-file remains.
test('S06 rename failure leaves the old file intact and no tmp file', () => {
  const dir = tempDir('s06')
  const file = join(dir, 'keep.json')
  writeFileSync(file, JSON.stringify({ version: 1, keep: true }), 'utf8')
  const fs = spyFs({
    renameSync: () => {
      throw Object.assign(new Error('EBUSY rename'), { code: 'EBUSY' })
    },
  })
  assert.throws(() => writeState(file, { version: 2 }, { fs }))
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, keep: true })
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.tmp-')), [])
  rmSync(dir, { recursive: true, force: true })
})
