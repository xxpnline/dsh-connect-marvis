/**
 * v2 core deep-dive regression suite: daily snapshots, point history, activity log
 * and the gateway WebSocket/health client.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { ACTIVITY_FILE, ACTIVITY_KINDS, DENIED_KEYS, MAX_BYTES, activityPath, appendActivity, readActivity, scrubText } from '../.v2-test/targets/activity.js'

test('V100 activity constants are stable', () => {
  assert.equal(ACTIVITY_FILE, 'activity.jsonl')
  assert.equal(MAX_BYTES, 256 * 1024)
  assert.equal(Object.isFrozen(ACTIVITY_KINDS), true)
  assert.equal(ACTIVITY_KINDS.includes('switch'), true)
  // Every kind a route writes must be accepted here, or `appendActivity` drops the row.
  for (const kind of ['pool-policy']) assert.equal(ACTIVITY_KINDS.includes(kind), true)
  assert.equal(ACTIVITY_KINDS.includes('capability-lane'), false, 'the fold feature and its log kind are gone')
  assert.equal(ACTIVITY_KINDS.length, 10)
})
test('V101 DENIED_KEYS covers the obvious credential carriers', () => {
  for (const key of ['env', 'home', 'deps', 'config', 'store', 'token', 'gateway', 'process']) assert.equal(DENIED_KEYS.has(key), true)
})
test('V102 activityPath defaults to <home>/marvis/activity.jsonl', () => {
  const home = tmpDir()
  assert.equal(activityPath(home, {}).replace(/\\/g, '/'), join(home, 'marvis', ACTIVITY_FILE).replace(/\\/g, '/'))
})
test('V103 activityPath honours MARVIS_STATE_DIR', () => {
  const dir = tmpDir()
  assert.equal(activityPath(tmpDir(), { MARVIS_STATE_DIR: dir }).replace(/\\/g, '/'), join(dir, ACTIVITY_FILE).replace(/\\/g, '/'))
})
test('V104 scrubText replaces a UUID', () => {
  assert.equal(scrubText('id 123e4567-e89b-12d3-a456-426614174000'), 'id <uuid>')
})
test('V105 scrubText replaces token-shaped secrets', () => {
  assert.equal(scrubText('tok_abcdefghijklmnop'), '<token>')
  assert.equal(scrubText('mv_abcdefghijklmnop'), '<token>')
  assert.equal(scrubText('sk_abcdefghijklmnop'), '<token>')
  assert.equal(scrubText('ghp_abcdefghijklmnop'), '<token>')
})
test('V106 scrubText redacts token=VALUE pairs', () => {
  assert.equal(scrubText('Authorization token=abc123 end'), 'Authorization token=<redacted> end')
})
test('V107 scrubText keeps a masked token', () => {
  assert.equal(scrubText('tok-abcd****(20)'), 'tok-abcd****(20)')
})
test('V108 scrubText truncates to 400 characters', () => {
  // v1.24.13: an unbroken 500-character run is secret-SHAPED, so it is now replaced by
  // `<secret>` before the bound applies. The bound itself is unchanged and still proven by a
  // long sentence, which contains separators and is therefore not a secret.
  assert.equal(scrubText('x'.repeat(500)).length, 8)
  assert.equal(scrubText('lorem ipsum '.repeat(100)).length, 400)
})
test('V109 readActivity returns an empty result for a missing file', () => {
  const home = tmpDir()
  const r = readActivity(home, { env: {} })
  assert.deepEqual(r.items, [])
  assert.equal(r.total, 0)
  assert.equal(r.ok, true)
  assert.equal(r.path, activityPath(home, {}))
})
test('V110 appendActivity rejects an unknown kind', () => {
  assert.equal(appendActivity(tmpDir(), 'not-a-kind', {}, { env: {} }), false)
})
test('V111 appendActivity writes a JSON line with at and kind', () => {
  const home = tmpDir()
  assert.equal(appendActivity(home, 'switch', { from: 'A', to: 'B' }, { env: {}, now: NOW }), true)
  const r = readActivity(home, { env: {} })
  assert.equal(r.total, 1)
  assert.deepEqual(r.items[0], { at: ISO_NOW, kind: 'switch', from: 'A', to: 'B' })
})
test('V112 appendActivity appends in chronological order and reads newest first', () => {
  const home = tmpDir()
  appendActivity(home, 'account-add', { label: 'A' }, { env: {}, now: NOW })
  appendActivity(home, 'account-use', { label: 'B' }, { env: {}, now: NOW + 1000 })
  const r = readActivity(home, { env: {} })
  assert.deepEqual(r.items.map((e) => e.kind), ['account-use', 'account-add'])
})
test('V113 appendActivity drops DENIED_KEYS', () => {
  const home = tmpDir()
  appendActivity(home, 'switch', { label: 'A', token: 'secret', config: { x: 1 }, home: '/secret' }, { env: {}, now: NOW })
  const entry = readActivity(home, { env: {} }).items[0]
  assert.equal('token' in entry, false)
  assert.equal('config' in entry, false)
  assert.equal('home' in entry, false)
  assert.equal(entry.label, 'A')
})
test('V114 appendActivity drops null/undefined/empty and non-primitive values', () => {
  const home = tmpDir()
  appendActivity(home, 'switch', { a: null, b: undefined, c: '', d: 0, e: false, f: { nested: 1 } }, { env: {}, now: NOW })
  assert.deepEqual(readActivity(home, { env: {} }).items[0], { at: ISO_NOW, kind: 'switch', d: 0, e: false })
})
test('V115 appendActivity scrubs string fields', () => {
  const home = tmpDir()
  appendActivity(home, 'account-test', { detail: 'tok_abcdefghijklmnop' }, { env: {}, now: NOW })
  assert.equal(readActivity(home, { env: {} }).items[0].detail, '<token>')
})
test('V116 readActivity tolerates malformed lines', () => {
  const home = tmpDir()
  const file = activityPath(home, {})
  mkdirSync(join(home, 'marvis'), { recursive: true })
  writeFileSync(file, '{bad\n{"kind":"switch","at":"x"}\n{"at":"x"}\n')
  const r = readActivity(home, { env: {} })
  assert.equal(r.total, 1)
  assert.equal(r.items[0].kind, 'switch')
})
test('V117 readActivity clamps limit to 1..200', () => {
  const home = tmpDir()
  for (let i = 0; i < 3; i++) appendActivity(home, 'switch', { n: i }, { env: {}, now: NOW + i })
  assert.equal(readActivity(home, { env: {}, limit: 1 }).items.length, 1)
  assert.equal(readActivity(home, { env: {}, limit: 2 }).items.length, 2)
  assert.equal(readActivity(home, { env: {}, limit: 999 }).items.length, 3)
})
test('V118 appendActivity never throws on an unwritable path', () => {
  const file = join(tmpDir(), 'blocked')
  writeFileSync(file, 'not a directory')
  const env = { MARVIS_STATE_DIR: file }
  assert.equal(appendActivity(tmpDir(), 'switch', {}, { env }), false)
})

// ---- end of generated suite ----
