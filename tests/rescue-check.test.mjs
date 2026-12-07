/**
 * R-DIAG: the auto-fold diagnostics verdict (v1.27.3).
 *
 * v1.25.0's rescue did nothing for two versions and said nothing about it: the host
 * `compaction` service is unreachable from the host plane on dsh-web-app profiles, the rescue
 * returned false at its first gate, and the refusal text pointed at the conversation. This
 * verdict is the answer to "which folding path will actually run".
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { rescueServicesVerdict } from '../.v2-test/targets/rescue-check.js'

test('R-DIAG01 all three host services reachable reports the host transaction', () => {
  const verdict = rescueServicesVerdict(() => ({ meter: true, compaction: true, agents: true }))
  assert.equal(verdict.id, 'rescue.services')
  assert.equal(verdict.level, 'ok')
  assert.match(verdict.detail, /宿主压缩服务可用/)
  assert.match(verdict.detail, /compaction/, 'the user can see WHICH path runs')
})

test('R-DIAG02 the preset-scoped compaction is normal, not a fault', () => {
  // This is the dsh-web-app case, i.e. most installs. It must not read like a broken setup.
  const verdict = rescueServicesVerdict(() => ({ meter: true, compaction: false, agents: true }))
  assert.equal(verdict.level, 'ok', 'a missing host compaction service is not a warning')
  assert.match(verdict.detail, /2\/3/)
  assert.match(verdict.detail, /本地折叠/, 'and the fallback must be named')
  assert.match(verdict.detail, /不影响使用/)
})

test('R-DIAG03 a probe that cannot run degrades quietly', () => {
  const absent = rescueServicesVerdict(undefined)
  assert.equal(absent.level, 'ok')
  assert.ok(absent.detail.length > 0)

  const throwing = rescueServicesVerdict(() => { throw new Error('boom') })
  assert.equal(throwing.level, 'warn')
  assert.match(throwing.detail, /无法读取/)
  // A verdict must never throw into the diagnostics tab.
  assert.doesNotThrow(() => rescueServicesVerdict(() => null))
})

test('R-DIAG04 every verdict is renderable', () => {
  for (const source of [
    () => ({ meter: true, compaction: true, agents: true }),
    () => ({ meter: false, compaction: false, agents: false }),
    () => ({ meter: true, compaction: false, agents: true }),
    () => null,
    undefined,
  ]) {
    const verdict = rescueServicesVerdict(source)
    for (const field of ['id', 'level', 'label', 'labelEn', 'detail']) {
      assert.equal(typeof verdict[field], 'string', field)
      assert.ok(verdict[field].length > 0, field + ' must not be empty')
    }
  }
})
