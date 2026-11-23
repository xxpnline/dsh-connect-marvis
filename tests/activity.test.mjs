import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { ACTIVITY_FILE, MAX_BYTES, activityPath, appendActivity, readActivity, scrubText } from '../.v2-test/targets/activity.js'

function tempHome() {
  return mkdtempSync(join(tmpdir(), 'dcm-activity-'))
}

/** @param {string} home */
function fileOf(home) {
  return join(home, 'marvis', ACTIVITY_FILE)
}

test('A01 append writes one JSON line with a timestamp and kind', () => {
  const home = tempHome()
  try {
    assert.equal(appendActivity(home, 'account-use', { label: 'a1' }, { env: {}, now: 1000 }), true)
    const lines = readFileSync(fileOf(home), 'utf8').trim().split('\n')
    assert.equal(lines.length, 1)
    const entry = JSON.parse(lines[0])
    assert.equal(entry.kind, 'account-use')
    assert.equal(entry.label, 'a1')
    assert.equal(entry.at, new Date(1000).toISOString())
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A02 read returns newest first and caps the limit', () => {
  const home = tempHome()
  try {
    for (let i = 0; i < 5; i += 1) appendActivity(home, 'account-test', { label: `a${i}` }, { env: {}, now: 1000 + i })
    const all = readActivity(home, { env: {}, limit: 50 })
    assert.equal(all.total, 5)
    assert.deepEqual(all.items.map((item) => item.label), ['a4', 'a3', 'a2', 'a1', 'a0'])
    const two = readActivity(home, { env: {}, limit: 2 })
    assert.equal(two.items.length, 2)
    assert.equal(two.total, 5)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A03 an unknown kind is refused instead of polluting the log', () => {
  const home = tempHome()
  try {
    assert.equal(appendActivity(home, 'not-a-kind', {}, { env: {} }), false)
    assert.equal(readActivity(home, { env: {} }).total, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A04 a torn trailing line is ignored, earlier events survive', () => {
  const home = tempHome()
  try {
    appendActivity(home, 'account-use', { label: 'ok' }, { env: {} })
    writeFileSync(fileOf(home), '{"kind":"acc', { flag: 'a' })
    const read = readActivity(home, { env: {} })
    assert.equal(read.ok, true)
    assert.equal(read.total, 1)
    assert.equal(read.items[0].label, 'ok')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A05 credentials are scrubbed before they reach the file', () => {
  const home = tempHome()
  try {
    appendActivity(
      home,
      'account-test',
      { label: 'tok-abcd', note: 'token=secretvalue openid=oAN1xyz 550e8400-e29b-41d4-a716-446655440000' },
      { env: {} },
    )
    const text = readFileSync(fileOf(home), 'utf8')
    assert.equal(text.includes('secretvalue'), false)
    assert.equal(text.includes('oAN1xyz'), false)
    assert.equal(text.includes('550e8400-e29b-41d4-a716-446655440000'), false)
    assert.equal(text.includes('<redacted>'), true)
    assert.equal(text.includes('<uuid>'), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A06 the log is bounded: it is trimmed once past MAX_BYTES', () => {
  const home = tempHome()
  try {
    const filler = 'x'.repeat(400)
    for (let i = 0; i < 800; i += 1) appendActivity(home, 'account-test', { label: `a${i}`, filler }, { env: {} })
    const size = statSync(fileOf(home)).size
    assert.ok(size <= MAX_BYTES + 2048, `log grew to ${size}`)
    const read = readActivity(home, { env: {}, limit: 200 })
    assert.ok(read.total > 0)
    assert.equal(read.total < 800, true, 'oldest events were dropped')
    assert.equal(read.items[0].label, 'a799', 'newest event survives the trim')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A07 a missing file reads as empty rather than throwing', () => {
  const home = tempHome()
  try {
    const read = readActivity(home, { env: {} })
    assert.equal(read.ok, true)
    assert.equal(read.total, 0)
    assert.deepEqual(read.items, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A08 activityPath honours MARVIS_STATE_DIR and scrubText keeps masked labels', () => {
  const home = tempHome()
  try {
    const custom = join(home, 'custom-state')
    const path = activityPath(home, { MARVIS_STATE_DIR: custom })
    assert.equal(path, join(custom, ACTIVITY_FILE))
    assert.equal(scrubText('tok-bbbb****(20)'), 'tok-bbbb****(20)')
    assert.equal(scrubText('x'.repeat(900)).length, 400)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A09 a caller that spreads its whole options object cannot dump the environment', () => {
  const dir = tempHome()
  const env = { MARVIS_STATE_DIR: dir }
  try {
    const wrote = appendActivity(dir, 'account-test', {
      label: 'Main',
      ok: false,
      env: { PATH: 'C:/Windows/system32', GITHUB_TOKEN: 'ghp_leak' },
      deps: { store: {} },
      token: 'tok-abcdefghijkl',
    }, { env })
    assert.equal(wrote, true)
    const page = readActivity(dir, { env, limit: 5 })
    const items = page.items
    assert.equal(items.length, 1)
    const dump = JSON.stringify(items)
    assert.equal(items[0].label, 'Main', 'allowed primitive survives')
    assert.doesNotMatch(dump, /system32/, 'env is never persisted')
    assert.doesNotMatch(dump, /ghp_leak/, 'env token is never persisted')
    assert.doesNotMatch(dump, /tok-abcdefghijkl/, 'token field is denied')
    assert.equal(items[0].env, undefined)
    assert.equal(items[0].deps, undefined)
    assert.equal(items[0].token, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
