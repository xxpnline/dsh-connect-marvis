/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.13 R24 — the activity log must not be the one place a token survives.
 *
 * `appendActivity` allow-lists primitive fields and scrubs the *text*: UUIDs, `tok_…`-shaped
 * prefixes, and `token=…` assignments. What it never checked is the *shape* of the secret it is
 * asked to record. Two of the fields the cloud actions write are user-supplied:
 *
 *   - `account-use` records `ref`, the value the caller sent to pick an account;
 *   - `pool-policy` records the whole action body.
 *
 * Both go through `sanitizeParam`/`normalizePolicy` on the way in, so neither *currently* carries
 * a token — but the log is append-only, lives in the state directory forever, and is read by the
 * console and by anyone the user hands a diagnostics dump to. A future caller adding one field,
 * or a future route forwarding a body it did not sanitise, turns this into a plaintext credential
 * file with a friendly name. The scrubber's own rules prove the author expected secrets here; they
 * just only recognised the `token=` spelling.
 *
 * The fix is a shape test applied to every string value before it is written: anything long,
 * high-entropy and unbroken is replaced regardless of what it is called. Tokens in this ecosystem
 * are 36-character UUIDs (already covered), 300+ character uskeys, and 32+ character hex or
 * base64url strings. Legitimate short fields — `quota`, `main-auto`, `清`, a tail like `kMt8` —
 * are unaffected, which is what makes the rule safe to apply blindly.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { appendActivity, activityPath, scrubText } from '../.v2-test/targets/activity.js'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-activity-'))
  return { home, env: {}, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

/** Every value the log actually stored, flattened. */
function storedValues(box) {
  const text = readFileSync(activityPath(box.home, box.env), 'utf8')
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

test('R24a: a long opaque secret in a user-supplied field is not written verbatim', () => {
  const box = sandbox()
  try {
    const secret = 'a'.repeat(400)
    appendActivity(box.home, 'account-use', { ref: secret }, { env: box.env })
    const [entry] = storedValues(box)
    assert.equal(entry.ref === secret, false, 'a 400-character opaque string must not survive')
    assert.ok(String(entry.ref).length < 400)
  } finally {
    box.dispose()
  }
})

test('R24b: the shapes this ecosystem actually issues are redacted whatever the field is called', () => {
  const box = sandbox()
  try {
    const shapes = {
      uskey: 'Z'.repeat(524),
      hex32: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      base64: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      uuid: '70e97f6e-5f5c-4591-b71a-7a8c624babf4',
    }
    appendActivity(box.home, 'account-use', { fields: undefined, ...shapes }, { env: box.env })
    const [entry] = storedValues(box)
    for (const [key, value] of Object.entries(shapes)) {
      assert.equal(entry[key] === value, false, `${key} must be redacted`)
    }
  } finally {
    box.dispose()
  }
})

test('R24c: short legitimate values survive — the rule must not eat the log', () => {
  const box = sandbox()
  try {
    appendActivity(box.home, 'pool-policy', {
      autoSwitch: false,
      model: 'main-auto',
      tail: 'kMt8',
      label: '清',
      quota: 10000000,
      reason: 'MARVIS_RISK_BLOCKED',
    }, { env: box.env })
    const [entry] = storedValues(box)
    assert.equal(entry.autoSwitch, false)
    assert.equal(entry.model, 'main-auto')
    assert.equal(entry.tail, 'kMt8')
    assert.equal(entry.label, '清')
    assert.equal(entry.quota, 10000000)
    assert.equal(entry.reason, 'MARVIS_RISK_BLOCKED')
  } finally {
    box.dispose()
  }
})

test('R24d: scrubText stays a pure string function with the same three rules it documents', () => {
  // `scrubText` is exported and used by callers that are not the activity log; its contract must
  // not change shape while the log gains a stricter pass. Long secrets are the new rule; the old
  // three keep working.
  assert.equal(scrubText('token=abcdef'), 'token=<redacted>')
  assert.match(scrubText('id 70e97f6e-5f5c-4591-b71a-7a8c624babf4 ok'), /<uuid>/)
  assert.match(scrubText('mv_abcdefghijklmnop'), /<token>/)
  assert.ok(scrubText('x'.repeat(900)).length <= 400, 'scrubText still bounds its output')
  // The bound and the redaction are different rules: a long *sentence* is truncated to 400, a
  // long *token* is replaced. Both must keep working, and the test above only proves the first.
  assert.equal(scrubText('word '.repeat(200)).length, 400)
})
