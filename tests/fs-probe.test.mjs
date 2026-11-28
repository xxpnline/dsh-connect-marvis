/**
 * `src/fs-probe.ts` — the two filesystem probes the diagnostics tab asks about.
 *
 * These were extracted from `web-routes-console.ts` in v1.9.0 (that module was at 465 of the
 * 500-line structure limit). They get their own test file rather than riding on the console's
 * test: the console test exercises them through `diagnosticsPayload`, which only ever reaches
 * the happy path of a writable temp dir and a present snapshot file. The interesting cases are
 * the negative ones — a path routed through a regular file, a directory that does not exist
 * yet, a snapshot file with no usable day — and none of those are reachable from the payload.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { canWrite, newestSnapshotAt } from '../.v2-test/targets/fs-probe.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-fs-'))
}

test('F01 canWrite accepts an existing writable directory', () => {
  const dir = tempDir()
  const probe = canWrite(dir)
  assert.equal(probe.ok, true)
  assert.equal(probe.pending, false)
  assert.equal(probe.probed, dir)
  assert.equal(probe.reason, undefined)
})

test('F02 canWrite walks up to the nearest existing ancestor and says it will create the rest', () => {
  const dir = tempDir()
  // Two levels that do not exist yet: writeState would mkdir -p both.
  const nested = join(dir, 'state', 'nested')
  const probe = canWrite(nested)
  assert.equal(probe.ok, true)
  assert.equal(probe.pending, true)
  assert.equal(probe.probed, dir, 'the probe lands on the deepest existing ancestor')
})

test('F03 canWrite fails when the nearest existing ancestor is a regular file', () => {
  const dir = tempDir()
  const file = join(dir, 'not-a-dir')
  writeFileSync(file, 'x')
  // A path *under* a file can never be created, which is the bad-`stateDir` case users hit.
  const probe = canWrite(join(file, 'state'))
  assert.equal(probe.ok, false)
  assert.equal(probe.reason, 'not-a-directory')
  assert.equal(probe.probed, file)
  assert.equal(probe.pending, true, 'it had to walk up past the missing level first')
})

test('F04 canWrite reports a missing target instead of throwing on an empty path', () => {
  for (const value of ['', '   ', null, undefined]) {
    const probe = canWrite(value)
    assert.equal(probe.ok, false, `empty input ${JSON.stringify(value)} is not writable`)
    assert.equal(probe.reason, 'missing')
    assert.equal(probe.probed, '')
  }
})

test('F05 canWrite survives a path that cannot be walked to any existing root', () => {
  // Every ancestor of a relative single segment is itself, so the walk exhausts.
  const probe = canWrite('marvis-relative-that-does-not-exist')
  assert.equal(probe.ok, false)
  assert.equal(typeof probe.probed, 'string')
})

test('F06 newestSnapshotAt returns the newest day, not the last key', () => {
  const dir = tempDir()
  const file = join(dir, 'snapshots.json')
  // Out of order on purpose: sorting by key order would answer 2026-11-02.
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      updatedAt: 0,
      days: {
        '2026-11-02': { avail: 1, total: 2, used: 1, frozen: 0 },
        '2026-11-09': { avail: 3, total: 4, used: 1, frozen: 0 },
        '2026-11-05': { avail: 2, total: 4, used: 2, frozen: 0 },
      },
    }),
  )
  assert.equal(newestSnapshotAt(file), Date.parse('2026-11-09T00:00:00.000Z'))
})

test('F07 newestSnapshotAt is null for a missing file, no days, and non-date keys', () => {
  const dir = tempDir()
  assert.equal(newestSnapshotAt(join(dir, 'nope.json')), null)

  const empty = join(dir, 'empty.json')
  writeFileSync(empty, JSON.stringify({ version: 1, updatedAt: 0, days: {} }))
  assert.equal(newestSnapshotAt(empty), null)

  const junk = join(dir, 'junk.json')
  writeFileSync(junk, JSON.stringify({ version: 1, updatedAt: 0, days: { yesterday: { avail: 1 } } }))
  assert.equal(newestSnapshotAt(junk), null)
})

test('F08 newestSnapshotAt is null rather than throwing on a corrupt file', () => {
  const dir = tempDir()
  const file = join(dir, 'corrupt.json')
  writeFileSync(file, '{not json')
  assert.equal(newestSnapshotAt(file), null)

  // `days` present but the wrong shape is a MarvisError inside readSnapshots; the probe
  // swallows it because a diagnostics check must render, not fail the whole tab.
  const badDays = join(dir, 'bad-days.json')
  writeFileSync(badDays, JSON.stringify({ version: 1, updatedAt: 0, days: [1, 2, 3] }))
  assert.equal(newestSnapshotAt(badDays), null)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
})
