import assert from 'node:assert/strict'
import test from 'node:test'

import { isRecord } from '../.v2-test/targets/util.js'

/**
 * U01 — the one guard the whole bundle shares.
 *
 * Ten runtime modules and four client modules used to carry their own copy, and the copies had
 * already drifted (only `cloud-accounts.ts` rejected arrays). These tests pin the contract the
 * merged copy promises, so the drift cannot come back unnoticed.
 */
test('U01 isRecord accepts plain objects only', () => {
  assert.equal(isRecord({}), true)
  assert.equal(isRecord({ a: 1 }), true)
  assert.equal(isRecord(Object.create(null)), true)

  // Everything that is not an object.
  assert.equal(isRecord(null), false)
  assert.equal(isRecord(undefined), false)
  assert.equal(isRecord(1), false)
  assert.equal(isRecord('x'), false)
  assert.equal(isRecord(true), false)

  // Arrays are objects in JavaScript but never record-shaped payloads; every call site reads
  // named keys, so letting an array through would only turn a parse error into a silent miss.
  assert.equal(isRecord([]), false)
  assert.equal(isRecord([{ a: 1 }]), false)

  // Functions are object-like to typeof but carry no data.
  assert.equal(isRecord(() => {}), false)
})
