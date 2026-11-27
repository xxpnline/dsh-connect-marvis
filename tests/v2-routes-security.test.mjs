/**
 * v2 Web route transport/security + shared-plumbing tests.
 *
 * Focus (not duplicated from tests/web-routes.test.mjs):
 *  - failure()'s non-enumerable string coercion and the exact JSON envelope.
 *  - safeMessage 200-char truncation, UUID and token/openid redaction.
 *  - parseDays strict /^\d+$/ semantics (rejects 0x10, 1e2, whitespace).
 *  - isLoopback's three independent checks (remoteAddress / Host / Origin).
 *  - sendJson headers, cacheStamp/sanitizeParam/errorObject/warning helpers.
 *  - uniform route envelopes, loopback ordering, model.label payload fields.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID, CONTEXT_WINDOW, refreshModelCatalog } from '../.v2-test/targets/models.js'
import { modelsPayload } from '../.v2-test/targets/web-routes-console.js'
import {
  DAYS_MAX,
  DAYS_MIN,
  TRANSPORT_CODES,
  cacheStamp,
  errorObject,
  failure,
  isLoopback,
  parseDays,
  safeMessage,
  sanitizeParam,
  sendJson,
  warning,
} from '../.v2-test/targets/web-routes-util.js'
import { ROUTE_PATHS, createWebRoutes, resetSummaryInflight } from '../.v2-test/targets/web-routes.js'

const NOW = Date.parse('2026-11-24T00:00:00.000Z')

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-v2-security-'))
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value },
    end(body) { this.body = body },
  }
}

function makeDeps(overrides = {}) {
  return {
    accountStore: { list: () => [], active: () => null },
    readIdentity: async () => ({ available: false }),
    resolveToken: async () => ({ token: null, host: '127.0.0.1', port: 10123, source: 'none' }),
    checkHealth: async () => ({ agentReady: true }),
    getWallet: async () => ({ avail_tokens: 1, total_tokens: 2, used_tokens: 1 }),
    peekWalletCache: () => null,
    recordSnapshot: async () => ({ created: true }),
    readSnapshotPoints: () => ({ points: [], source: 'none' }),
    now: () => NOW,
    ...overrides,
  }
}

function makeRoutes(overrides = {}) {
  resetSummaryInflight()
  const home = tempDir()
  return createWebRoutes({
    home,
    config: normalizeConfig({ stateDir: home, quotaGuardEnabled: false }),
    deps: makeDeps(overrides),
    locale: 'en',
  })
}

function req({ url = '/marvis/summary', method = 'GET', remote = '127.0.0.1', headers = {} } = {}) {
  return {
    method, url,
    headers: { host: '127.0.0.1:17801', ...headers },
    socket: { remoteAddress: remote },
  }
}

async function dispatch(routes, index, options = {}) {
  const res = makeRes()
  await routes[index].handler(req(options), res)
  return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null }
}

// ------------------------------------------------------------------ failure() envelope coercion

test('S01 failure() is a string-coercible envelope with a non-enumerable code object', () => {
  const result = failure('MARVIS_CUSTOM', 'detail text')
  assert.equal(result.ok, false)
  assert.deepEqual(Object.keys(result), ['ok', 'error'])
  assert.equal(result.error.code, 'MARVIS_CUSTOM')
  assert.equal(result.error.message, 'detail text')
  assert.equal(String(result.error), 'MARVIS_CUSTOM', 'legacy string concatenation must yield the code')
  assert.equal(result.error.valueOf(), 'MARVIS_CUSTOM')
  assert.equal(Number(result.error), NaN, 'valueOf returns a non-numeric code, so Number() is NaN')
  assert.deepEqual(Object.keys(result.error), ['code', 'message'], 'toString/valueOf must stay hidden')
  assert.equal(JSON.stringify(result), '{"ok":false,"error":{"code":"MARVIS_CUSTOM","message":"detail text"}}')
})

test('S02 failure() treats empty code, null message and numeric inputs defensively', () => {
  assert.equal(failure('', 'x').error.code, CODES.INTERNAL, 'empty code falls back to INTERNAL')
  assert.equal(failure('X', null).error.message, '', 'null message becomes the empty string')
  assert.equal(failure(undefined, undefined).error.code, CODES.INTERNAL)
  assert.equal(String(failure(123, 456).error), '123', 'numeric inputs are stringified')
  assert.equal(failure(123, 456).error.message, '456')
})

test('S03 errorObject() is a plain enumerable object (no hidden coercion)', () => {
  const obj = errorObject('CODE', 'msg')
  assert.deepEqual(obj, { code: 'CODE', message: 'msg' })
  assert.deepEqual(Object.keys(obj), ['code', 'message'])
  assert.equal(String(obj), '[object Object]', 'unlike failure(), this stays a plain object')
  assert.deepEqual(errorObject('', ''), { code: CODES.INTERNAL, message: '' })
})

// ------------------------------------------------------------------ safeMessage redaction

test('S04 safeMessage redacts UUIDs and token/openid assignments case-insensitively', () => {
  const uuid = '123e4567-e89b-12d3-a456-426614174000'
  const input = `connect ${uuid} token=abc123SECRET openid: open-id-value; retry`
  const out = safeMessage(input)
  assert.ok(!out.includes(uuid), 'UUID must be replaced')
  assert.ok(out.includes('<uuid>'))
  assert.ok(!out.includes('abc123SECRET'), 'token value must be replaced')
  assert.ok(!out.includes('open-id-value'), 'openid value must be replaced')
  assert.equal(out, 'connect <uuid> token=<redacted> openid=<redacted>; retry')
})

test('S05 safeMessage truncates to exactly 200 characters and handles non-strings', () => {
  const long = 'x'.repeat(250)
  assert.equal(safeMessage(long).length, 200)
  assert.equal(safeMessage(long), 'x'.repeat(200))
  assert.equal(safeMessage({ message: 'from message field' }), 'from message field')
  assert.equal(safeMessage({ other: 'ignored' }), '[object Object]', 'records without message stringify whole object')
  assert.equal(safeMessage(null), '')
  assert.equal(safeMessage(undefined), '')
  assert.equal(safeMessage(0), '0', 'falsy non-null scalar must still be rendered')
})

test('S06 warning() pairs a code with the sanitized message', () => {
  const result = warning('USAGE_UNAVAILABLE', 'token=supersecret')
  assert.deepEqual(Object.keys(result), ['code', 'message'])
  assert.equal(result.code, 'USAGE_UNAVAILABLE')
  assert.equal(result.message, 'token=<redacted>')
})

// ------------------------------------------------------------------ parseDays strictness

test('S07 parseDays defaults to 7 when the parameter is absent', () => {
  assert.equal(parseDays(new URL('http://localhost/marvis/summary')), 7)
  assert.equal(parseDays(new URL('http://localhost/marvis/summary'), { fallback: 14 }), 14)
})

test('S08 parseDays accepts only plain decimal integers in 1..90', () => {
  for (const [raw, expected] of [['1', 1], ['7', 7], ['90', 90], ['007', 7]]) {
    assert.equal(parseDays(new URL(`http://localhost/marvis/summary?days=${raw}`)), expected, `days=${raw}`)
  }
  for (const raw of ['0', '91', '00091']) {
    assert.throws(
      () => parseDays(new URL(`http://localhost/marvis/summary?days=${raw}`)),
      (err) => err instanceof MarvisError && err.code === CODES.CONFIG,
      `days=${raw} must throw CONFIG`,
    )
  }
})

test('S09 parseDays rejects Number()-acceptable shapes: hex, exponent, whitespace, signs, floats', () => {
  for (const raw of ['0x10', '1e2', '%203', '+3', '-3', '1.5', '', 'Infinity', 'NaN']) {
    const url = new URL(`http://localhost/marvis/summary?days=${raw}`)
    assert.throws(
      () => parseDays(url),
      (err) => err instanceof MarvisError && err.code === CODES.CONFIG,
      `days=${raw} must be rejected by the /^\\d+$/ guard`,
    )
  }
  assert.equal(DAYS_MIN, 1)
  assert.equal(DAYS_MAX, 90)
})

test('S10 parseDays honours custom min/max bounds in the error detail', () => {
  assert.equal(parseDays(new URL('http://localhost/x?days=10'), { min: 5, max: 20 }), 10)
  assert.throws(
    () => parseDays(new URL('http://localhost/x?days=4'), { min: 5, max: 20 }),
    (err) => err.message.includes('days must be an integer 5..20'),
  )
})

// ------------------------------------------------------------------ isLoopback three checks

test('S11 isLoopback accepts empty/absent connection fields', () => {
  assert.equal(isLoopback({}), true)
  assert.equal(isLoopback({ socket: {}, headers: {} }), true)
  assert.equal(isLoopback(null), true)
})

test('S12 isLoopback rejects a remote socket address that is not loopback', () => {
  for (const remote of ['192.168.1.10', '10.0.0.1', '::ffff:192.168.1.1']) {
    assert.equal(isLoopback({ socket: { remoteAddress: remote }, headers: { host: 'localhost' } }), false, remote)
  }
  for (const remote of ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']) {
    assert.equal(isLoopback({ socket: { remoteAddress: remote }, headers: { host: 'localhost' } }), true, remote)
  }
})

test('S13 isLoopback rejects a non-loopback Host header even from a loopback socket', () => {
  for (const host of ['example.com', 'attacker.test:8080', '[2001:db8::1]:443']) {
    assert.equal(isLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host } }), false, host)
  }
  for (const host of ['localhost', 'localhost:17801', '127.0.0.1:9000', '[::1]:1234']) {
    assert.equal(isLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host } }), true, host)
  }
})

test('S14 isLoopback rejects a non-loopback Origin header and malformed origins', () => {
  assert.equal(isLoopback({ headers: { origin: 'http://evil.example' } }), false)
  assert.equal(isLoopback({ headers: { origin: 'http://localhost:5173' } }), true)
  assert.equal(isLoopback({ headers: { origin: 'not-a-url' } }), false, 'unparseable origin fails closed')
  assert.equal(isLoopback({ headers: { origin: '' } }), true, 'empty origin is not a check')
})

test('S15 isLoopback enforces all three checks together (first failure wins)', () => {
  const base = { socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } }
  assert.equal(isLoopback(base), true)
  assert.equal(isLoopback({ ...base, socket: { remoteAddress: '8.8.8.8' } }), false)
  assert.equal(isLoopback({ ...base, headers: { ...base.headers, host: 'evil.com' } }), false)
  assert.equal(isLoopback({ ...base, headers: { ...base.headers, origin: 'http://evil.com' } }), false)
})

// ------------------------------------------------------------------ sendJson / cacheStamp / sanitizeParam

test('S16 sendJson writes the body, status and the three fixed security headers', () => {
  const res = makeRes()
  const body = sendJson(res, 418, { ok: false, n: 1 })
  assert.equal(res.statusCode, 418)
  assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['Cache-Control'], 'no-store')
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff')
  assert.equal(body, '{"ok":false,"n":1}\n', 'body is newline-terminated JSON')
  assert.equal(res.body, body)
})

test('S17 sendJson merges extra headers and lets them override the defaults', () => {
  const res = makeRes()
  sendJson(res, 405, { ok: false }, { Allow: 'POST', 'Cache-Control': 'max-age=0' })
  assert.equal(res.headers.Allow, 'POST')
  assert.equal(res.headers['Cache-Control'], 'max-age=0', 'extra headers win over defaults')
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff', 'other defaults remain')
})

test('S18 cacheStamp computes ISO cachedAt and strict stale boundary', () => {
  const t0 = Date.parse('2026-11-23T00:00:00.000Z')
  assert.deepEqual(cacheStamp(t0, t0 + 1000, 1000), { cachedAt: new Date(t0).toISOString(), stale: false })
  assert.equal(cacheStamp(t0, t0 + 1001, 1000).stale, true, 'stale is strictly greater than ttl')
  assert.equal(cacheStamp(0, t0, 1000).cachedAt, new Date(t0).toISOString(), 'non-positive at falls back to now')
  assert.equal(cacheStamp(NaN, t0, 1000).stale, false, 'invalid at => now => not stale')
  assert.equal(cacheStamp(t0, t0 + 5, -1).stale, true, 'non-positive ttl is treated as zero')
})

test('S19 sanitizeParam strips unsafe characters, truncates and falls back', () => {
  assert.equal(sanitizeParam('acc_12<script>-34', 'none'), 'acc_12script-34')
  assert.equal(sanitizeParam('   ', 'fallback'), 'fallback')
  assert.equal(sanitizeParam(null, 'fallback'), 'fallback')
  assert.equal(sanitizeParam('a'.repeat(100)).length, 64, 'values are capped at 64 chars')
  assert.equal(sanitizeParam('a-b_c.d:e'), 'a-b_c.d:e', 'safe punctuation is preserved')
})

// ------------------------------------------------------------------ transport codes + uniform envelopes

test('S20 TRANSPORT_CODES are stable frozen strings', () => {
  assert.deepEqual(TRANSPORT_CODES, {
    FORBIDDEN: 'MARVIS_FORBIDDEN',
    METHOD_NOT_ALLOWED: 'MARVIS_METHOD_NOT_ALLOWED',
    NOT_FOUND: 'MARVIS_NOT_FOUND',
    UNKNOWN_ACTION: 'MARVIS_UNKNOWN_ACTION',
  })
  assert.ok(Object.isFrozen(TRANSPORT_CODES))
})

test('S21 every error route emits the same {ok:false,error:{code,message}} envelope', async () => {
  const routes = makeRoutes()
  // 403 from the loopback guard.
  const forbidden = await dispatch(routes, 0, { remote: '8.8.8.8' })
  assert.equal(forbidden.status, 403)
  assert.deepEqual(Object.keys(forbidden.json), ['ok', 'error'])
  assert.deepEqual(Object.keys(forbidden.json.error), ['code', 'message'])
  assert.equal(forbidden.json.error.code, TRANSPORT_CODES.FORBIDDEN)
  // 405 from the method guard.
  const wrongMethod = await dispatch(routes, 0, { method: 'DELETE' })
  assert.equal(wrongMethod.status, 405)
  assert.deepEqual(Object.keys(wrongMethod.json.error), ['code', 'message'])
  assert.equal(wrongMethod.json.error.code, TRANSPORT_CODES.METHOD_NOT_ALLOWED)
  // 404 from the prefix catch-all.
  const notFound = await dispatch(routes, ROUTE_PATHS.length, { url: '/marvis/does-not-exist' })
  assert.equal(notFound.status, 404)
  assert.deepEqual(Object.keys(notFound.json.error), ['code', 'message'])
  assert.equal(notFound.json.error.code, TRANSPORT_CODES.NOT_FOUND)
})

test('S22 loopback guard runs before the method check and sets Allow on 403', async () => {
  const routes = makeRoutes()
  // A remote caller using a forbidden method still gets 403, not 405.
  const result = await dispatch(routes, 0, { remote: '203.0.113.9', method: 'DELETE' })
  assert.equal(result.status, 403)
  assert.equal(result.json.error.code, TRANSPORT_CODES.FORBIDDEN)
  assert.equal(result.headers.Allow, 'GET', 'Allow is present even on the 403 path')
  // And the prefix 404 path deliberately has NO Allow header, unlike the guard.
  const prefixForbidden = await dispatch(routes, ROUTE_PATHS.length, { remote: '203.0.113.9', method: 'DELETE' })
  assert.equal(prefixForbidden.status, 403)
  assert.equal(prefixForbidden.headers.Allow, undefined)
})

// ------------------------------------------------------------------ model.label / payload metadata

test('S23 modelsPayload exposes defaultModel metadata and guard-worded context window', () => {
  const payload = modelsPayload({ config: {}, locale: 'en' })
  assert.equal(payload.ok, true)
  assert.equal(payload.provider.id, 'marvis')
  assert.equal(payload.provider.defaultModel, DEFAULT_MODEL_ID)
  assert.equal(payload.contextNote, 'guard value, not a measured window')
  const defaultModel = payload.models.find((model) => model.default)
  assert.equal(defaultModel.id, DEFAULT_MODEL_ID)
  assert.equal(defaultModel.contextWindow, CONTEXT_WINDOW)
  assert.equal(defaultModel.maxTokens, DEFAULT_MAX_TOKENS)
  assert.equal(typeof defaultModel.description, 'string', 'the default model has a localized description')
  assert.ok(defaultModel.description.length > 0)
})

test('S25 modelsPayload reads the catalogue of the home it is given, not the ambient one', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-v2-models-home-'))
  const other = mkdtempSync(join(tmpdir(), 'marvis-v2-models-other-'))
  const payload = { code: 0, providers: [{ provider: 'marvis', plans: [{ enable: 1, models: [{ model_id: 'scoped', name: 'Scoped' }] }] }] }
  const written = await refreshModelCatalog({
    home,
    accessKey: 'k',
    timeoutMs: 500,
    cookieReader: async () => 'openid=a; accessToken=b',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) }),
  })
  assert.equal(written.ok, true, 'the refresh must succeed: ' + String(written.reason))

  const here = modelsPayload({ config: {}, locale: 'en', home, env: {} })
  assert.ok(here.models.some((model) => model.id === 'custom:scoped'), 'the home it was written to sees the model: ' + here.models.map((m) => m.id).join(','))

  const elsewhere = modelsPayload({ config: {}, locale: 'en', home: other, env: {} })
  assert.equal(elsewhere.models.some((model) => model.id === 'custom:scoped'), false, 'a different home must not see it')
})

test('S24 modelsPayload publishes custom models with prefixed ids and non-default flags', () => {
  const payload = modelsPayload({
    config: { customModels: [{ id: 'gpt-x', name: 'GPT X' }, { id: '', name: 'ignored' }] },
    locale: 'en',
  })
  const custom = payload.models.find((model) => model.id === 'custom:gpt-x')
  assert.ok(custom)
  assert.equal(custom.name, 'GPT X')
  assert.equal(custom.default, false, 'a custom model is never the default')
  assert.equal(custom.description, 'Marvis custom provider gpt-x')
  assert.equal(payload.models.some((model) => model.id === 'custom:'), false, 'empty ids are skipped')
  assert.equal(payload.models.filter((model) => model.default).length, 1, 'exactly one default')
})
