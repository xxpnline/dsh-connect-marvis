/**
 * v2 core deep-dive regression suite: daily snapshots, point history, activity log
 * and the gateway WebSocket/health client.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { CHECKIN_EVIDENCE, CHECKIN_REASON, buildDailySnapshot, dailyDir, writeDailySnapshot } from '../.v2-test/targets/daily.js'
import { emptySnapshots, readSnapshotPoints, readSnapshots, recordSnapshot, snapshotsPath } from '../.v2-test/targets/snapshots.js'

test('G100 dailyDir honours config.stateDir', () => {
  const dir = tmpDir()
  assert.equal(dailyDir({ config: { stateDir: dir } }).replace(/\\/g, '/'), join(dir, 'daily').replace(/\\/g, '/'))
})
test('G101 dailyDir defaults to <home>/marvis/daily', () => {
  const home = tmpDir()
  assert.equal(dailyDir({ home, env: {} }).replace(/\\/g, '/'), join(home, 'marvis', 'daily').replace(/\\/g, '/'))
})
test('G102 buildDailySnapshot uses UTC dayKey when no date is given', () => {
  const s = buildDailySnapshot({ now: NOW })
  assert.equal(s.date, '2026-11-24')
  assert.equal(s.generatedAt, ISO_NOW)
})
test('G103 buildDailySnapshot honours an explicit date', () => {
  assert.equal(buildDailySnapshot({ date: '2020-01-02', now: NOW }).date, '2020-01-02')
})
test('G104 buildDailySnapshot records the account id', () => {
  assert.equal(buildDailySnapshot({ account: { id: 'acc_1' }, now: NOW }).accountId, 'acc_1')
  assert.equal(buildDailySnapshot({ account: { accountId: 'acc_2' }, now: NOW }).accountId, 'acc_2')
  assert.equal(buildDailySnapshot({ account: null, now: NOW }).accountId, null)
})
test('G105 buildDailySnapshot coerces wallet numbers', () => {
  const w = buildDailySnapshot({ wallet: { avail: '10', total: '20', used: '5', frozen: '1' }, now: NOW }).wallet
  assert.deepEqual(w, { avail: 10, total: 20, used: 5, frozen: 1 })
})
test('G106 buildDailySnapshot defaults missing wallet numbers to zero', () => {
  assert.deepEqual(buildDailySnapshot({ wallet: null, now: NOW }).wallet, { avail: 0, total: 0, used: 0, frozen: 0 })
})
test('G107 buildDailySnapshot carries usage fields', () => {
  const u = buildDailySnapshot({ usage: { today: 12, last7: 99, byAgentTag: { a: 3 }, source: 'usage_logs' }, now: NOW }).usage
  assert.deepEqual(u, { today: 12, last7: 99, byAgentTag: { a: 3 }, source: 'usage_logs' })
})
test('G108 buildDailySnapshot defaults usage', () => {
  assert.deepEqual(buildDailySnapshot({ now: NOW }).usage, { today: null, last7: 0, byAgentTag: {}, source: 'none' })
})
test('G109 buildDailySnapshot coerces limiter numbers', () => {
  const l = buildDailySnapshot({ limiter: { cooldownUntil: '123', consecutiveRateLimits: '2' }, now: NOW }).limiter
  assert.deepEqual(l, { cooldownUntil: 123, consecutiveRateLimits: 2 })
})
test('G110 buildDailySnapshot always denies check-in', () => {
  const s = buildDailySnapshot({ now: NOW })
  assert.deepEqual(s.checkin, { supported: false, reason: CHECKIN_REASON, evidence: CHECKIN_EVIDENCE })
  assert.equal(CHECKIN_REASON, 'Marvis has no sign-in API')
})
test('G111 writeDailySnapshot creates the file once', async () => {
  const home = tmpDir()
  const r = await writeDailySnapshot({ home, env: {}, now: NOW, wallet: { avail: 1, total: 2 } })
  assert.equal(r.created, true)
  assert.ok(existsSync(r.path))
  assert.equal(JSON.parse(readFileSync(r.path, 'utf8')).date, '2026-11-24')
})
test('G112 writeDailySnapshot is idempotent for the same day', async () => {
  const home = tmpDir()
  const first = await writeDailySnapshot({ home, env: {}, now: NOW })
  const second = await writeDailySnapshot({ home, env: {}, now: NOW + 1000, wallet: { avail: 999 } })
  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.equal(JSON.parse(readFileSync(first.path, 'utf8')).wallet.avail, 0)
})
test('G113 writeDailySnapshot honours an explicit date', async () => {
  const home = tmpDir()
  const r = await writeDailySnapshot({ home, env: {}, date: '2020-01-02', now: NOW })
  assert.ok(r.path.endsWith('2020-01-02.json'))
})
test('G114 emptySnapshots has the documented shape', () => {
  assert.deepEqual(emptySnapshots(), { version: 1, updatedAt: 0, days: {} })
})
test('G115 snapshotsPath honours config.stateDir', () => {
  const dir = tmpDir()
  assert.equal(snapshotsPath({ config: { stateDir: dir } }).replace(/\\/g, '/'), join(dir, 'snapshots.json').replace(/\\/g, '/'))
})
test('G116 readSnapshots refuses a malformed days field instead of replacing it', () => {
  // "Repairs" was the old title, and `[].map`-style emptiness was the repair: `days: []` read as
  // no snapshots, and the next `recordSnapshot` wrote that emptiness back. An array is exactly
  // the shape `isRecord` alone cannot tell from an object.
  const file = join(tmpDir(), 'snapshots.json')
  writeFileSync(file, JSON.stringify({ days: [] }))
  assert.throws(() => readSnapshots(file), (err) => err.code === 'MARVIS_STATE_CORRUPT')
})
test('G117 readSnapshots returns defaults for a missing file', () => {
  assert.deepEqual(readSnapshots(join(tmpDir(), 'missing.json')), emptySnapshots())
})
test('G118 recordSnapshot writes a point once', async () => {
  const home = tmpDir()
  const r = await recordSnapshot({ home, env: {}, now: NOW, wallet: { avail: 5, total: 10 } })
  assert.equal(r.created, true)
  assert.equal(r.point.date, '2026-11-24')
  assert.equal(r.point.remainingPct, 50)
  assert.match(r.point.createdAt, /^\d{4}-\d{2}-\d{2}T/)
})
test('G119 recordSnapshot is a no-op on the same day', async () => {
  const home = tmpDir()
  await recordSnapshot({ home, env: {}, now: NOW, wallet: { avail: 5, total: 10 } })
  const second = await recordSnapshot({ home, env: {}, now: NOW + 1000, wallet: { avail: 99, total: 100 } })
  assert.equal(second.created, false)
  assert.equal(second.point.avail, 5)
})
test('G120 readSnapshotPoints reads recorded points oldest first', async () => {
  const home = tmpDir()
  await recordSnapshot({ home, env: {}, now: Date.parse('2026-11-22T12:00:00Z'), wallet: { avail: 1, total: 2 } })
  await recordSnapshot({ home, env: {}, now: Date.parse('2026-11-24T12:00:00Z'), wallet: { avail: 3, total: 4 } })
  const r = readSnapshotPoints({ home, env: {}, days: 7, now: NOW })
  assert.equal(r.source, 'snapshots')
  assert.deepEqual(r.points.map((p) => p.date), ['2026-11-22', '2026-11-24'])
})
test('G121 readSnapshotPoints migrates from daily files when snapshots.json is absent', () => {
  const dir = tmpDir()
  const daily = join(dir, 'daily')
  mkdirSync(daily, { recursive: true })
  writeFileSync(join(daily, '2026-11-23.json'), JSON.stringify({ date: '2026-11-23', generatedAt: ISO_NOW, wallet: { avail: 7, total: 10 } }))
  writeFileSync(join(daily, '2026-10-01.json'), JSON.stringify({ date: '2026-10-01', wallet: { avail: 99 } }))
  const r = readSnapshotPoints({ config: { stateDir: dir }, env: {}, days: 7, now: NOW })
  assert.equal(r.source, 'daily-migration')
  assert.equal(r.points.length, 1)
  assert.equal(r.points[0].date, '2026-11-23')
  assert.equal(r.points[0].createdAt, ISO_NOW)
})
test('G122 readSnapshotPoints skips malformed daily files', () => {
  const dir = tmpDir()
  const daily = join(dir, 'daily')
  mkdirSync(daily, { recursive: true })
  writeFileSync(join(daily, '2026-11-23.json'), '{bad')
  assert.equal(readSnapshotPoints({ config: { stateDir: dir }, env: {}, days: 7, now: NOW }).source, 'none')
})
test('G123 readSnapshotPoints returns none when nothing is in range', () => {
  const home = tmpDir()
  const r = readSnapshotPoints({ home, env: {}, days: 3, now: NOW })
  assert.deepEqual(r, { points: [], source: 'none' })
})
test('G124 readSnapshotPoints clamps days to the 1..30 window', () => {
  const home = tmpDir()
  const r = readSnapshotPoints({ home, env: {}, days: 999, now: NOW })
  assert.deepEqual(r, { points: [], source: 'none' })
})
test('G125 readSnapshotPoints toPoint computes remainingPct to two decimals', async () => {
  const home = tmpDir()
  await recordSnapshot({ home, env: {}, now: NOW, wallet: { avail: 1, total: 3 } })
  assert.equal(readSnapshotPoints({ home, env: {}, days: 7, now: NOW }).points[0].remainingPct, 33.33)
})
test('G126 readSnapshotPoints handles a zero total', async () => {
  const home = tmpDir()
  await recordSnapshot({ home, env: {}, now: NOW, wallet: { avail: 5, total: 0 } })
  assert.equal(readSnapshotPoints({ home, env: {}, days: 7, now: NOW }).points[0].remainingPct, null)
})

test('G128 a JSON array at the root of snapshots.json is refused, not read as empty', () => {
  // The root half of G127. `readSnapshots` used to accept any non-null object root, and an array
  // answers `days === undefined`, so `[]` came back as a fresh empty table -- and the next
  // `recordSnapshot` replaced whatever the file had. The reader refuses the shape instead.
  const home = tmpDir()
  const file = snapshotsPath({ home, env: {} })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '[]')
  assert.throws(() => readSnapshots(file), (err) => err.code === 'MARVIS_STATE_CORRUPT')
  assert.equal(readFileSync(file, 'utf8'), '[]', 'the damaged file is left exactly as it was')
})
test('G127 a damaged snapshot day table refuses to be read and refuses to be replaced', async () => {
  // `snapshots.json` is rewritten whole, so "read it as empty" and "erase it" are the same
  // operation one write apart. Both readers and the writer refuse while the file is damaged.
  const home = tmpDir()
  await recordSnapshot({ home, env: {}, now: NOW, wallet: { avail: 1, total: 3 } })
  const file = snapshotsPath({ home, env: {} })
  const corrupt = JSON.stringify({ version: 1, updatedAt: 0, days: ['x'] })
  writeFileSync(file, corrupt)
  assert.throws(() => readSnapshots(file), (err) => err.code === 'MARVIS_STATE_CORRUPT')
  await assert.rejects(
    () => recordSnapshot({ home, env: {}, now: NOW + 86400000, wallet: { avail: 2, total: 3 } }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  assert.equal(readFileSync(file, 'utf8'), corrupt, 'the file it could not read is untouched')
})
// ---- end of generated suite ----
