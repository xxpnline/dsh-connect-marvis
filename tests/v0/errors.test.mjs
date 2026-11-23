import test from 'node:test'
import assert from 'node:assert/strict'
import { CODES, MarvisError, codeForStatus, fromGatewayError, messageFor, toFailure } from '../../.v0-out/errors.js'
import { MarvisError as BaselineMarvisError } from '../../lib/errors.js'

// V0-R2 regression guard: the TS migration must not change the observable own-property
// shape of MarvisError. A bare `readonly retryAfterMs?: number` compiles to a runtime
// class field (`retryAfterMs;`), adding an own property absent from the v0.5.1 baseline.
test('U34 migrated MarvisError own-property shape equals the v0.5.1 baseline', () => {
  const baseline = new BaselineMarvisError(CODES.AUTH)
  const migrated = new MarvisError(CODES.AUTH)
  assert.deepEqual(Object.keys(migrated), Object.keys(baseline))
  assert.equal('retryAfterMs' in migrated, 'retryAfterMs' in baseline)

  const baselineWith = new BaselineMarvisError(CODES.RATE_LIMITED, { retryAfterMs: 5000 })
  const migratedWith = new MarvisError(CODES.RATE_LIMITED, { retryAfterMs: 5000 })
  assert.deepEqual(Object.keys(migratedWith), Object.keys(baselineWith))
  assert.equal(migratedWith.retryAfterMs, baselineWith.retryAfterMs)
})

test('U29 every code has both languages and a stable prefix', () => {
  for (const code of Object.values(CODES)) {
    assert.ok(messageFor(code, 'en').length > 10, code)
    assert.ok(messageFor(code, 'zh-CN').length > 5, code)
    assert.equal(new MarvisError(code).code, code)
  }
})

test('U30 status mapping: 401/403 → AUTH, 404 → UNREACHABLE, 402 → QUOTA, 429 → RATE_LIMITED, 5xx → GATEWAY_ERROR', () => {
  assert.equal(codeForStatus(401), CODES.AUTH)
  assert.equal(codeForStatus(403), CODES.AUTH)
  assert.equal(codeForStatus(404), CODES.UNREACHABLE)
  assert.equal(codeForStatus(402), CODES.QUOTA)
  assert.equal(codeForStatus(429), CODES.RATE_LIMITED)
  assert.equal(codeForStatus(500), CODES.GATEWAY_ERROR)
})

test('U31 gateway ok=false payloads fold into quota/context/auth codes', () => {
  assert.equal(fromGatewayError({ code: 1001, message: 'insufficient credit balance' }).code, CODES.QUOTA)
  assert.equal(fromGatewayError({ code: 400, message: 'context length exceeded' }).code, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(fromGatewayError({ code: 401, message: 'token invalid' }).code, CODES.AUTH)
  assert.equal(fromGatewayError({ code: 907, message: 'weird' }).code, CODES.GATEWAY_ERROR)
  assert.match(fromGatewayError({ code: 907, message: 'weird' }).detail, /907: weird/)
})

test('U32 toFailure produces the DSH LlmFailure shape without stack traces', () => {
  const failure = toFailure(new MarvisError(CODES.AUTH, { status: 401, detail: '401' }), 'zh-CN')
  assert.equal(failure.code, CODES.AUTH)
  assert.equal(failure.status, 401)
  assert.match(failure.message, /拒绝了凭据/)
  assert.equal(failure.stack, undefined)
  assert.equal(toFailure(new Error('kaput'), 'en').code, CODES.INTERNAL)
  assert.equal(toFailure('plain').message, 'plain')
})

test('U33 localized() returns the matching variant and detail is appended', () => {
  const error = new MarvisError(CODES.TIMEOUT, { detail: 'idle timeout' })
  assert.match(error.localized('en'), /did not answer in time/)
  assert.match(error.localized('zh-CN'), /响应超时/)
  assert.match(error.localized('en'), /\[idle timeout\]/)
  assert.equal(error.retryable, false)
})
