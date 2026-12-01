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
    // v1.24.13: the filler must be long but not secret-SHAPED. A single 400-character run is now
    // redacted to `<secret>` (R24), which would leave every line tiny and the trim never firing —
    // the bound would still be correct, the test would just stop testing it. Words with spaces
    // are what a real `label` looks like and are left alone.
    const filler = 'filler text '.repeat(40)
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
    // v1.24.13: a 900-character unbroken run is redacted to `<secret>` (8 characters) before the
    // 400-character bound applies — the bound still holds, it just is not what stops this one.
    assert.ok(scrubText('x'.repeat(900)).length <= 400)
    assert.equal(scrubText('sentence '.repeat(200)).length, 400, 'a long non-secret is still bounded, not redacted')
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

test('A10 a kind filter narrows the log before the page is cut', () => {
  const home = tempHome()
  try {
    // Newest five are tests, then five older uses: filtering *after* slicing the newest page
    // would report "no uses" even though ten uses exist.
    for (let i = 0; i < 5; i += 1) appendActivity(home, 'account-use', { label: `u${i}` }, { env: {}, now: 1000 + i })
    for (let i = 0; i < 5; i += 1) appendActivity(home, 'account-test', { label: `t${i}` }, { env: {}, now: 2000 + i })
    const page = readActivity(home, { env: {}, limit: 2, kinds: ['account-use'] })
    assert.equal(page.total, 10, 'total is the whole log')
    assert.equal(page.matched, 5, 'matched is the filtered count')
    assert.deepEqual(page.items.map((item) => item.label), ['u4', 'u3'], 'newest of that kind, not newest overall')
    assert.equal(page.next, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A11 kinds carries a count per kind, over the whole log', () => {
  const home = tempHome()
  try {
    for (let i = 0; i < 3; i += 1) appendActivity(home, 'account-use', { label: `u${i}` }, { env: {}, now: 1000 + i })
    appendActivity(home, 'account-test', { label: 't0' }, { env: {}, now: 2000 })
    const page = readActivity(home, { env: {}, limit: 1 })
    assert.deepEqual(page.kinds, [{ kind: 'account-use', count: 3 }, { kind: 'account-test', count: 1 }], 'busiest first, then by name')
    assert.equal(page.items.length, 1, 'kinds is not narrowed by the page')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A12 offset walks the filtered list and stops with a null next', () => {
  const home = tempHome()
  try {
    for (let i = 0; i < 5; i += 1) appendActivity(home, 'account-use', { label: `u${i}` }, { env: {}, now: 1000 + i })
    const first = readActivity(home, { env: {}, limit: 2 })
    assert.deepEqual(first.items.map((item) => item.label), ['u4', 'u3'])
    assert.equal(first.offset, 0)
    assert.equal(first.next, 2)
    const second = readActivity(home, { env: {}, limit: 2, offset: first.next })
    assert.deepEqual(second.items.map((item) => item.label), ['u2', 'u1'])
    assert.equal(second.next, 4)
    const last = readActivity(home, { env: {}, limit: 2, offset: 4 })
    assert.deepEqual(last.items.map((item) => item.label), ['u0'])
    assert.equal(last.next, null, 'the last page says so instead of sending the caller in circles')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('A13 a missing log still answers with the paging shape', () => {
  const home = tempHome()
  try {
    const page = readActivity(home, { env: {}, limit: 5, offset: 3, kinds: ['account-use'] })
    // No log is not a failure: it is an empty log, and the caller still gets the paging shape
    // so a chip can be pressed before the first event is ever written.
    assert.equal(page.ok, true)
    assert.deepEqual(page.items, [])
    assert.equal(page.matched, 0)
    assert.equal(page.offset, 3)
    assert.equal(page.limit, 5)
    assert.equal(page.next, null)
    assert.deepEqual(page.kinds, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
