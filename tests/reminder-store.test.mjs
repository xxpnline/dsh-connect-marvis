/**
 * R-MARK: the durable "already reminded" ledger (v1.26.6).
 *
 * The near-window reminder must fire once per conversation. Deduping it in an in-memory Set is
 * right for the process and wrong across one: every DSH restart forgot which conversations had
 * been reminded, so a long session was nudged again on its next message. Measured before the
 * fix: same session id + a fresh adapter → the reminder came back.
 *
 * What is stored and what is not, because this file is a claim about privacy:
 *   - stored: a 32-char SHA-256 prefix of the conversation key, and a timestamp;
 *   - NOT stored: the key, any message text, any path, any account identity.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  REMINDER_MARKS_MAX,
  createReminderStore,
  reminderMarkOf,
  reminderMarksPath,
} from '../.v2-test/targets/reminder-store.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-marks-'))
}

test('R-M01 a mark survives a fresh store (the restart case)', () => {
  const dir = tempDir()
  try {
    const options = () => ({ home: dir, env: {}, config: { stateDir: dir } })
    const first = createReminderStore(options)
    assert.equal(first.has('session-abc'), false)
    first.mark('session-abc')
    assert.equal(first.has('session-abc'), true, 'same store remembers')
    // A brand new store over the same directory is what a DSH restart looks like.
    const afterRestart = createReminderStore(options)
    assert.equal(afterRestart.has('session-abc'), true, 'the mark must survive the restart')
    assert.equal(afterRestart.has('session-other'), false, 'different conversations are independent')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R-M02 the key itself never reaches the disk', () => {
  const dir = tempDir()
  try {
    const store = createReminderStore(() => ({ home: dir, env: {}, config: { stateDir: dir } }))
    const secret = 'session-very-identifiable-id-1234567890'
    store.mark(secret)
    const raw = readFileSync(reminderMarksPath({ home: dir, config: { stateDir: dir } }), 'utf8')
    assert.equal(raw.includes(secret), false, 'the conversation key must not be stored')
    assert.equal(raw.includes(reminderMarkOf(secret)), true, 'only its hash is')
    // And no message text can appear either: this module never receives any.
    assert.equal(/[\u4e00-\u9fff]/.test(raw), false, 'no CJK text in the ledger')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R-M03 an unreadable ledger degrades to "not reminded", never throws', () => {
  const dir = tempDir()
  try {
    const path = reminderMarksPath({ home: dir, config: { stateDir: dir } })
    writeFileSync(path, '{not json')
    const store = createReminderStore(() => ({ home: dir, env: {}, config: { stateDir: dir } }))
    // A reminder is a courtesy: a broken ledger must not fail a turn.
    assert.doesNotThrow(() => store.has('x'))
    assert.doesNotThrow(() => store.mark('x'))
    assert.equal(store.has('x'), true, 'marking over a corrupt file still lands')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R-M04 the ledger is bounded and evicts oldest first', () => {
  const dir = tempDir()
  try {
    const store = createReminderStore(() => ({ home: dir, env: {}, config: { stateDir: dir } }))
    for (let i = 0; i < REMINDER_MARKS_MAX + 20; i += 1) store.mark('key-' + i)
    const state = JSON.parse(readFileSync(reminderMarksPath({ home: dir, config: { stateDir: dir } }), 'utf8'))
    const count = Object.keys(state.marks).length
    assert.ok(count <= REMINDER_MARKS_MAX, 'bounded: ' + count)
    assert.equal(store.has('key-0'), false, 'the oldest fell off')
    assert.equal(store.has('key-' + (REMINDER_MARKS_MAX + 19)), true, 'the newest is kept')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('R-M05 marks are stable and collision-free for distinct keys', () => {
  assert.equal(reminderMarkOf('a'), reminderMarkOf('a'))
  assert.notEqual(reminderMarkOf('a'), reminderMarkOf('b'))
  assert.equal(reminderMarkOf('a').length, 32)
  assert.match(reminderMarkOf('a'), /^[0-9a-f]{32}$/)
})
