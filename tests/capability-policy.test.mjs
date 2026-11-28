/**
 * v1.3.0 lane folding: the file behind the capabilities tab's fold buttons.
 *
 * This module is pure file I/O on a temp `stateDir` — no gateway, no network. The point of
 * the tests is the two properties that would otherwise regress quietly: a corrupt or
 * hand-edited file must degrade to "everything expanded" instead of taking the tab down, and
 * a fold must be *only* a fold (nothing on the call path reads this file).
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { LANE_IDS, LANE_POLICY_FILE, lanePolicyPath, normalizeLanePolicy, readLanePolicy, updateLaneVisibility, writeLanePolicy } from '../.v2-test/targets/capability-policy.js'
import { LANE_ACTIONS } from '../.v2-test/targets/capabilities.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-lane-'))
}

test('L01 the lane vocabulary is exactly the capability table', () => {
  assert.equal(LANE_IDS.length, LANE_ACTIONS.length)
  assert.deepEqual([...LANE_IDS], LANE_ACTIONS.map((lane) => lane.lane))
  assert.equal(LANE_POLICY_FILE, 'capability-policy.json')
  // Frozen: the console derives its marker names from this list every render.
  assert.equal(Object.isFrozen(LANE_IDS), true)
})

test('L02 a fresh state dir has nothing folded and names the file it would write', () => {
  const dir = tempDir()
  const policy = readLanePolicy({ home: dir, env: {} })
  assert.deepEqual(policy.hidden, [])
  assert.equal(policy.file, lanePolicyPath(dir, {}))
  assert.equal(policy.file.endsWith(LANE_POLICY_FILE), true)
})

test('L03 an unknown lane or a non-boolean is rejected before anything is written', async () => {
  const dir = tempDir()
  const file = lanePolicyPath(dir, {})
  await assert.rejects(updateLaneVisibility({ home: dir, env: {} }, { lane: 'nope', hidden: true }), /unknown lane: nope/)
  await assert.rejects(updateLaneVisibility({ home: dir, env: {} }, { lane: 'token' }), /hidden must be a boolean/)
  await assert.rejects(updateLaneVisibility({ home: dir, env: {} }, { hidden: true }), /lane is required/)
  assert.equal(existsSync(file), false, 'a rejected patch must not create the file')
})

test('L04 folding persists, and the list comes back in lane-table order not insertion order', async () => {
  const dir = tempDir()
  const first = await updateLaneVisibility({ home: dir, env: {} }, { lane: 'tools', hidden: true })
  assert.deepEqual(first.hiddenLanes, ['tools'])
  assert.equal(first.hidden, true)
  await updateLaneVisibility({ home: dir, env: {} }, { lane: 'token', hidden: true })
  // `token` is the first lane in the table, so it must sort ahead of `tools` regardless of
  // the order the two writes happened in.
  const policy = readLanePolicy({ home: dir, env: {} })
  assert.deepEqual(policy.hidden, ['token', 'tools'])
  const stored = JSON.parse(readFileSync(lanePolicyPath(dir, {}), 'utf8'))
  assert.deepEqual(stored.hidden, ['token', 'tools'])
  assert.ok(typeof stored.updatedAt === 'string' && stored.updatedAt.length > 10)
})

test('L05 unfolding removes just that lane; the wildcard clears everything in one write', async () => {
  const dir = tempDir()
  await updateLaneVisibility({ home: dir, env: {} }, { lane: 'mcp', hidden: true })
  await updateLaneVisibility({ home: dir, env: {} }, { lane: 'browser', hidden: true })
  const unfolded = await updateLaneVisibility({ home: dir, env: {} }, { lane: 'mcp', hidden: false })
  assert.deepEqual(unfolded.hiddenLanes, ['browser'])
  const cleared = await updateLaneVisibility({ home: dir, env: {} }, { lane: '*', hidden: false })
  assert.deepEqual(cleared.hiddenLanes, [])
  assert.deepEqual(readLanePolicy({ home: dir, env: {} }).hidden, [])
})

test('L06 a corrupt file degrades to "nothing folded" instead of failing the tab', () => {
  const dir = tempDir()
  mkdirSync(dirname(lanePolicyPath(dir, {})), { recursive: true })
  writeFileSync(lanePolicyPath(dir, {}), '{ this is not json')
  const policy = readLanePolicy({ home: dir, env: {} })
  assert.deepEqual(policy.hidden, [])
})

test('L08 writeLanePolicy replaces the whole set in one write, so a save cannot fight itself', async () => {
  const dir = tempDir()
  await updateLaneVisibility({ home: dir, env: {} }, { lane: 'tools', hidden: true })
  const saved = await writeLanePolicy({ home: dir, env: {} }, ['mcp', 'token', 'mcp'])
  assert.deepEqual(saved.hiddenLanes, ['token', 'mcp'], 'normalised to table order, duplicates dropped')
  assert.deepEqual(readLanePolicy({ home: dir, env: {} }).hidden, ['token', 'mcp'])
  assert.match(readFileSync(lanePolicyPath(dir, {}), 'utf8'), /updatedAt/, 'the write is stamped')
  assert.equal(saved.file, 'capability-policy.json', 'the payload only names the file, never the home dir')
  const cleared = await writeLanePolicy({ home: dir, env: {} }, [])
  assert.deepEqual(cleared.hiddenLanes, [], 'an empty list is a legal save: expand everything')
  assert.deepEqual(readLanePolicy({ home: dir, env: {} }).hidden, [])
})

test('L09 writeLanePolicy rejects junk with a 400-class error before touching the file', async () => {
  const dir = tempDir()
  await assert.rejects(() => writeLanePolicy({ home: dir, env: {} }, 'tools'), /lanes must be an array/)
  await assert.rejects(() => writeLanePolicy({ home: dir, env: {} }, ['tools', '  ']), /lanes must not contain blank entries/)
  await assert.rejects(() => writeLanePolicy({ home: dir, env: {} }, ['nope']), /unknown lane: nope/)
  assert.equal(existsSync(lanePolicyPath(dir, {})), false, 'a rejected save writes nothing')
})

test('L07 normalizeLanePolicy drops unknown lanes and duplicates a hand-edited file may hold', () => {
  assert.deepEqual(normalizeLanePolicy({ hidden: ['tools', 'tools', 'nope', 42, null] }), { hidden: ['tools'] })
  assert.deepEqual(normalizeLanePolicy({ hidden: 'tools' }), { hidden: [] })
  assert.deepEqual(normalizeLanePolicy(null), { hidden: [] })
  assert.deepEqual(normalizeLanePolicy({}), { hidden: [] })
  // Out-of-order input comes back in table order.
  assert.deepEqual(normalizeLanePolicy({ hidden: ['misc', 'token'] }), { hidden: ['token', 'misc'] })
})
