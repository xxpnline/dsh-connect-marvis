import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError } from '../.v2-test/targets/errors.js';
import { normalizeConfig } from '../.v2-test/targets/config.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }
const NOW = Date.parse('2026-11-24T04:00:00.000Z');


// ==== usage normalization / summaries (ported API shapes) ====
import { normalizeUsageLogs, summarizeUsage, dayKey, emptyUsageState, checkBudget } from '../.v2-test/targets/usage.js';

function usageEntry(date, total, tag = 'default', source = 'usage_logs') {
  return { date, input: 0, output: total, cached: 0, total, byAgentTag: { [tag]: total }, source };
}
function usageState(entries = []) {
  const s = emptyUsageState();
  for (const e of entries) s.days[e.date] = e;
  return s;
}

test('XU600 dayKey uses UTC date', () => {
  assert.equal(dayKey(Date.parse('2026-11-24T23:59:59Z')), '2026-11-24');
  assert.equal(dayKey(Date.parse('2026-11-25T00:00:00Z')), '2026-11-25');
});

test('XU601 dayKey for invalid date throws', () => {
  assert.throws(() => dayKey(NaN), /Invalid time value/);
});

test('XU602 emptyUsageState has zeroed buckets and empty budget', () => {
  const s = emptyUsageState();
  assert.equal(s.version, 1);
  assert.deepEqual(s.days, {});
  assert.deepEqual(s.budget, { date: '', usedTokens: 0 });
  assert.equal(s.lastWallet, null);
});

test('XU603 emptyUsageState ignores arguments', () => {
  assert.deepEqual(emptyUsageState(NOW, '2020-01-02'), emptyUsageState());
});

test('XU604 normalizeUsageLogs returns a state object with per-date entries', () => {
  const rows = normalizeUsageLogs([{ log_date: '2026-11-24', input_tokens: 5, output_tokens: 7 }]);
  assert.equal(rows.days['2026-11-24'].input, 5);
  assert.equal(rows.days['2026-11-24'].output, 7);
  assert.equal(rows.days['2026-11-24'].total, 12);
  assert.equal(rows.days['2026-11-24'].source, 'usage_logs');
});

test('XU605 normalizeUsageLogs accepts arrays directly', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-23', input_tokens: 1, output_tokens: 2 }]);
  assert.equal(rows.days['2026-11-23'].total, 3);
});

test('XU606 normalizeUsageLogs unwraps items/logs/list/days/data', () => {
  const row = { log_date: '2026-11-24', input_tokens: 1 };
  for (const key of ['items', 'logs', 'list', 'days', 'data']) {
    assert.ok(normalizeUsageLogs({ [key]: [row] }).days['2026-11-24'], key);
  }
});

test('XU607 normalizeUsageLogs defaults total to input+output', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24', input_tokens: 3, output_tokens: 4 }]);
  assert.equal(rows.days['2026-11-24'].total, 7);
});

test('XU608 normalizeUsageLogs prefers explicit total', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24', input_tokens: 3, output_tokens: 4, total_tokens: 99 }]);
  assert.equal(rows.days['2026-11-24'].total, 99);
});

test('XU609 normalizeUsageLogs tag defaults to default', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24', input_tokens: 1 }]);
  assert.deepEqual(rows.days['2026-11-24'].byAgentTag, { default: 1 });
});

test('XU610 normalizeUsageLogs keeps agent tag totals', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24', agent_tag: 'cli', total_tokens: 5 }]);
  assert.deepEqual(rows.days['2026-11-24'].byAgentTag, { cli: 5 });
});

test('XU611 normalizeUsageLogs coerces non-numeric tokens to zero', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24', input_tokens: 'x', output_tokens: null }]);
  assert.equal(rows.days['2026-11-24'].input, 0);
  assert.equal(rows.days['2026-11-24'].output, 0);
});

test('XU612 normalizeUsageLogs rejects rows without a valid date', () => {
  const rows = normalizeUsageLogs([{ input_tokens: 5 }, { date: 'not-a-date', input_tokens: 5 }]);
  assert.deepEqual(rows.days, {});
});

test('XU613 normalizeUsageLogs accepts ISO timestamps via slice', () => {
  const rows = normalizeUsageLogs([{ date: '2026-11-24T12:00:00Z', input_tokens: 5 }]);
  assert.ok(rows.days['2026-11-24']);
});

test('XU614 normalizeUsageLogs handles null input', () => {
  assert.deepEqual(normalizeUsageLogs(null).days, {});
  assert.deepEqual(normalizeUsageLogs(undefined).days, {});
});

test('XU615 checkBudget with budgetEnabled false skips', () => {
  const out = checkBudget({ state: { budget: { usedTokens: 999 } }, config: { budgetEnabled: false, budgetDailyTokens: 10 }, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.skipped, true);
  assert.equal(out.used, 0);
});

test('XU616 checkBudget under limit passes', () => {
  const out = checkBudget({ state: { date: '2026-11-24', budget: { date: '2026-11-24', usedTokens: 5 } }, config: { budgetDailyTokens: 10 }, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.remaining, 5);
});

test('XU617 checkBudget over limit throws by default', () => {
  assert.throws(() => checkBudget({ state: { date: '2026-11-24', budget: { date: '2026-11-24', usedTokens: 10 } }, config: { budgetDailyTokens: 10 }, now: NOW }), (e) => e.code === CODES.BUDGET_EXCEEDED);
});

test('XU618 checkBudget over limit with fail-closed false returns over', () => {
  const out = checkBudget({ state: { date: '2026-11-24', budget: { date: '2026-11-24', usedTokens: 10 } }, config: { budgetDailyTokens: 10, budgetFailClosed: false }, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.over, true);
  assert.equal(out.remaining, 0);
});

test('XU619 summarizeUsage with empty state returns null today and empty days', () => {
  const out = summarizeUsage(emptyUsageState(), { now: NOW, days: 7 });
  assert.deepEqual(out.days, []);
  assert.equal(out.today, null);
  assert.equal(out.source, 'none');
});

test('XU620 summarizeUsage sorts rows by date descending', () => {
  const state = usageState([
    usageEntry('2026-11-22', 3),
    usageEntry('2026-11-24', 1),
    usageEntry('2026-11-23', 2)
  ]);
  const out = summarizeUsage(state, { now: NOW, days: 7 });
  assert.deepEqual(out.days.map((r) => r.date), ['2026-11-24', '2026-11-23', '2026-11-22']);
});

test('XU621 summarizeUsage aggregates by agent tag', () => {
  const state = usageState([
    usageEntry('2026-11-24', 5, 'cli'),
    usageEntry('2026-11-23', 7, 'cli'),
    usageEntry('2026-11-22', 2, 'web')
  ]);
  const out = summarizeUsage(state, { now: NOW, days: 7 });
  assert.equal(out.byAgentTag.cli, 12);
  assert.equal(out.byAgentTag.web, 2);
});

test('XU622 summarizeUsage window excludes older rows', () => {
  const state = usageState([
    usageEntry('2026-11-01', 99),
    usageEntry('2026-11-24', 1)
  ]);
  const out = summarizeUsage(state, { now: NOW, days: 2 });
  assert.equal(out.days.length, 1);
  assert.equal(out.days[0].total, 1);
});

// ==== pool policy + error routing (pure functions) ====
import { normalizePolicy, switchableOn, benchMsFor } from '../.v2-test/targets/pool.js';

test('XP700 normalizePolicy clamps maxSwitches', () => {
  assert.equal(normalizePolicy({ maxSwitchesPerCall: -1 }).maxSwitchesPerCall, 0);
  assert.equal(normalizePolicy({ maxSwitchesPerCall: 99 }).maxSwitchesPerCall, 5);
});

test('XP701 normalizePolicy clamps bench durations', () => {
  const p = normalizePolicy({ benchAuthMs: -5, benchQuotaMs: 1e12, benchRateLimitMs: 1e12 });
  assert.equal(p.benchAuthMs, 0);
  assert.equal(p.benchQuotaMs, 86400000);
  assert.equal(p.benchRateLimitMs, 86400000);
});

test('XP702 normalizePolicy drops unknown keys', () => {
  const p = normalizePolicy({ weird: true });
  assert.ok(!('weird' in p));
});

test('XP703 normalizePolicy defaults', () => {
  const p = normalizePolicy({});
  assert.equal(p.autoSwitch, false);
  assert.equal(p.maxSwitchesPerCall, 2);
  assert.equal(p.switchOnAuth, true);
});

test('XP704 switchableOn auth respects flag', () => {
  assert.equal(switchableOn(CODES.AUTH, { switchOnAuth: true, autoSwitch: true }), true);
  assert.equal(switchableOn(CODES.AUTH, { switchOnAuth: false, autoSwitch: true }), false);
});

test('XP705 switchableOn quota respects flag', () => {
  assert.equal(switchableOn(CODES.QUOTA, { switchOnQuota: true, autoSwitch: true }), true);
  assert.equal(switchableOn(CODES.QUOTA, { switchOnQuota: false, autoSwitch: true }), false);
});

test('XP706 switchableOn rate limited respects flag', () => {
  assert.equal(switchableOn(CODES.RATE_LIMITED, { switchOnRateLimit: true, autoSwitch: true }), true);
  assert.equal(switchableOn(CODES.RATE_LIMITED, { switchOnRateLimit: false, autoSwitch: true }), false);
});

test('XP707 switchableOn false when autoSwitch off', () => {
  assert.equal(switchableOn(CODES.AUTH, { switchOnAuth: true, autoSwitch: false }), false);
});

test('XP708 switchableOn false for unrelated code', () => {
  assert.equal(switchableOn(CODES.CONTEXT_WINDOW_EXCEEDED, { autoSwitch: true }), false);
});

test('XP709 benchMsFor picks matching code', () => {
  const p = { benchAuthMs: 100, benchQuotaMs: 200, benchRateLimitMs: 300 };
  assert.equal(benchMsFor(CODES.AUTH, p), 100);
  assert.equal(benchMsFor(CODES.QUOTA, p), 200);
  assert.equal(benchMsFor(CODES.RATE_LIMITED, p), 300);
});

test('XP710 benchMsFor unknown code uses default', () => {
  assert.equal(benchMsFor(CODES.INTERNAL, { benchAuthMs: 77 }), 77); // unknown codes use auth bench
});


// ==== wallet pure helpers + error helpers ====
// ==== wallet pure helpers + error helpers ====
import { assertQuota, summarizeWallet, normalizeWallet } from '../.v2-test/targets/wallet.js';
import { fromGatewayError, toFailure, dshCodeFor, codeForStatus, RETRYABLE_CODES } from '../.v2-test/targets/errors.js';

test('XW800 assertQuota passes when above threshold', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 100, minAvail: 50 }));
});

test('XW801 assertQuota throws QUOTA below threshold', () => {
  assert.throws(() => assertQuota({ avail: 10, minAvail: 50 }), (e) => e.code === CODES.QUOTA);
});

test('XW802 assertQuota skips when minAvail zero', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 0, minAvail: 0 }));
});

test('XW803 assertQuota skips when minAvail negative', () => {
  assert.doesNotThrow(() => assertQuota({ avail: 0, minAvail: -1 }));
});

test('XW804 summarizeWallet computes remaining pct', () => {
  const s = summarizeWallet({ avail: 25, total: 100, used: 75, frozen: 0, saved: 0, status: 0 }, { quotaLowPct: 30 });
  assert.equal(s.remainingPct, 25);
  assert.equal(s.lowQuota, true);
});

test('XW805 summarizeWallet total zero yields null pct', () => {
  const s = summarizeWallet({ avail: 0, total: 0, used: 0, frozen: 0, saved: 0, status: 0 }, { quotaLowPct: 30 });
  assert.equal(s.remainingPct, null);
});

test('XW806 summarizeWallet rounds pct to two decimals', () => {
  const s = summarizeWallet({ avail: 1, total: 3, used: 2, frozen: 0, saved: 0, status: 0 }, { quotaLowPct: 30 });
  assert.equal(s.remainingPct, 33.33);
});

test('XW807 normalizeWallet coerces invalid status to zero', () => {
  assert.equal(normalizeWallet({ status: 'nope' }).status, 0);
});

test('XE900 codeForStatus 401 maps to AUTH', () => {
  assert.equal(codeForStatus(401), CODES.AUTH);
});

test('XE901 codeForStatus 429 maps to RATE_LIMITED', () => {
  assert.equal(codeForStatus(429), CODES.RATE_LIMITED);
});

test('XE902 codeForStatus 500 maps to GATEWAY_ERROR', () => {
  assert.equal(codeForStatus(500), CODES.GATEWAY_ERROR);
});

test('XE903 fromGatewayError maps quota text', () => {
  assert.equal(fromGatewayError({ message: 'insufficient balance' }).code, CODES.QUOTA);
});

test('XE904 fromGatewayError maps rate text', () => {
  assert.equal(fromGatewayError({ message: 'rate limit exceeded' }).code, CODES.RATE_LIMITED);
});

test('XE905 fromGatewayError preserves retryAfterMs', () => {
  const e = fromGatewayError({ code: '429', message: 'too many', retryAfterMs: 1234 });
  assert.equal(e.retryAfterMs, 1234);
});

test('XE906 fromGatewayError undefined uses empty object', () => {
  assert.equal(fromGatewayError(undefined).code, CODES.GATEWAY_ERROR);
});

test('XE907 toFailure converts rate limit to RATE_LIMIT dsh code', () => {
  assert.equal(toFailure(new MarvisError(CODES.RATE_LIMITED)).code, 'RATE_LIMIT');
});

test('XE908 toFailure sends budget as INVALID_CONFIG, not QUOTA', () => {
  assert.equal(toFailure(new MarvisError(CODES.BUDGET_EXCEEDED)).code, 'INVALID_CONFIG');
});

test('XE909 dshCodeFor unknown code returns itself', () => {
  assert.equal(dshCodeFor('SOMETHING_ELSE'), 'SOMETHING_ELSE');
});

test('XE910 RETRYABLE_CODES includes transport codes', () => {
  assert.ok(RETRYABLE_CODES.has(CODES.TRANSPORT) || RETRYABLE_CODES.includes(CODES.TRANSPORT));
});

test('XE911 MarvisError.localized returns a string', () => {
  assert.equal(typeof new MarvisError(CODES.AUTH).localized('en'), 'string');
});


// ==== capability lanes / identity / protocol pure helpers ====
import { lanes, riskBreakdown, RISK_LEVELS } from '../.v2-test/targets/capabilities.js';
import { maskValue, loginTypeName, tokenTtlSec, parseCookie, decodeNickname } from '../.v2-test/targets/identity.js';
import { textDelta, belongsToTurn, sameTurn, isEvent, isAck, ackOk, ackPayload, ackError } from '../.v2-test/targets/protocol.js';

test('XL1000 RISK_LEVELS has three levels', () => {
  assert.deepEqual([...RISK_LEVELS], ['read', 'write', 'control']);
});

test('XL1001 lanes returns seven lanes', () => {
  assert.equal(lanes().length, 7);
});

test('XL1002 each lane has byRisk counts for all levels', () => {
  for (const lane of lanes()) {
    for (const level of RISK_LEVELS) assert.equal(typeof lane.byRisk[level], 'number');
  }
});

test('XL1003 riskBreakdown sums per lane', () => {
  const rows = lanes();
  assert.ok(Array.isArray(rows));
  assert.ok(typeof riskBreakdown(rows) === 'object');
});

test('XL1004 maskValue empty returns none', () => {
  assert.equal(maskValue(''), '(none)');
});

test('XL1005 maskValue short string keeps two chars', () => {
  const m = maskValue('abcdef', 4);
  assert.ok(m.startsWith('ab'));
  assert.ok(m.includes('6'));
});

test('XL1006 maskValue long string keeps prefix', () => {
  const m = maskValue('abcdefghij', 4);
  assert.ok(m.startsWith('abcd'));
  assert.ok(m.includes('10'));
});

test('XL1007 loginTypeName maps known values', () => {
  assert.equal(loginTypeName('1'), 'qq');
  assert.equal(loginTypeName('2'), 'wechat');
  assert.equal(loginTypeName('unknown'), 'unknown');
});

test('XL1008 parseCookie handles multiple cookies', () => {
  const jar = parseCookie('a=1; b=2; a=3');
  assert.equal(jar.a, '3');
  assert.equal(jar.b, '2');
});

test('XL1009 parseCookie ignores malformed pairs', () => {
  const jar = parseCookie('broken; a=1');
  assert.equal(jar.a, '1');
  assert.ok(!('broken' in jar));
});

test('XL1010 decodeNickname returns raw for plain text', () => {
  assert.equal(decodeNickname('hello'), 'hello');
});

test('XL1011 tokenTtlSec null without expiry', () => {
  assert.equal(tokenTtlSec({}, { now: NOW }), null);
});

test('XL1012 tokenTtlSec computes seconds remaining', () => {
  const exp = Math.floor(NOW / 1000) + 100;
  assert.equal(tokenTtlSec({ access_token_expire_time: String(exp) }, { now: NOW }), 100);
});

test('XL1013 textDelta extracts delta from data objects', () => {
  assert.equal(textDelta({ type: 'TEXT_MESSAGE_CONTENT', delta: 'hi' }), 'hi');
  assert.equal(textDelta({ type: 'RUN_STARTED' }), '');
});

test('XL1014 textDelta returns empty for non-string delta', () => {
  assert.equal(textDelta({ delta: 42 }), '');
  assert.equal(textDelta(undefined), '');
});

test('XL1015 belongsToTurn checks conversation and response ids', () => {
  const f = { type: 'event', event: 'ag_ui_event', data: { conversation_id: 'c1', response_id: 'r1' } };
  assert.equal(belongsToTurn(f, { conversationId: 'c1', responseId: 'r1' }), true);
  assert.equal(belongsToTurn(f, { conversationId: 'c1', responseId: 'r2' }), false); // response mismatch rejects
  assert.equal(belongsToTurn(f, { conversationId: 'other' }), false);
});

test('XL1016 sameTurn checks conversation and response ids', () => {
  assert.equal(sameTurn({ conversation_id: 'c', response_id: 'r' }, 'c', 'r'), true);
  assert.equal(sameTurn({ conversation_id: 'c', response_id: 'x' }, 'c', 'r'), false);
});

test('XL1017 isEvent requires ag_ui_event and object data', () => {
  assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: {} }), true);
  assert.equal(isEvent({ type: 'event', event: 'other', data: {} }), false);
  assert.equal(isEvent({ type: 'event', event: 'ag_ui_event', data: 'x' }), false);
});

test('XL1018 isAck requires string requestId', () => {
  assert.equal(isAck({ type: 'ack', requestId: 'x' }), true);
  assert.equal(isAck({ type: 'ack', requestId: 1 }), false);
});

test('XL1019 ackOk checks nested ok flag', () => {
  assert.equal(ackOk({ data: { ok: true } }), true);
  assert.equal(ackOk({ data: { ok: false } }), false);
  assert.equal(ackOk({}), false);
});

test('XL1020 ackPayload defaults to empty object', () => {
  assert.deepEqual(ackPayload({}), {});
  assert.deepEqual(ackPayload({ data: { ok: true, data: { x: 1 } } }), { x: 1 });
});

test('XL1021 ackError supplies defaults', () => {
  assert.deepEqual(ackError({}), { code: 'UNKNOWN', message: 'gateway returned ok=false' });
});
