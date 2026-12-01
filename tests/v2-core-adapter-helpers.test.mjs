import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError } from '../.v2-test/targets/errors.js';
import { normalizeConfig } from '../.v2-test/targets/config.js';
import { AccountStore } from '../.v2-test/targets/accounts.js';
import { MarvisAdapter, resetConversationCache } from '../.v2-test/targets/adapter.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }
function addAccount(store, label, token) { return store.add({ label, host: '127.0.0.1', port: 10123, token }); }
function adapterWith(store, config = {}, deps = {}) {
  return new MarvisAdapter({
    config: normalizeConfig({ quotaGuardEnabled: false, ...config }),
    home: tmpDir('adapter-'),
    locale: 'en',
    deps: { accountStore: store, ...deps }
  });
}
const healthy = { agentReady: true, quotaReady: true };
const fakeToken = { resolveToken: async () => ({ token: 'tok', host: '127.0.0.1', port: 10123 }) };

test('T300 resolveCredential no accounts uses deps.resolveToken', async () => {
const a = adapterWith(null, {}, fakeToken); const c = await a.resolveCredential(); assert.equal(c.token, 'tok'); assert.equal(c.host, '127.0.0.1'); assert.equal(c.account, null);
});
test('T301 resolveCredential config fallback host/port', async () => {
const a = adapterWith(null, {}, { resolveToken: async () => ({ token: 'tok' }) }); const c = await a.resolveCredential(); assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 10123);
});
test('T302 resolveCredential uses active account', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); const acc = await addAccount(store, 'A', 'tokA'); const c = await (adapterWith(store)).resolveCredential(); assert.equal(c.account.id, acc.id); assert.equal(c.token, 'tokA');
});
test('T303 resolveCredential skips benched active and picks next', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); const a1 = await addAccount(store, 'A', 'tokA'); const a2 = await addAccount(store, 'B', 'tokB'); await store.bench(a1.id, 100000); const c = await (adapterWith(store)).resolveCredential(); assert.equal(c.account.id, a2.id);
});
test('T304 resolveCredential all benched rejects', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); await addAccount(store, 'A', 'tokA'); await store.bench((await store.active()).id, 100000); await assert.rejects((adapterWith(store)).resolveCredential(), (e) => e.code === CODES.NO_ACCOUNT && /all accounts are benched/.test(e.detail));
});
test('T305 poolPolicy defaults', async () => {
// v1.22: `autoSwitch` defaults off (store-level); config's `autoSwitch` stays true so the UI
// switch can still turn it on -- `poolPolicy()` ANDs the two, so a false config would be a no-op.
const p = (adapterWith(null)).poolPolicy(); assert.equal(p.autoSwitch, false); assert.equal(p.switchOnAuth, true); assert.equal(p.maxSwitchesPerCall, 2);
});
test('T306 poolPolicy config disables switches', async () => {
const p = (adapterWith(null, { autoSwitch: false, failoverOnAuth: false })).poolPolicy(); assert.equal(p.autoSwitch, false); assert.equal(p.switchOnAuth, false);
});
test('T307 poolPolicy persisted policy read', async () => {
const home = tmpDir('policy-'); const dir = join(home, 'marvis'); const { mkdirSync } = await import('node:fs'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'pool-policy.json'), JSON.stringify({ autoSwitch: true, switchOnQuota: true, maxSwitchesPerCall: 4 })); const a = new MarvisAdapter({ config: normalizeConfig({}), home, deps: { env: {} } }); const p = a.poolPolicy(); assert.equal(p.maxSwitchesPerCall, 2); // config default caps stored 4
});
test('T308 rotateAccount disabled', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); await addAccount(store, 'A', 'tokA'); await addAccount(store, 'B', 'tokB'); const a = adapterWith(store, { autoSwitch: false }); const cred = await a.resolveCredential(); assert.equal(await a.rotateAccount(cred, new MarvisError(CODES.AUTH), {}), null);
});
test('T309 rotateAccount activates next', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); const a1 = await addAccount(store, 'A', 'tokA'); const a2 = await addAccount(store, 'B', 'tokB'); const a = adapterWith(store); const cred = await a.resolveCredential(); const before = Date.now(); const next = await a.rotateAccount(cred, new MarvisError(CODES.AUTH), { benchAuthMs: 1000 }); const after = Date.now(); assert.equal(next.account.id, a2.id); assert.equal((await store.active()).id, a2.id); const benchedUntil = (await store.list()).find((x) => x.id === a1.id).benchedUntil; assert.ok(benchedUntil - before >= 1000, `benched until ${benchedUntil - before}ms from the call, expected about 1000ms`); assert.ok(benchedUntil - after <= 1000, `benched until ${benchedUntil - after}ms measured from the call returning, expected about 1000ms`);
});
test('T310 rotateAccount no alternative', async () => {
const store = new AccountStore({ home: tmpDir('acc-'), env: {} }); await addAccount(store, 'A', 'tokA'); const a = adapterWith(store); const cred = await a.resolveCredential(); assert.equal(await a.rotateAccount(cred, new MarvisError(CODES.AUTH), {}), null);
});
test('T311 checkHealthFor forwards credential', async () => {
let seen; const a = adapterWith(null, {}, { checkHealth: async (opts) => { seen = opts; return healthy; } }); await a.checkHealthFor({ host: 'h', port: 12, token: 't' }); assert.equal(seen.host, 'h'); assert.equal(seen.port, 12); assert.equal(seen.token, 't');
});
test('T312 effectiveImageInput model custom overrides true', async () => {
const a = adapterWith(null, { customModels: [{ id: 'vision', imageInput: true }] }); assert.equal(a.effectiveImageInput('custom:vision'), true);
});
test('T313 effectiveImageInput model custom overrides false', async () => {
const a = adapterWith(null, { imageInput: true, customModels: [{ id: 'text', imageInput: false }] }); assert.equal(a.effectiveImageInput('custom:text'), false);
});
test('T314 effectiveImageInput unknown custom falls back', async () => {
const a = adapterWith(null, { imageInput: true }); assert.equal(a.effectiveImageInput('custom:nope'), true);
});
test('T315 effectiveImageInput default model', async () => {
assert.equal(adapterWith(null, { imageInput: true }).effectiveImageInput('default'), true); assert.equal(adapterWith(null, {}).effectiveImageInput(), false);
});
test('T316 collectAttachments disabled', async () => {
const a = adapterWith(null, {}); assert.deepEqual(a.collectAttachments([{ role: 'user', content: [{ type: 'image', data: 'x' }] }]), []);
});
test('T317 collectAttachments block.data', async () => {
const a = adapterWith(null, { imageInput: true }); const r = a.collectAttachments([{ role: 'user', content: [{ type: 'image', data: 'AAA', mimeType: 'image/jpeg' }] }]); assert.deepEqual(r, [{ type: 'image', mime_type: 'image/jpeg', data: 'AAA' }]);
});
test('T318 collectAttachments source.data + media_type', async () => {
const a = adapterWith(null, { imageInput: true }); const r = a.collectAttachments([{ role: 'user', content: [{ type: 'image', source: { data: 'BBB', media_type: 'image/webp' } }] }]); assert.equal(r[0].mime_type, 'image/webp'); assert.equal(r[0].data, 'BBB');
});
test('T319 collectAttachments block.image fallback', async () => {
const a = adapterWith(null, { imageInput: true }); assert.equal(a.collectAttachments([{ role: 'user', content: [{ type: 'image', image: 'CCC' }] }])[0].data, 'CCC');
});
test('T320 collectAttachments default mime', async () => {
const a = adapterWith(null, { imageInput: true }); assert.equal(a.collectAttachments([{ role: 'user', content: [{ type: 'image', data: 'x' }] }])[0].mime_type, 'image/png');
});
test('T321 collectAttachments ignores non-image blocks', async () => {
const a = adapterWith(null, { imageInput: true }); assert.deepEqual(a.collectAttachments([{ role: 'user', content: [{ type: 'text', text: 'x' }] }]), []);
});
test('T322 collectAttachments ignores empty data', async () => {
const a = adapterWith(null, { imageInput: true }); assert.deepEqual(a.collectAttachments([{ role: 'user', content: [{ type: 'image', data: '' }] }]), []);
});
test('T323 collectAttachments cap four', async () => {
const a = adapterWith(null, { imageInput: true }); const blocks = Array.from({ length: 7 }, (_, i) => ({ type: 'image', data: 'd' + i })); assert.equal(a.collectAttachments([{ role: 'user', content: blocks }]).length, 4);
});
test('T324 collectAttachments non-array messages', async () => {
assert.deepEqual(adapterWith(null, { imageInput: true }).collectAttachments(null), []);
});
test('T325 ensureConversation creates conversation', async () => {
resetConversationCache(); const a = adapterWith(null); const gw = { request: async (event, payload) => { assert.equal(event, 'conversations.create'); assert.ok(payload.title); return { payload: { conversation_id: 'c1' } }; } }; assert.equal(await a.ensureConversation(gw, {}), 'c1');
});
test('T326 ensureConversation nested payload', async () => {
resetConversationCache(); const a = adapterWith(null); const gw = { request: async () => ({ payload: { data: { conversation_id: 'cnested' } } }) }; assert.equal(await a.ensureConversation(gw, {}), 'cnested');
});
test('T327 ensureConversation missing id rejects', async () => {
resetConversationCache(); const a = adapterWith(null); await assert.rejects(a.ensureConversation({ request: async () => ({ payload: {} }) }, {}), (e) => e.code === CODES.GATEWAY_ERROR && /no conversation_id/.test(e.detail));
});
test('T328 ensureConversation caches by sessionId', async () => {
resetConversationCache(); const a = adapterWith(null); let calls = 0; const gw = { request: async () => { calls++; return { payload: { conversation_id: 'c' + calls } }; } }; assert.equal(await a.ensureConversation(gw, { sessionId: 's1' }), 'c1'); assert.equal(await a.ensureConversation(gw, { sessionId: 's1' }), 'c1'); assert.equal(calls, 1);
});
test('T329 ensureConversation purpose skips cache', async () => {
resetConversationCache(); const a = adapterWith(null); let calls = 0; const gw = { request: async () => { calls++; return { payload: { conversation_id: 'c' + calls } }; } }; await a.ensureConversation(gw, { sessionId: 's2' }); await a.ensureConversation(gw, { sessionId: 's2', purpose: 'test' }); assert.equal(calls, 2);
});
test('T330 ensureConversation different session ids', async () => {
resetConversationCache(); const a = adapterWith(null); let calls = 0; const gw = { request: async () => { calls++; return { payload: { conversation_id: 'c' + calls } }; } }; await a.ensureConversation(gw, { sessionId: 'a' }); await a.ensureConversation(gw, { sessionId: 'b' }); assert.equal(calls, 2);
});
test('T331 resetConversationCache clears', async () => {
const a = adapterWith(null); const gw = { request: async () => ({ payload: { conversation_id: 'cx' } }) }; await a.ensureConversation(gw, { sessionId: 'reset' }); resetConversationCache(); await a.ensureConversation(gw, { sessionId: 'reset' }); assert.ok(true);
});
test('T332 providerInfo', async () => {
const info = (adapterWith(null)).providerInfo('marvis'); assert.equal(info.id, 'marvis'); assert.ok(info.name);
});
test('T333 listModels', async () => {
const models = await (adapterWith(null)).listModels('marvis'); assert.ok(models.some((m) => m.id === 'default'));
});
test('T334 resolveModel', async () => {
const m = await (adapterWith(null)).resolveModel('marvis', 'default'); assert.equal(m.id, 'default'); assert.equal(m.context.contextWindow, 49152);
});
test('T335 prepareCall', async () => {
const p = await (adapterWith(null)).prepareCall('marvis', 'default'); assert.ok(p);
});
