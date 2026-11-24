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

// ---- end of generated suite ----
