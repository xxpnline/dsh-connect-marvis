import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError, DSH_CODES, RETRYABLE_CODES, codeForStatus, dshCodeFor, fromGatewayError, messageFor, toFailure } from '../.v2-test/targets/errors.js';
import { ackError, ackOk, ackPayload, belongsToTurn, gatewayUrl, healthUrl, isAck, isEvent, makeRequest, sameTurn, textDelta, toTokenUsage } from '../.v2-test/targets/protocol.js';
import { assertQuota, normalizeWallet, peekWalletCache, resetWalletCache, summarizeWallet } from '../.v2-test/targets/wallet.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }

test('P400 gatewayUrl defaults', async () => {
assert.equal(gatewayUrl({}), 'ws://127.0.0.1:10123/?token=undefined'); // token always appended
});
test('P401 gatewayUrl custom scheme host', async () => {
assert.equal(gatewayUrl({ host: 'example.com', port: 99, scheme: 'wss' }), 'wss://example.com:99/?token=undefined');
});
test('P402 gatewayUrl encodes token', async () => {
const u = gatewayUrl({ token: 'a b&c' }); assert.ok(u.includes('token=a%20b%26c'));
});
test('P403 healthUrl defaults http', async () => {
assert.equal(healthUrl({}), 'http://127.0.0.1:10123/health?token=undefined');
});
test('P404 healthUrl encodes token', async () => {
assert.ok(healthUrl({ token: 'x/y' }).includes('token=x%2Fy'));
});
test('P405 makeRequest shape', async () => {
const r = makeRequest('x.y', { a: 1 }); assert.equal(r.type, 'request'); assert.equal(r.event, 'x.y'); assert.deepEqual(r.payload, { a: 1 }); assert.ok(r.requestId);
});
test('P406 makeRequest unique ids', async () => {
const a = makeRequest('x'), b = makeRequest('y'); assert.notEqual(a.requestId, b.requestId);
});
test('P407 makeRequest custom prefix', async () => {
const r = makeRequest('x', {}, 'my'); assert.ok(r.requestId.startsWith('my_')); // prefix uses underscore separator
});
test('P408 isAck valid', async () => {
assert.equal(isAck({ type: 'ack', requestId: 'r1' }), true);
});
test('P409 isAck invalid', async () => {
assert.equal(isAck({ type: 'ack' }), false); assert.equal(isAck({ type: 'event', requestId: 'r' }), false); assert.equal(isAck(null), false);
});
test('P410 isEvent valid', async () => {
assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: {} }), true);
});
test('P411 isEvent wrong type', async () => {
assert.equal(isEvent({ type: 'ack', event: 'ag_ui_event', data: {} }), false);
});
test('P412 isEvent custom event', async () => {
assert.equal(isEvent({ type: 'event', event: 'custom', data: {} }, 'custom'), true);
});
test('P413 isEvent requires data object', async () => {
assert.equal(isEvent({ type: 'event', event: 'ag_ui_event' }), false); assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: 'x' }), false);
});
test('P414 ackOk true', async () => {
assert.equal(ackOk({ data: { ok: true } }), true);
});
test('P415 ackOk false', async () => {
assert.equal(ackOk({ data: { ok: false } }), false); assert.equal(ackOk({}), false);
});
test('P416 ackPayload', async () => {
assert.deepEqual(ackPayload({ data: { data: { x: 1 } } }), { x: 1 }); assert.deepEqual(ackPayload({ data: {} }), {});
});
test('P417 ackError fields', async () => {
assert.deepEqual(ackError({ data: { error: { code: 'E', message: 'M' } } }), { code: 'E', message: 'M' });
});
test('P418 ackError defaults', async () => {
assert.deepEqual(ackError({ data: {} }), { code: 'UNKNOWN', message: 'gateway returned ok=false' });
});
test('P419 belongsToTurn conversation id', async () => {
const f = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1' } }; assert.equal(belongsToTurn(f, { conversationId: 'c1' }), true); assert.equal(belongsToTurn(f, { conversationId: 'c2' }), false);
});
test('P420 belongsToTurn response id', async () => {
const f = { type: 'event', event: 'ag_ui_event', data: { response_id: 'r1' } }; assert.equal(belongsToTurn(f, { responseId: 'r1' }), true);
});
test('P421 belongsToTurn mismatched ids reject', async () => {
const f = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1', response_id: 'r1' } }; assert.equal(belongsToTurn(f, { conversationId: 'c1', responseId: 'r2' }), false);
});
test('P422 belongsToTurn non-event', async () => {
assert.equal(belongsToTurn({ type: 'ack', data: {} }, { conversationId: 'c' }), false);
});
test('P423 textDelta string', async () => {
assert.equal(textDelta({ delta: 'hi' }), 'hi');
});
test('P424 textDelta non-string', async () => {
assert.equal(textDelta({ delta: 1 }), ''); assert.equal(textDelta({}), '');
});
test('P425 toTokenUsage input cached subtract', async () => {
const u = toTokenUsage({ input_tokens: 100, cached_tokens: 30, output_tokens: 20 }); assert.equal(u.inputTokens, 70); assert.equal(u.cacheReadTokens, 30); assert.equal(u.outputTokens, 20);
});
test('P426 toTokenUsage no cached', async () => {
assert.equal(toTokenUsage({ input_tokens: 50, output_tokens: 10 }).inputTokens, 50);
});
test('P427 toTokenUsage reasoning', async () => {
assert.equal(toTokenUsage({ thinking_tokens: 15 }).reasoningTokens, 15);
});
test('P428 toTokenUsage zero thinking omits field', async () => {
assert.equal(toTokenUsage({ input: 1 }).reasoningTokens, undefined);
});
test('P429 sameTurn matches', async () => {
assert.equal(sameTurn({ conversation_id: 'c', response_id: 'r' }, 'c', 'r'), true);
});
test('P430 sameTurn mismatch', async () => {
assert.equal(sameTurn({ conversation_id: 'c', response_id: 'r' }, 'c', 'x'), false);
});
test('ER431 codeForStatus exact codes', async () => {
assert.equal(codeForStatus(401), CODES.AUTH); assert.equal(codeForStatus(403), CODES.AUTH); assert.equal(codeForStatus(429), CODES.RATE_LIMITED); assert.equal(codeForStatus(402), CODES.QUOTA); assert.equal(codeForStatus(404), CODES.UNREACHABLE); assert.equal(codeForStatus(500), CODES.GATEWAY_ERROR);
});
test('ER432 codeForStatus edge', async () => {
assert.equal(codeForStatus(200), CODES.GATEWAY_ERROR); assert.equal(codeForStatus(0), CODES.GATEWAY_ERROR);
});
test('ER433 dshCodeFor maps', async () => {
assert.equal(dshCodeFor(CODES.RATE_LIMITED), 'RATE_LIMIT'); assert.equal(dshCodeFor(CODES.BUDGET_EXCEEDED), 'INVALID_CONFIG');
});
test('ER433b a local budget stop is not reported as a Marvis quota', async () => {
  // DSH replaces the message of QUOTA and ACCOUNT_QUOTA with its own "quota exhausted"
  // copy and fires a frame-wide toast, so a local cap had to stop borrowing that code.
  // A real 402 from the gateway must keep saying QUOTA.
  assert.equal(dshCodeFor(CODES.QUOTA), 'QUOTA');
  assert.equal(dshCodeFor(CODES.BUDGET_EXCEEDED), 'INVALID_CONFIG');
  const failure = toFailure(new MarvisError(CODES.BUDGET_EXCEEDED));
  assert.equal(failure.code, 'INVALID_CONFIG');
  assert.match(failure.message, /not a Marvis quota/i);
  assert.match(failure.message, /budgetDailyTokens/);
});
test('ER434 dshCodeFor passthrough', async () => {
assert.equal(dshCodeFor('MARVIS_CUSTOM'), 'MARVIS_CUSTOM');
});
test('ER435 DSH_CODES frozen keys', async () => {
assert.ok(Object.keys(DSH_CODES).length > 0); assert.ok(Object.isFrozen(DSH_CODES));
});
test('ER436 RETRYABLE_CODES set', async () => {
assert.equal(RETRYABLE_CODES.has(CODES.RATE_LIMITED), true); assert.equal(RETRYABLE_CODES.has(CODES.AUTH), false); assert.ok(Object.isFrozen(RETRYABLE_CODES));
});
test('ER437 messageFor en known key', async () => {
assert.ok(messageFor(CODES.AUTH, 'en').includes('credential'));
});
test('ER438 messageFor zh known key', async () => {
assert.ok(messageFor(CODES.AUTH, 'zh-CN').includes('凭据')); // zh-CN selects Chinese; plain zh falls back to en
});
test('ER439 messageFor unknown key fallback', async () => {
assert.ok(messageFor('UNKNOWN_X', 'en').length > 0);
});
test('ER440 fromGatewayError auth priority', async () => {
assert.equal(fromGatewayError({ code: '401', message: 'rate limit' }).code, CODES.AUTH);
});
test('ER441 fromGatewayError rate', async () => {
assert.equal(fromGatewayError({ message: 'too many requests' }).code, CODES.RATE_LIMITED);
});
test('ER442 fromGatewayError quota', async () => {
assert.equal(fromGatewayError({ message: 'insufficient balance' }).code, CODES.QUOTA);
});
test('ER443 fromGatewayError context', async () => {
assert.equal(fromGatewayError({ message: 'prompt too long' }).code, CODES.CONTEXT_WINDOW_EXCEEDED);
});
test('ER444 fromGatewayError default', async () => {
assert.equal(fromGatewayError({ code: 'E', message: 'oops' }).code, CODES.GATEWAY_ERROR);
});
test('ER445 fromGatewayError retryAfterMs', async () => {
assert.equal(fromGatewayError({ code: '429', retryAfterMs: 1200 }).retryAfterMs, 1200);
});
test('ER446 fromGatewayError ignores zero retryAfter', async () => {
assert.equal(fromGatewayError({ code: '429', retryAfterMs: 0 }).retryAfterMs, undefined);
});
test('ER447 fromGatewayError retryable flag', async () => {
assert.equal(fromGatewayError({ code: '429' }).retryable, true); assert.equal(fromGatewayError({ code: 'auth' }).retryable, false);
});
test('ER448 fromGatewayError detail', async () => {
assert.equal(fromGatewayError({ code: 'E', message: 'M' }).detail, 'E: M');
});
test('ER449 fromGatewayError undefined uses default', async () => {
assert.equal(fromGatewayError().code, CODES.GATEWAY_ERROR);
});
test('ER450 toFailure MarvisError', async () => {
const f = toFailure(new MarvisError(CODES.AUTH, { detail: 'x' }), 'en'); assert.equal(f.code, dshCodeFor(CODES.AUTH)); assert.ok(f.message);
});
test('ER451 toFailure raw Error', async () => {
assert.equal(toFailure(new Error('boom')).code, CODES.INTERNAL);
});
test('ER452 toFailure non-Error', async () => {
assert.equal(toFailure('x').message, 'x');
});
test('ER453 toFailure status', async () => {
const f = toFailure(new MarvisError(CODES.AUTH, { status: 401 })); assert.equal(f.status, 401);
});
test('ER454 toFailure retryAfter', async () => {
const f = toFailure(new MarvisError(CODES.RATE_LIMITED, { retryAfterMs: 500 })); assert.equal(f.providerRetryAfterMs, 500);
});
test('ER455 MarvisError localized', async () => {
const e = new MarvisError(CODES.AUTH); assert.match(e.localized('en'), /credential/); assert.ok(e.localized('zh').length > 0);
});
test('ER456 MarvisError properties', async () => {
const e = new MarvisError(CODES.AUTH, { detail: 'd', retryable: true, retryAfterMs: 100, status: 401 }); assert.equal(e.code, CODES.AUTH); assert.equal(e.detail, 'd'); assert.equal(e.retryable, true); assert.equal(e.retryAfterMs, 100); assert.equal(e.status, 401);
});
test('W457 normalizeWallet snake case', async () => {
const w = normalizeWallet({ avail_tokens: 100, total_tokens: 200, used_tokens: 50, frozen_tokens: 10, saved_tokens: 5, status: 'ok' }); assert.equal(w.avail, 100); assert.equal(w.total, 200); assert.equal(w.used, 50); assert.equal(w.frozen, 10); assert.equal(w.saved, 5); assert.equal(w.status, 0); // status coerced to Number
});
test('W458 normalizeWallet camel passthrough', async () => {
const w = normalizeWallet({ avail_tokens: 10, total_tokens: 20 }); assert.equal(w.avail, 10); assert.equal(w.total, 20); // camel keys are ignored
});
test('W459 normalizeWallet non-finite', async () => {
const w = normalizeWallet({ avail_tokens: 'x', total_tokens: null }); assert.equal(w.avail, 0); assert.equal(w.total, 0);
});
test('W460 normalizeWallet defaults', async () => {
assert.deepEqual(normalizeWallet(), { avail: 0, total: 0, used: 0, frozen: 0, saved: 0, status: 0 });
});
test('W461 assertQuota ok', async () => {
assert.doesNotThrow(() => assertQuota({ avail: 100, minAvail: 10 }));
});
test('W462 assertQuota zero min', async () => {
assert.doesNotThrow(() => assertQuota({ avail: 0 }));
});
test('W463 assertQuota fails', async () => {
assert.throws(() => assertQuota({ avail: 5, minAvail: 10 }), (e) => e.code === CODES.QUOTA);
});
test('W464 summarizeWallet invalid total', async () => {
assert.deepEqual(summarizeWallet({ avail: 1, total: 0 }), { remainingPct: null, estimatedDaysLeft: null, lowQuota: false });
});
test('W465 summarizeWallet percentage', async () => {
assert.equal(summarizeWallet({ avail: 25, total: 200 }).remainingPct, 12.5);
});
test('W466 summarizeWallet rounding', async () => {
assert.equal(summarizeWallet({ avail: 1, total: 3 }).remainingPct, 33.33);
});
test('W467 summarizeWallet low', async () => {
assert.equal(summarizeWallet({ avail: 2, total: 100 }, { quotaLowPct: 5 }).lowQuota, true);
});
test('W468 summarizeWallet not low', async () => {
assert.equal(summarizeWallet({ avail: 20, total: 100 }, { quotaLowPct: 5 }).lowQuota, false);
});
test('W469 summarizeWallet days left', async () => {
assert.equal(summarizeWallet({ avail: 100, total: 200 }, { avgDaily: 10, observedDays: 3 }).estimatedDaysLeft, 10);
});
test('W470 summarizeWallet needs 2 observed days', async () => {
assert.equal(summarizeWallet({ avail: 100, total: 200 }, { avgDaily: 10, observedDays: 1 }).estimatedDaysLeft, null);
});
test('W471 resetWalletCache', async () => {
resetWalletCache(); assert.equal(peekWalletCache({ home: tmpDir('w-'), token: 'x' }), null);
});
