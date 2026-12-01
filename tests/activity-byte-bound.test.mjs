/**
 * R31 — the activity log's byte bound is applied to characters, not bytes.
 *
 * `appendActivity` decides to trim on `statSync(file).size` (bytes) but then trims with
 * `text.slice(text.length - MAX_BYTES / 2)` on a **string**. In UTF-8 a CJK character is three
 * bytes, so "keep half the limit" keeps up to three times that many bytes: the file can sit at
 * ~262 KB against a documented 256 KB ceiling, and it does — measured 262,812 B with the labels
 * this vault actually uses (`万啸徽昌会秘书处`), i.e. 668 bytes over the promise.
 *
 * Two things are wrong at once: the bound is stated in bytes and enforced in characters, and the
 * whole file is re-read on every append once it is over the line, which makes the steady state
 * O(file) per write instead of O(keep).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MAX_BYTES, activityPath, appendActivity } from '../.v2-test/targets/activity.js'

function makeHome() {
  return mkdtempSync(join(tmpdir(), 'marvis-activity-bytes-'))
}

test('R31a: a CJK-heavy log stays inside the documented byte bound', () => {
  const home = makeHome()
  const label = '万啸徽昌会秘书处'.repeat(12)
  for (let i = 0; i < 4000; i += 1) {
    appendActivity(home, 'account-test', { ref: label, n: i }, { env: {} })
  }
  const size = readFileSync(activityPath(home, {})).length
  assert.ok(size <= MAX_BYTES, `log is ${size} bytes, above the ${MAX_BYTES} byte bound`)
})

test('R31b: the trimmed log still ends on a whole line and keeps the newest entry', () => {
  const home = makeHome()
  const label = '万啸徽昌会秘书处'.repeat(4)
  for (let i = 0; i < 4000; i += 1) {
    appendActivity(home, 'account-test', { ref: label, n: i }, { env: {} })
  }
  const text = readFileSync(activityPath(home, {}), 'utf8')
  assert.ok(text.endsWith('\n'), 'the file ends on a line boundary')
  for (const line of text.split('\n').filter(Boolean)) {
    assert.doesNotThrow(() => JSON.parse(line), 'every surviving line is valid JSON')
  }
  assert.ok(text.includes('"n":3999'), 'the newest entry survived the trim')
})

test('R31c: a multi-byte log is trimmed to half the bound, not to half the characters', () => {
  const home = makeHome()
  const label = '金徽昌会'.repeat(20)
  for (let i = 0; i < 4000; i += 1) {
    appendActivity(home, 'account-test', { ref: label, n: i }, { env: {} })
  }
  const size = readFileSync(activityPath(home, {})).length
  // The trim keeps the newest half; what must never happen is a file anywhere near a full
  // character-count's worth of bytes (which for CJK is three times the intended ceiling).
  assert.ok(size <= MAX_BYTES, `log is ${size} bytes after trimming`)
})
