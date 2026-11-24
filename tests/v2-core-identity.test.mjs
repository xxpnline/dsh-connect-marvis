import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError } from '../.v2-test/targets/errors.js';
import { normalizeConfig } from '../.v2-test/targets/config.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }
const NOW = Date.parse('2026-11-24T04:00:00.000Z');
const FUTURE_SEC = Math.floor(NOW / 1000) + 3600;
const PAST_SEC = Math.floor(NOW / 1000) - 60;

const { decodeNickname, loginTypeName, maskValue, parseCookie, readIdentity, requireIdentity, summarizeIdentity, tokenTtlSec } = await import('../.v2-test/targets/identity.js');

test('I200 maskValue empty values', async () => {
assert.equal(maskValue(''), '(none)'); assert.equal(maskValue(undefined), '(none)'); assert.equal(maskValue(null), '(none)');
});
test('I201 maskValue short values keep two characters', async () => {
assert.equal(maskValue('abcd'), 'ab****(4)'); assert.equal(maskValue('abcdefgh'), 'ab****(8)');
});
test('I202 maskValue long values keep four characters', async () => {
assert.equal(maskValue('oTES7fKq2', 4), 'oTES****(9)'); assert.equal(maskValue('abcdefghij', 3), 'abc****(10)');
});
test('I203 maskValue custom keep', async () => {
assert.equal(maskValue('0123456789', 2), '01****(10)'); assert.equal(maskValue('0123456789', 8), '01****(10)'); // 10 <= keep*2 so short branch applies
});
test('I204 parseCookie basic pairs', async () => {
assert.deepEqual(parseCookie('a=1; b=two'), { a: '1', b: 'two' });
});
test('I205 parseCookie handles whitespace', async () => {
assert.deepEqual(parseCookie(' openid = abc ;  accesstoken = tok '), { openid: 'abc', accesstoken: 'tok' });
});
test('I206 parseCookie skips malformed segments', async () => {
assert.deepEqual(parseCookie('a=1; novalue; =x; b=2'), { a: '1', b: '2' });
});
test('I207 parseCookie empty/null', async () => {
assert.deepEqual(parseCookie(''), {}); assert.deepEqual(parseCookie(null), {}); assert.deepEqual(parseCookie(undefined), {});
});
test('I208 parseCookie keeps = in value', async () => {
assert.deepEqual(parseCookie('sig=abc=def'), { sig: 'abc=def' });
});
test('I209 loginTypeName numeric codes', async () => {
assert.equal(loginTypeName('1'), 'qq'); assert.equal(loginTypeName('2'), 'wechat');
});
test('I210 loginTypeName labels case-insensitive', async () => {
assert.equal(loginTypeName(' WX '), 'wechat'); assert.equal(loginTypeName('WeChat'), 'wechat'); assert.equal(loginTypeName('QQ'), 'qq');
});
test('I211 loginTypeName unknown', async () => {
assert.equal(loginTypeName('3'), 'unknown'); assert.equal(loginTypeName(''), 'unknown'); assert.equal(loginTypeName(undefined), 'unknown');
});
test('I212 decodeNickname percent encoded', async () => {
assert.equal(decodeNickname('%E5%B0%8F%E6%98%8E'), '小明');
});
test('I213 decodeNickname plain', async () => {
assert.equal(decodeNickname('Alice'), 'Alice'); assert.equal(decodeNickname(''), '');
});
test('I214 decodeNickname malformed escape', async () => {
assert.equal(decodeNickname('%'), '%');
});
test('I215 summarizeIdentity loggedIn requires openid and token', async () => {
assert.equal(summarizeIdentity({ openid: 'o', accesstoken: 't' }, { now: NOW }).loggedIn, true); assert.equal(summarizeIdentity({ openid: 'o' }, { now: NOW }).loggedIn, false); assert.equal(summarizeIdentity({ accesstoken: 't' }, { now: NOW }).loggedIn, false);
});
test('I216 summarizeIdentity login type', async () => {
assert.equal(summarizeIdentity({ logintype: '1' }, { now: NOW }).loginType, 'qq'); assert.equal(summarizeIdentity({ logintype: 'wx' }, { now: NOW }).loginType, 'wechat');
});
test('I217 summarizeIdentity nickname decoded', async () => {
assert.equal(summarizeIdentity({ nickname: '%E5%B0%8F%E6%98%8E' }, { now: NOW }).nickname, '小明');
});
test('I218 summarizeIdentity masked ids', async () => {
const s = summarizeIdentity({ openid: 'openid-12345678', guid: 'guid-1234' }, { now: NOW }); assert.equal(s.openidMasked, 'open****(15)'); assert.equal(s.guidMasked, 'guid****(9)'); // length 9 <= keep*2=8? no: 'guid-1234' is 9 -> long branch
});
test('I219 summarizeIdentity avatar flag', async () => {
assert.equal(summarizeIdentity({ head_img_url: 'http://x/a.png' }, { now: NOW }).hasAvatar, true); assert.equal(summarizeIdentity({}, { now: NOW }).hasAvatar, false);
});
test('I220 summarizeIdentity token expiry fields', async () => {
const s = summarizeIdentity({ access_token_expire_time: String(FUTURE_SEC) }, { now: NOW }); assert.equal(s.tokenExpiresAt, new Date(FUTURE_SEC * 1000).toISOString()); assert.equal(s.tokenExpiresInSec, 3600); assert.equal(s.tokenExpired, false);
});
test('I221 summarizeIdentity expired token', async () => {
const s = summarizeIdentity({ access_token_expire_time: String(PAST_SEC) }, { now: NOW }); assert.equal(s.tokenExpired, true); assert.equal(s.tokenExpiresInSec, -60);
});
test('I222 summarizeIdentity missing expiry', async () => {
const s = summarizeIdentity({}, { now: NOW }); assert.equal(s.tokenExpiresAt, null); assert.equal(s.tokenExpiresInSec, null); assert.equal(s.tokenExpired, null);
});
test('I223 summarizeIdentity passthrough fields', async () => {
const s = summarizeIdentity({ scope: 'all', platform_type: 'win', system_version: '11' }, { now: NOW }); assert.equal(s.scope, 'all'); assert.equal(s.platformType, 'win'); assert.equal(s.systemVersion, '11');
});
test('I224 summarizeIdentity null passthrough', async () => {
const s = summarizeIdentity({}, { now: NOW }); assert.equal(s.scope, null); assert.equal(s.platformType, null); assert.equal(s.systemVersion, null);
});
test('I225 tokenTtlSec positive', async () => {
assert.equal(tokenTtlSec({ access_token_expire_time: String(FUTURE_SEC) }, { now: NOW }), 3600);
});
test('I226 tokenTtlSec negative', async () => {
assert.equal(tokenTtlSec({ access_token_expire_time: String(PAST_SEC) }, { now: NOW }), -60);
});
test('I227 tokenTtlSec null unknown', async () => {
assert.equal(tokenTtlSec({}, { now: NOW }), null); assert.equal(tokenTtlSec(null, { now: NOW }), null);
});
test('I228 tokenTtlSec non-numeric expiry', async () => {
assert.equal(tokenTtlSec({ access_token_expire_time: 'junk' }, { now: NOW }), null);
});
test('I229 readIdentity cdp unreachable', async () => {
const r = await readIdentity({ cdpPort: 1, timeoutMs: 20 }); assert.equal(r.available, false); assert.equal(r.reason, 'cdp_unreachable'); assert.ok(r.detail);
});
test('I230 readIdentity no page target', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'background_page', webSocketDebuggerUrl: 'ws://x' }] }); try { const r = await readIdentity({ cdpPort: 9222, timeoutMs: 50 }); assert.equal(r.available, false); assert.equal(r.reason, 'no_page'); } finally { globalThis.fetch = original; }
});
test('I231 readIdentity success parses cookie', async () => {
const original = globalThis.fetch; const OriginalWS = globalThis.WebSocket; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'page', title: 'Marvis', url: 'https://marvis.example', webSocketDebuggerUrl: 'ws://cdp/page' }] }); globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send(text) { const m = JSON.parse(text); assert.equal(m.method, 'Runtime.evaluate'); assert.equal(m.params.expression, 'document.cookie'); listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: 'openid=abc; accesstoken=tok' } } }) }); }, close() {} }; }; try { const r = await readIdentity({ cdpPort: 9222, timeoutMs: 100 }); assert.equal(r.available, true); assert.equal(r.session.openid, 'abc'); assert.equal(r.identity.loggedIn, true); } finally { globalThis.fetch = original; globalThis.WebSocket = OriginalWS; }
});
test('I232 requireIdentity throws when unavailable', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [] }); try { await assert.rejects(requireIdentity({ cdpPort: 9222, timeoutMs: 20 }), (e) => e.code === CODES.UNREACHABLE && /identity unavailable: no_page/.test(e.detail)); } finally { globalThis.fetch = original; }
});
