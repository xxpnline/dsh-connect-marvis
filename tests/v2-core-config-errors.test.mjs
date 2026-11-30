/**
 * v2 core deep-dive regression suite — config normalization, protocol helpers and error taxonomy.
 *
 * Every test drives the real ported module through `.v2-test/targets/<module>.js`.
 * The suite is intentionally exhaustive: each branch, boundary, malformed-input and
 * error path gets a named test with concrete assertions derived from the shipped
 * implementation, not from a re-implementation inside the test file.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CODES, MarvisError, fromGatewayError, codeForStatus, toFailure } from '../.v2-test/targets/errors.js'
import { normalizeConfig, DEFAULTS as CONFIG_DEFAULTS, Config, envDefaults } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const NOW = Date.parse('2026-11-24T04:00:00.000Z')

// ---- shared helper: the first frame of a gateway turn (used by a few error tests) ----
function evt(data) {
  return { type: 'event', event: 'ag_ui_event', data }
}

import { gatewayUrl, healthUrl, makeRequest, isAck, isEvent, ackOk, ackPayload, ackError, belongsToTurn, textDelta, toTokenUsage, sameTurn } from '../.v2-test/targets/protocol.js'
import { maskToken, resolveToken } from '../.v2-test/targets/tokens.js'
import { MarvisError as Err2, messageFor, dshCodeFor, RETRYABLE_CODES, DSH_CODES } from '../.v2-test/targets/errors.js'

test("C01 empty input produces the frozen defaults unchanged", () => {
const c = normalizeConfig({})
  assert.equal(c.gatewayHost, '127.0.0.1')
  assert.equal(c.gatewayPort, 10123)
  assert.equal(c.gatewayToken, '')
  assert.equal(c.cdpPort, 9222)
  assert.equal(c.autoDiscover, true)
  assert.equal(c.reuseConversation, true)
  assert.equal(c.requestTimeoutMs, 180000)
  assert.equal(c.idleTimeoutMs, 60000)
  assert.equal(c.connectTimeoutMs, 10000)
  assert.equal(c.ackTimeoutMs, 15000)
  assert.equal(c.showReasoning, false)
  assert.equal(c.imageInput, false)
  assert.equal(c.locale, 'auto')
  assert.equal(c.quotaGuardEnabled, true)
  assert.equal(c.quotaMinAvail, 1000)
  assert.equal(c.quotaTtlMs, 60000)
  assert.equal(c.maxRetries, 1)
  assert.deepEqual(c.customModels, [])
  assert.equal(c.limiterEnabled, true)
  assert.equal(c.maxConcurrent, 1)
  assert.equal(c.minIntervalMs, 1500)
  assert.equal(c.jitterMs, 400)
  assert.equal(c.maxRequestsPerMinute, 20)
  assert.equal(c.backoffBaseMs, 1000)
  assert.equal(c.backoffMaxMs, 60000)
  assert.equal(c.rateLimitCircuitThreshold, 3)
  assert.deepEqual(c.cooldownStepsMs, [60000, 300000, 900000])
  assert.equal(c.budgetEnabled, true)
  assert.equal(c.budgetDailyTokens, 0)
  assert.equal(c.budgetFailClosed, true)
  assert.equal(c.stateDir, '')
  assert.equal(c.failoverOnAuth, true)
  assert.equal(c.failoverOnQuota, true)
  assert.equal(c.failoverOnRateLimit, true)
  assert.equal(c.autoSwitch, true)
  assert.equal(c.maxSwitchesPerCall, 2)
  assert.equal(c.usageRefreshMs, 300000)
  assert.equal(c.quotaLowPct, 5)
})

test("C02 null/undefined/non-object inputs never throw and use defaults", () => {
for (const bad of [null, undefined, 42, 'x', [], true]) {
    const c = normalizeConfig(bad)
    assert.equal(c.gatewayHost, '127.0.0.1')
    assert.equal(c.budgetDailyTokens, 0)
  }
})

test("C03 gatewayHost keeps non-empty strings and falls back on empty/whitespace", () => {
assert.equal(normalizeConfig({ gatewayHost: 'localhost' }).gatewayHost, 'localhost')
  assert.equal(normalizeConfig({ gatewayHost: '' }).gatewayHost, '127.0.0.1')
  assert.equal(normalizeConfig({ gatewayHost: 123 }).gatewayHost, '127.0.0.1')
})

test("C04 numeric ports use toInt with a positive-finite guard", () => {
assert.equal(normalizeConfig({ gatewayPort: 9999 }).gatewayPort, 9999)
  assert.equal(normalizeConfig({ gatewayPort: 0 }).gatewayPort, 10123)
  assert.equal(normalizeConfig({ gatewayPort: -5 }).gatewayPort, 10123)
  assert.equal(normalizeConfig({ gatewayPort: 1.9 }).gatewayPort, 1)
  assert.equal(normalizeConfig({ gatewayPort: '7000' }).gatewayPort, 7000)
  assert.equal(normalizeConfig({ gatewayPort: 'not-a-port' }).gatewayPort, 10123)
})

test("C05 cdpPort uses the same positive-integer coercion", () => {
assert.equal(normalizeConfig({ cdpPort: 9333 }).cdpPort, 9333)
  assert.equal(normalizeConfig({ cdpPort: -1 }).cdpPort, 9222)
  assert.equal(normalizeConfig({ cdpPort: NaN }).cdpPort, 9222)
})

test("C06 boolean flags only accept true/false with false as the override", () => {
for (const key of ['autoDiscover', 'reuseConversation', 'limiterEnabled', 'budgetEnabled', 'budgetFailClosed', 'failoverOnAuth', 'failoverOnQuota', 'failoverOnRateLimit', 'autoSwitch']) {
    assert.equal(normalizeConfig({ [key]: false })[key], false, key)
    assert.equal(normalizeConfig({ [key]: true })[key], true, key)
    assert.equal(normalizeConfig({ [key]: 'false' })[key], true, key)
    assert.equal(normalizeConfig({ [key]: 0 })[key], true, key)
  }
  for (const key of ['showReasoning', 'imageInput']) {
    assert.equal(normalizeConfig({ [key]: true })[key], true, key)
    assert.equal(normalizeConfig({ [key]: 1 })[key], false, key)
  }
})

test("C07 locale accepts only zh-CN and en, everything else is auto", () => {
assert.equal(normalizeConfig({ locale: 'zh-CN' }).locale, 'zh-CN')
  assert.equal(normalizeConfig({ locale: 'en' }).locale, 'en')
  for (const bad of ['fr', 'ZH-CN', 'EN', '', null, 42]) assert.equal(normalizeConfig({ locale: bad }).locale, 'auto')
})

test("C08 gatewayToken keeps any string including empty", () => {
assert.equal(normalizeConfig({ gatewayToken: 'tok' }).gatewayToken, 'tok')
  assert.equal(normalizeConfig({ gatewayToken: '  ' }).gatewayToken, '  ')
  assert.equal(normalizeConfig({ gatewayToken: 42 }).gatewayToken, '')
})

test("C09 quotaGuard nested object wins over flat legacy keys", () => {
assert.equal(normalizeConfig({ quotaGuardEnabled: true, quotaGuard: { enabled: false } }).quotaGuardEnabled, false)
  assert.equal(normalizeConfig({ quotaMinAvail: 10, quotaGuard: { minAvail: 99 } }).quotaMinAvail, 99)
  assert.equal(normalizeConfig({ quotaTtlMs: 10, quotaGuard: { ttlMs: 99 } }).quotaTtlMs, 99)
  assert.equal(normalizeConfig({ quotaGuard: 'bad' }).quotaGuardEnabled, true)
})

test("C10 quotaGuard.enabled=false disables even when the flat flag is true", () => {
assert.equal(normalizeConfig({ quotaGuardEnabled: true, quotaGuard: { enabled: false } }).quotaGuardEnabled, false)
})

test("C11 maxRetries clamps to 0..5 and falls back for non-numeric", () => {
assert.equal(normalizeConfig({ maxRetries: 0 }).maxRetries, 0)
  assert.equal(normalizeConfig({ maxRetries: -1 }).maxRetries, 0)
  assert.equal(normalizeConfig({ maxRetries: 4 }).maxRetries, 4)
  assert.equal(normalizeConfig({ maxRetries: 99 }).maxRetries, 5)
  assert.equal(normalizeConfig({ maxRetries: 3.9 }).maxRetries, 3.9)
  assert.equal(normalizeConfig({ maxRetries: 'x' }).maxRetries, 1)
})

test("C12 customModels filters malformed rows and normalizes id/name/imageInput", () => {
const c = normalizeConfig({ customModels: [
    { id: ' m1 ', name: ' Model One ', imageInput: true },
    { id: 'm2', imageInput: false },
    { id: '', name: 'empty' },
    { name: 'no id' },
    null,
    42,
    { id: 7 },
  ] })
  assert.equal(c.customModels.length, 2)
  assert.deepEqual(c.customModels[0], { id: 'm1', name: 'Model One', imageInput: true })
  assert.deepEqual(c.customModels[1], { id: 'm2', name: 'm2', imageInput: false })
})

test("C13 maxConcurrent clamps to 1..10", () => {
assert.equal(normalizeConfig({ maxConcurrent: 0 }).maxConcurrent, 1)
  assert.equal(normalizeConfig({ maxConcurrent: -3 }).maxConcurrent, 1)
  assert.equal(normalizeConfig({ maxConcurrent: 5.8 }).maxConcurrent, 5)
  assert.equal(normalizeConfig({ maxConcurrent: 11 }).maxConcurrent, 10)
  assert.equal(normalizeConfig({ maxConcurrent: 'x' }).maxConcurrent, 1)
})

test("C14 minIntervalMs clamps to 0..60000", () => {
assert.equal(normalizeConfig({ minIntervalMs: 0 }).minIntervalMs, 0)
  assert.equal(normalizeConfig({ minIntervalMs: -5 }).minIntervalMs, 0)
  assert.equal(normalizeConfig({ minIntervalMs: 60001 }).minIntervalMs, 60000)
  assert.equal(normalizeConfig({ minIntervalMs: 1234.9 }).minIntervalMs, 1234)
  assert.equal(normalizeConfig({ minIntervalMs: 'x' }).minIntervalMs, 1500)
})

test("C15 jitterMs clamps to 0..5000", () => {
assert.equal(normalizeConfig({ jitterMs: 0 }).jitterMs, 0)
  assert.equal(normalizeConfig({ jitterMs: -1 }).jitterMs, 0)
  assert.equal(normalizeConfig({ jitterMs: 5001 }).jitterMs, 5000)
  assert.equal(normalizeConfig({ jitterMs: 'x' }).jitterMs, 400)
})

test("C16 maxRequestsPerMinute clamps to 1..600", () => {
assert.equal(normalizeConfig({ maxRequestsPerMinute: 0 }).maxRequestsPerMinute, 1)
  assert.equal(normalizeConfig({ maxRequestsPerMinute: 601 }).maxRequestsPerMinute, 600)
  assert.equal(normalizeConfig({ maxRequestsPerMinute: 37.9 }).maxRequestsPerMinute, 37)
})

test("C17 backoffBaseMs clamps to 50..60000", () => {
assert.equal(normalizeConfig({ backoffBaseMs: 0 }).backoffBaseMs, 50)
  assert.equal(normalizeConfig({ backoffBaseMs: 49 }).backoffBaseMs, 50)
  assert.equal(normalizeConfig({ backoffBaseMs: 250 }).backoffBaseMs, 250)
  assert.equal(normalizeConfig({ backoffBaseMs: 70000 }).backoffBaseMs, 60000)
})

test("C18 backoffMaxMs is clamped to at least backoffBaseMs and at most 600000", () => {
assert.equal(normalizeConfig({ backoffMaxMs: 10 }).backoffMaxMs, 1000)
  assert.equal(normalizeConfig({ backoffMaxMs: 10, backoffBaseMs: 5000 }).backoffMaxMs, 5000)
  assert.equal(normalizeConfig({ backoffMaxMs: 999999 }).backoffMaxMs, 600000)
})

test("C19 rateLimitCircuitThreshold clamps to 1..10", () => {
assert.equal(normalizeConfig({ rateLimitCircuitThreshold: 0 }).rateLimitCircuitThreshold, 1)
  assert.equal(normalizeConfig({ rateLimitCircuitThreshold: 11 }).rateLimitCircuitThreshold, 10)
})

test("C20 cooldownStepsMs sorts, floors and drops invalid entries", () => {
assert.deepEqual(normalizeConfig({ cooldownStepsMs: [900000, 100, 300000, -1, 0, '200', 'x', 50.9] }).cooldownStepsMs, [50, 100, 200, 300000, 900000])
})

test("C21 cooldownStepsMs falls back to defaults when all entries are invalid", () => {
assert.deepEqual(normalizeConfig({ cooldownStepsMs: [0, -1, 'x', null] }).cooldownStepsMs, [60000, 300000, 900000])
  assert.deepEqual(normalizeConfig({ cooldownStepsMs: 'x' }).cooldownStepsMs, [60000, 300000, 900000])
})

test("C22 budgetDailyTokens clamps to 0..100000000", () => {
  // v1.18: 0 is the documented "no local ceiling" value, so it must survive normalisation.
  assert.equal(normalizeConfig({ budgetDailyTokens: 0 }).budgetDailyTokens, 0)
  assert.equal(normalizeConfig({ budgetDailyTokens: -10 }).budgetDailyTokens, 0)
  assert.equal(normalizeConfig({ budgetDailyTokens: 500 }).budgetDailyTokens, 500)
  assert.equal(normalizeConfig({ budgetDailyTokens: 1e9 }).budgetDailyTokens, 1e8)
})

test("C23 maxSwitchesPerCall clamps to 0..5", () => {
assert.equal(normalizeConfig({ maxSwitchesPerCall: 0 }).maxSwitchesPerCall, 0)
  assert.equal(normalizeConfig({ maxSwitchesPerCall: 9 }).maxSwitchesPerCall, 5)
  assert.equal(normalizeConfig({ maxSwitchesPerCall: -1 }).maxSwitchesPerCall, 0)
})

test("C24 usageRefreshMs clamps to 1000..86400000", () => {
assert.equal(normalizeConfig({ usageRefreshMs: 0 }).usageRefreshMs, 1000)
  assert.equal(normalizeConfig({ usageRefreshMs: 999999999 }).usageRefreshMs, 86400000)
})

test("C25 quotaLowPct clamps to 0..100", () => {
assert.equal(normalizeConfig({ quotaLowPct: -5 }).quotaLowPct, 0)
  assert.equal(normalizeConfig({ quotaLowPct: 3.9 }).quotaLowPct, 3)
  assert.equal(normalizeConfig({ quotaLowPct: 101 }).quotaLowPct, 100)
})

test("C26 stateDir trims strings and ignores non-strings", () => {
assert.equal(normalizeConfig({ stateDir: ' /tmp/foo ' }).stateDir, '/tmp/foo')
  assert.equal(normalizeConfig({ stateDir: 42 }).stateDir, '')
  assert.equal(normalizeConfig({ stateDir: null }).stateDir, '')
})

test("C27 the clamped side-channel is always present", () => {
const c = normalizeConfig({})
  assert.ok(c.clamped && typeof c.clamped === 'object')
  assert.equal(c.clamped.maxConcurrent, undefined)
})

test("C28 DEFAULTS is frozen and cannot be mutated by callers", () => {
assert.ok(Object.isFrozen(CONFIG_DEFAULTS))
  const c = normalizeConfig({})
  c.maxConcurrent = 99
  assert.equal(CONFIG_DEFAULTS.maxConcurrent, 1)
  assert.equal(normalizeConfig({}).maxConcurrent, 1)
})

test("C29 Config is callable, stringifies and exposes a schema dict", () => {
assert.equal(Config({ gatewayPort: 1234 }).gatewayPort, 1234)
  assert.equal(Config.toString(), 'MarvisProviderConfig')
  const dict = Config.dict()
  assert.equal(dict.gatewayPort, 'number')
  assert.equal(dict.locale, "'auto' | 'zh-CN' | 'en'")
  assert.equal(dict.maxSwitchesPerCall, 'integer 0..5')
})

test("C30 Config[\"~standard\"] validates and merges env defaults", () => {
const result = Config['~standard'].validate({ gatewayPort: 7777 })
  assert.equal(result.value.gatewayPort, 7777)
  assert.ok(result.issues === undefined)
})

test("C31 envDefaults reads host/port/token from MARVIS_* variables", () => {
const env = { MARVIS_GATEWAY_HOST: 'example.local', MARVIS_GATEWAY_PORT: '8123', MARVIS_GATEWAY_TOKEN: 'env-token' }
  assert.deepEqual(envDefaults(env), { gatewayHost: 'example.local', gatewayPort: 8123, gatewayToken: 'env-token' })
})

test("C32 envDefaults rejects out-of-range ports and ignores empty values", () => {
assert.deepEqual(envDefaults({ MARVIS_GATEWAY_PORT: '0' }), {})
  assert.deepEqual(envDefaults({ MARVIS_GATEWAY_PORT: '70000' }), {})
  assert.deepEqual(envDefaults({ MARVIS_GATEWAY_PORT: 'abc' }), {})
  assert.deepEqual(envDefaults({ MARVIS_GATEWAY_HOST: '' }), {})
  assert.deepEqual(envDefaults({ MARVIS_GATEWAY_TOKEN: '' }), {})
})

test("C33 repeated normalizeConfig calls are pure (no shared mutable arrays)", () => {
const a = normalizeConfig({})
  const b = normalizeConfig({})
  a.cooldownStepsMs.push(1)
  a.customModels.push({ id: 'x' })
  assert.deepEqual(b.cooldownStepsMs, [60000, 300000, 900000])
  assert.deepEqual(b.customModels, [])
})

test("C34 timeouts preserve positive integers from strings", () => {
const c = normalizeConfig({ requestTimeoutMs: '20000', idleTimeoutMs: '5000', connectTimeoutMs: '2000', ackTimeoutMs: '3000' })
  assert.equal(c.requestTimeoutMs, 20000)
  assert.equal(c.idleTimeoutMs, 5000)
  assert.equal(c.connectTimeoutMs, 2000)
  assert.equal(c.ackTimeoutMs, 3000)
})

test("C35 numeric NaN/Infinity never leak into normalized config", () => {
const c = normalizeConfig({ gatewayPort: NaN, cdpPort: Infinity, maxConcurrent: NaN, jitterMs: Infinity, budgetDailyTokens: NaN })
  assert.equal(c.gatewayPort, 10123)
  assert.equal(c.cdpPort, 9222)
  assert.equal(c.maxConcurrent, 1)
  assert.equal(c.jitterMs, 400)
  assert.equal(c.budgetDailyTokens, 0)
})

test("P01 gatewayUrl encodes the token and uses the default host/port", async () => {
assert.equal(gatewayUrl({ token: 'abc' }), 'ws://127.0.0.1:10123/?token=abc')
})

test("P02 gatewayUrl encodes special characters in the token", async () => {
assert.equal(gatewayUrl({ token: 'a b&c=d' }), 'ws://127.0.0.1:10123/?token=a%20b%26c%3Dd')
})

test("P03 gatewayUrl respects a custom host, port and scheme", async () => {
assert.equal(gatewayUrl({ host: 'localhost', port: 9999, token: 't', scheme: 'wss' }), 'wss://localhost:9999/?token=t')
})

test("P04 healthUrl uses http by default and the /health path", async () => {
assert.equal(healthUrl({ token: 'tok' }), 'http://127.0.0.1:10123/health?token=tok')
})

test("P05 healthUrl respects a custom scheme and escapes the token", async () => {
assert.equal(healthUrl({ host: 'h', port: 1, token: 'x/y', scheme: 'https' }), 'https://h:1/health?token=x%2Fy')
})

test("P06 makeRequest builds a request envelope with monotonic ids", async () => {
const a = makeRequest('agent.run', { message: 'hi' })
  const b = makeRequest('token.wallet')
  assert.equal(a.type, 'request')
  assert.equal(a.event, 'agent.run')
  assert.deepEqual(a.payload, { message: 'hi' })
  assert.match(a.requestId, /^dsh_[0-9a-z]+_[0-9a-z]+$/)
  assert.notEqual(a.requestId, b.requestId)
})

test("P07 makeRequest honours a custom prefix and defaults the payload", async () => {
const r = makeRequest('ping', undefined, 'custom')
  assert.match(r.requestId, /^custom_/)
  assert.deepEqual(r.payload, {})
})

test("P08 isAck requires type=request-independent ack frame with a string id", async () => {
assert.equal(isAck({ type: 'ack', requestId: 'r1' }), true)
  assert.equal(isAck({ type: 'ack', requestId: 1 }), false)
  assert.equal(isAck({ type: 'event', requestId: 'r1' }), false)
  assert.equal(isAck(null), false)
  assert.equal(isAck(undefined), false)
})

test("P09 isEvent requires type=event, event name and an object data field", async () => {
assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: {} }), true)
  assert.equal(isEvent({ type: 'event', event: 'other', data: {} }), false)
  assert.equal(isEvent({ type: 'event', event: 'ag_ui_event' }), false)
  assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: null }), false)
})

test("P10 isEvent accepts a custom event name", async () => {
assert.equal(isEvent({ type: 'event', event: 'custom', data: { x: 1 } }, 'custom'), true)
  assert.equal(isEvent({ type: 'event', event: 'custom', data: {} }, 'ag_ui_event'), false)
})

test("P11 ackOk only trusts data.ok === true", async () => {
assert.equal(ackOk({ data: { ok: true } }), true)
  assert.equal(ackOk({ data: { ok: false } }), false)
  assert.equal(ackOk({ data: { ok: 1 } }), false)
  assert.equal(ackOk({ data: {} }), false)
  assert.equal(ackOk(null), false)
})

test("P12 ackPayload reads data.data and defaults to an empty object", async () => {
assert.deepEqual(ackPayload({ data: { data: { conversation_id: 'c1' } } }), { conversation_id: 'c1' })
  assert.deepEqual(ackPayload({ data: {} }), {})
  assert.deepEqual(ackPayload(null), {})
})

test("P13 ackError extracts code/message with UNKNOWN fallbacks", async () => {
assert.deepEqual(ackError({ data: { error: { code: 'E', message: 'M' } } }), { code: 'E', message: 'M' })
  assert.deepEqual(ackError({ data: { error: {} } }), { code: 'UNKNOWN', message: 'gateway returned ok=false' })
  assert.deepEqual(ackError(null), { code: 'UNKNOWN', message: 'gateway returned ok=false' })
})

test("P14 belongsToTurn requires an event and at least one matching id", async () => {
const frame = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1', response_id: 'r1' } }
  assert.equal(belongsToTurn(frame, { conversationId: 'c1' }), true)
  assert.equal(belongsToTurn(frame, { responseId: 'r1' }), true)
  assert.equal(belongsToTurn(frame, {}), false)
  assert.equal(belongsToTurn(null, { conversationId: 'c1' }), false)
})

test("P15 belongsToTurn rejects a mismatched id even when the other matches", async () => {
const frame = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1', response_id: 'r1' } }
  assert.equal(belongsToTurn(frame, { conversationId: 'other', responseId: 'r1' }), false)
  assert.equal(belongsToTurn(frame, { conversationId: 'c1', responseId: 'other' }), false)
})

test("P16 belongsToTurn ignores a missing id on the frame when the other matches", async () => {
const frame = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1' } }
  assert.equal(belongsToTurn(frame, { responseId: 'r1', conversationId: 'c1' }), true)
})

test("P17 textDelta returns only string deltas", async () => {
assert.equal(textDelta({ delta: 'hello' }), 'hello')
  assert.equal(textDelta({ delta: '' }), '')
  assert.equal(textDelta({ delta: 42 }), '')
  assert.equal(textDelta({ delta: null }), '')
  assert.equal(textDelta(null), '')
})

test("P18 toTokenUsage subtracts cached tokens from input", async () => {
assert.deepEqual(toTokenUsage({ input_tokens: 100, cached_tokens: 30, output_tokens: 7 }), { inputTokens: 70, outputTokens: 7, cacheReadTokens: 30 })
})

test("P19 toTokenUsage clamps negative input at zero", async () => {
assert.deepEqual(toTokenUsage({ input_tokens: 10, cached_tokens: 50, output_tokens: 1 }), { inputTokens: 0, outputTokens: 1, cacheReadTokens: 50 })
})

test("P20 toTokenUsage only includes reasoningTokens when thinking_tokens > 0", async () => {
const a = toTokenUsage({ input_tokens: 1, output_tokens: 2, thinking_tokens: 3 })
  assert.equal(a.reasoningTokens, 3)
  const b = toTokenUsage({ input_tokens: 1, output_tokens: 2, thinking_tokens: 0 })
  assert.equal('reasoningTokens' in b, false)
})

test("P21 toTokenUsage coerces string counts and defaults missing fields", async () => {
assert.deepEqual(toTokenUsage({ input_tokens: '100', cached_tokens: '20', output_tokens: '5' }), { inputTokens: 80, outputTokens: 5, cacheReadTokens: 20 })
  assert.deepEqual(toTokenUsage(null), { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 })
})

test("P22 toTokenUsage uses Number()||0 so NaN falls back but Infinity survives", async () => {
const u = toTokenUsage({ input_tokens: NaN, cached_tokens: Infinity, output_tokens: 'x' })
  assert.equal(u.inputTokens, 0)
  assert.equal(u.cacheReadTokens, Infinity, 'Infinity is truthy so Number()||0 keeps it')
  assert.equal(u.outputTokens, 0)
})

test("P23 sameTurn requires exact conversation and response ids", async () => {
assert.equal(sameTurn({ conversation_id: 'c', response_id: 'r' }, 'c', 'r'), true)
  assert.equal(sameTurn({ conversation_id: 'c' }, 'c', 'r'), false)
  assert.equal(sameTurn(null, 'c', 'r'), false)
})

test("P24 codeForStatus maps every documented HTTP status", async () => {
assert.equal(codeForStatus(401), CODES.AUTH)
  assert.equal(codeForStatus(403), CODES.AUTH)
  assert.equal(codeForStatus(404), CODES.UNREACHABLE)
  assert.equal(codeForStatus(402), CODES.QUOTA)
  assert.equal(codeForStatus(429), CODES.RATE_LIMITED)
  assert.equal(codeForStatus(500), CODES.GATEWAY_ERROR)
  assert.equal(codeForStatus(502), CODES.GATEWAY_ERROR)
  assert.equal(codeForStatus(503), CODES.GATEWAY_ERROR)
})

test("P25 codeForStatus falls back for 1xx/3xx and unlisted 4xx", async () => {
assert.equal(codeForStatus(200), CODES.GATEWAY_ERROR)
  assert.equal(codeForStatus(302), CODES.GATEWAY_ERROR)
  assert.equal(codeForStatus(418), CODES.GATEWAY_ERROR)
})

test("P26 fromGatewayError recognizes quota messages", async () => {
for (const msg of ['insufficient credit balance', 'quota exceeded', 'no credit']) {
    const err = fromGatewayError({ code: 1001, message: msg })
    assert.equal(err.code, CODES.QUOTA, msg)
  }
})

test("P27 fromGatewayError recognizes context-window messages", async () => {
const err = fromGatewayError({ code: 400, message: 'context length exceeded' })
  assert.equal(err.code, CODES.CONTEXT_WINDOW_EXCEEDED)
})

test("P28 fromGatewayError recognizes auth messages by numeric code", async () => {
assert.equal(fromGatewayError({ code: 401, message: 'token invalid' }).code, CODES.AUTH)
})

test("P29 fromGatewayError preserves the detail of an unknown gateway error", async () => {
const err = fromGatewayError({ code: 907, message: 'weird' })
  assert.equal(err.code, CODES.GATEWAY_ERROR)
  assert.match(err.detail, /907: weird/)
})

test("P30 MarvisError carries code, status, detail, retryable and cause", async () => {
const cause = new Error('boom')
  const err = new MarvisError(CODES.TIMEOUT, { status: 408, detail: 'idle', retryable: true, cause })
  assert.equal(err.code, CODES.TIMEOUT)
  assert.equal(err.status, 408)
  assert.equal(err.detail, 'idle')
  assert.equal(err.retryable, true)
  assert.equal(err.cause, cause)
})

test("P31 MarvisError.localized appends detail for both languages", async () => {
const err = new MarvisError(CODES.AUTH, { detail: 'bad token' })
  assert.match(err.localized('en'), /\[bad token\]/)
  assert.match(err.localized('zh-CN'), /\[bad token\]/)
  assert.ok(err.localized('en').length > 10)
  assert.ok(err.localized('zh-CN').length > 5)
})

test("P32 messageFor returns stable non-empty messages for every code", async () => {
for (const code of Object.values(CODES)) {
    assert.ok(messageFor(code, 'en').length > 10, code)
    assert.ok(messageFor(code, 'zh-CN').length > 5, code)
    assert.equal(messageFor(code, 'xx'), messageFor(code, 'en'))
  }
})

test("P33 toFailure flattens a MarvisError without a stack", async () => {
const err = new MarvisError(CODES.AUTH, { status: 401, detail: '401' })
  const f = toFailure(err, 'zh-CN')
  assert.equal(f.code, CODES.AUTH)
  assert.equal(f.status, 401)
  assert.match(f.message, /凭据/)
  assert.equal(f.stack, undefined)
})

test("P34 toFailure classifies unknown errors as INTERNAL", async () => {
assert.equal(toFailure(new Error('kaput'), 'en').code, CODES.INTERNAL)
  assert.equal(toFailure('plain').message, 'plain')
})

test("P35 toFailure maps MarvisError codes and never emits a providerCode field", async () => {
const a = toFailure(new MarvisError(CODES.RATE_LIMITED), 'en')
  const b = toFailure(new Error('x'), 'en')
  assert.equal(a.code, 'RATE_LIMIT')
  assert.ok(!('providerCode' in a))
  assert.equal(b.code, CODES.INTERNAL)
  assert.ok(!('providerCode' in b))
})

test("P36 dshCodeFor maps a stable subset of codes to DSH failure codes", async () => {
for (const code of Object.values(CODES)) {
    const mapped = dshCodeFor(code)
    assert.ok(typeof mapped === 'string' && mapped.length > 0, code)
  }
})

test("P37 DSH_CODES and RETRYABLE_CODES are non-empty stable sets", async () => {
assert.ok(Object.keys(DSH_CODES).length > 0)
  assert.ok(RETRYABLE_CODES.size > 0)
  assert.ok(RETRYABLE_CODES.has(CODES.RATE_LIMITED))
})

test("P38 maskToken never reveals the full token", async () => {
const masked = maskToken('abcdefghijklmnop')
  assert.ok(masked.includes('abcd'))
  assert.ok(!masked.includes('klmnop'))
  assert.notEqual(masked, 'abcdefghijklmnop')
})

test("P39 maskToken handles short, empty and non-string tokens", async () => {
for (const v of ['', 'a', 'abc', null, undefined, 42]) {
    const m = maskToken(v)
    assert.equal(typeof m, 'string')
    assert.ok(m.length < 20)
  }
})

test("P40 resolveToken throws a coded error when no token is available", async () => {
await assert.rejects(() => resolveToken({ config: { gatewayToken: '', autoDiscover: false }, home: tmpDir() }), (err) => err instanceof MarvisError && err.code === CODES.AUTH)
})

test("E01 CODES has the full documented set", () => {
const expected = ['AUTH','QUOTA','RATE_LIMITED','GATEWAY_ERROR','TRANSPORT','TIMEOUT','ABORTED','NO_ACCOUNT','CONFIG','STATE_CORRUPT','CONTEXT_WINDOW_EXCEEDED','BUDGET_EXCEEDED','COOLDOWN','RUN_ERROR','EMPTY_RESPONSE','AGENT_NOT_READY','INTERNAL','UNREACHABLE']
  for (const key of expected) assert.ok(CODES[key], key)
})

test("E02 every CODES value is a unique string", () => {
const seen = new Set()
  for (const value of Object.values(CODES)) {
    assert.equal(typeof value, 'string')
    assert.equal(seen.has(value), false, value)
    seen.add(value)
  }
})

test("E03 MarvisError instanceof works through the real constructor", () => {
assert.ok(new MarvisError(CODES.AUTH) instanceof MarvisError)
  assert.ok(new MarvisError(CODES.AUTH) instanceof Error)
})

test("E04 MarvisError defaults are stable across instances", () => {
const a = new MarvisError(CODES.INTERNAL)
  const b = new MarvisError(CODES.INTERNAL)
  assert.equal(a.status, undefined)
  assert.equal(a.retryable, false)
  assert.equal(a.detail, '', 'detail defaults to an empty string, not undefined')
  assert.equal(a.code, b.code)
})

test("E05 fromGatewayError folds a plain object into a MarvisError", () => {
const err = fromGatewayError({ code: 401, message: 'bad' })
  assert.ok(err instanceof MarvisError)
})

test("E06 toFailure keeps numeric status from MarvisError", () => {
const f = toFailure(new MarvisError(CODES.AUTH, { status: 403 }), 'en')
  assert.equal(f.status, 403)
})

test("E07 toFailure handles null/undefined without throwing", () => {
assert.equal(typeof toFailure(null).message, 'string')
  assert.equal(typeof toFailure(undefined).message, 'string')
})

test("E08 MarvisError.localized falls back to English for an unknown locale", () => {
const en = new MarvisError(CODES.AUTH).localized('en')
  assert.equal(new MarvisError(CODES.AUTH).localized('fr'), en)
})

test("E09 RETRYABLE_CODES excludes AUTH and QUOTA", () => {
assert.ok(!RETRYABLE_CODES.has(CODES.AUTH))
  assert.ok(!RETRYABLE_CODES.has(CODES.QUOTA))
})

test("E10 dshCodeFor is stable for the same code", () => {
assert.equal(dshCodeFor(CODES.AUTH), dshCodeFor(CODES.AUTH))
})

test("E11 fromGatewayError handles an empty payload", () => {
const err = fromGatewayError({})
  assert.ok(err instanceof MarvisError)
  assert.equal(err.code, CODES.GATEWAY_ERROR)
})

test("E12 fromGatewayError(null) throws a TypeError because only undefined activates the default", () => {
assert.throws(() => fromGatewayError(null), (err) => err instanceof TypeError && /code/.test(err.message))
  assert.ok(fromGatewayError(undefined) instanceof MarvisError, 'undefined still uses the {} default')
})

test("E13 codeForStatus is total over 100..599", () => {
for (let s = 100; s < 600; s += 1) {
    assert.ok(codeForStatus(s), String(s))
  }
})

test("E14 messageFor unknown code returns a usable fallback", () => {
assert.ok(messageFor('NOT_A_CODE', 'en').length > 0)
})

test("E15 toFailure never exposes a stack even for a raw Error", () => {
assert.equal(toFailure(new Error('x')).stack, undefined)
})

test("E16 MarvisError.detail can be a multi-line string", () => {
const e = new MarvisError(CODES.INTERNAL, { detail: 'line1\nline2' })
  assert.match(e.localized('en'), /line2/)
})

test("E17 MarvisError with no options still localizes", () => {
assert.match(new MarvisError(CODES.QUOTA).localized('en'), /credit|quota|balance/i)
})

test("E18 CODES values are usable as error keys", () => {
const map = { [CODES.AUTH]: 1, [CODES.QUOTA]: 2 }
  assert.equal(map[CODES.AUTH], 1)
  assert.equal(map[CODES.QUOTA], 2)
})

test("E19 codeForStatus requires a real number; string statuses fall through to GATEWAY_ERROR", () => {
assert.equal(codeForStatus('401'), CODES.GATEWAY_ERROR)
  assert.equal(codeForStatus(401), CODES.AUTH)
})

test("E20 fromGatewayError keeps the original message when detail already present", () => {
const err = fromGatewayError({ code: 907, message: 'original' })
  assert.match(err.detail, /original/)
})

// ---- end of generated suite ----
