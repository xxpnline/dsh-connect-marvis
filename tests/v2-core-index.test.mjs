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

const { Config, PROVIDER_ID, SETTINGS_NAMESPACE, apply, describe, inject, name } = await import('../.v2-test/targets/index.js');

test('X200 plugin metadata', async () => {
assert.equal(name, 'dsh-connect-marvis'); assert.equal(PROVIDER_ID, 'marvis'); assert.equal(SETTINGS_NAMESPACE, 'marvis'); assert.deepEqual(inject, ['llm']);
});
test('X201 apply registers adapter and providers', async () => {
// v1.16: both providers share ONE settings namespace, so discovery is registered once, LAST.
const calls = []; const ctx = { llm: { registerAdapter(...a) { calls.push(['adapter', ...a]); return () => {}; }, registerConfigurableProviders(...a) { calls.push(['config', ...a]); return () => {}; }, registerModelDiscovery(...a) { calls.push(['discovery', ...a]); return () => {}; } } }; apply(ctx, { cloudOnly: false }); assert.equal(calls.length, 5); assert.deepEqual(calls.map((c) => c[0]), ['adapter', 'config', 'adapter', 'config', 'discovery']); assert.deepEqual(calls[0][1], ['marvis']); assert.equal(calls[1][1][0].provider, 'marvis'); assert.deepEqual(calls[2][1], ['marvis-cloud']); assert.equal(calls[3][1][0].provider, 'marvis-cloud'); assert.equal(calls[4][1], 'marvis'); // settingsNamespaceOf falls back without a Loader fiber
});
test('X202 apply configurable settings path empty', async () => {
let cfg = []; const ctx = { llm: { registerAdapter: () => () => {}, registerConfigurableProviders(v) { cfg.push(...v); return () => {}; }, registerModelDiscovery: () => () => {} } }; apply(ctx, { cloudOnly: false }); assert.equal(cfg.length, 2); assert.equal(cfg[0].provider, 'marvis'); assert.deepEqual(cfg[0].settingsPath, []); assert.equal(cfg[0].settingsNs, 'marvis'); assert.equal(cfg[0].declared, false); assert.equal(cfg[1].provider, 'marvis-cloud'); assert.deepEqual(cfg[1].settingsPath, []); assert.equal(cfg[1].settingsNs, 'marvis'); // one namespace per Loader entry, so the cloud entry shares it too
assert.equal(cfg[1].declared, false); // adapter-driven entries, not hand-written profile entries with API-key fields
});
test('X203 apply model discovery async', async () => {
let fn; let ns; const ctx = { llm: { registerAdapter: () => () => {}, registerConfigurableProviders: () => () => {}, registerModelDiscovery(namespace, f) { ns = namespace; fn = f; return () => {}; } } }; apply(ctx, { cloudOnly: false }); assert.equal(ns, 'marvis'); const gateway = await fn({ provider: 'marvis' }); assert.ok(gateway.some((m) => m.id === 'default')); const cloud = await fn({ provider: 'marvis-cloud' }); assert.ok(cloud.some((m) => m.id === 'main-auto')); const absent = await fn(); assert.ok(absent.some((m) => m.id === 'main-auto')); // absent/unknown provider => this namespace's own catalogue: the cloud roster
});
test('X204 apply disposal handles', async () => {
let disposed = 0; const ctx = { llm: { registerAdapter: () => () => { disposed++; }, registerConfigurableProviders: () => ({ dispose() { disposed++; } }), registerModelDiscovery: () => () => { disposed++; } }, on(ev, fn) { if (ev === 'dispose') this._d = fn; } }; apply(ctx, { cloudOnly: false }); ctx._d(); assert.equal(disposed, 5);
});
test('X205 apply effect hook', async () => {
let disposed = 0; let effectFn; const ctx = { effect(fn) { effectFn = fn(); }, llm: { registerAdapter: () => () => { disposed++; }, registerConfigurableProviders: () => () => { disposed++; }, registerModelDiscovery: () => () => { disposed++; } } }; apply(ctx, { cloudOnly: false }); assert.ok(effectFn, 'effect hook must be registered'); effectFn(); assert.equal(disposed, 5);
});
test('X206 apply registration failure disposes prior handles', async () => {
let disposed = 0; const ctx = { llm: { registerAdapter: () => () => { disposed++; }, registerConfigurableProviders: () => { throw new Error('fail'); }, registerModelDiscovery: () => () => {} } }; assert.throws(() => apply(ctx, { cloudOnly: false }), /fail/); assert.equal(disposed, 1);
});
test('X207 apply merges raw config', async () => {
let captured; const ctx = { llm: { registerAdapter(ids, adapter) { if (ids[0] === 'marvis') captured = adapter; return () => {}; }, registerConfigurableProviders: () => () => {}, registerModelDiscovery: () => () => {} } }; apply(ctx, { cloudOnly: false, maxConcurrent: 4, locale: 'zh' }); assert.equal(captured.config.maxConcurrent, 4); assert.equal(captured.locale, 'zh-CN');
});
test('X208 apply webServer injection optional', async () => {
let injected = false; const ctx = { llm: { registerAdapter: () => () => {}, registerConfigurableProviders: () => () => {}, registerModelDiscovery: () => () => {} }, inject(deps, fn) { assert.deepEqual(deps, ['webServer']); injected = true; } }; apply(ctx, { cloudOnly: false }); assert.equal(injected, true);
});
test('X209 describe provider and models', async () => {
const d = await describe({ config: {}, home: tmpDir('idesc-') }); assert.equal(d.provider, 'marvis'); assert.ok(Array.isArray(d.models)); assert.ok(d.models.some((m) => m.id === 'default'));
});
test('X210 describe masked token', async () => {
const d = await describe({ config: { gatewayToken: 'secret-token-12345' }, home: tmpDir('idesc2-') }); assert.ok(d.maskedToken.includes('****')); assert.ok(!d.maskedToken.includes('secret-token-12345'));
});
test('X211 describe null token', async () => {
const d = await describe({ config: {}, home: tmpDir('idesc3-') }); assert.equal(d.maskedToken, null);
});
test('X212 describe locale', async () => {
const d = await describe({ config: { locale: 'zh' }, home: tmpDir('idesc4-') }); assert.equal(d.locale, 'zh-CN');
});
test('X213 apply adopts Loader entry id and stops renewal on dispose', async () => {
// In production the settings namespace is the Loader entry id, not a plugin constant.
let cfg = []; const rejections = []; const onRejection = (e) => rejections.push(e); process.on('unhandledRejection', onRejection);
try {
const ctx = { fiber: { entry: { options: { id: 'dsh-connect-marvis' } } }, effect(fn) { this._cleanup = fn(); }, llm: { registerAdapter: () => () => {}, registerConfigurableProviders(v) { cfg.push(...v); return () => {}; }, registerModelDiscovery: () => () => {} } };
const t0 = Date.now(); apply(ctx, { cloudOnly: true }); assert.ok(Date.now() - t0 < 1000, 'apply must not block on renewal'); // renewal is a background timer, never awaited
assert.equal(cfg.length, 1); assert.equal(cfg[0].provider, 'marvis-cloud'); assert.equal(cfg[0].settingsNs, 'dsh-connect-marvis'); // fiber present: the entry id wins over the 'marvis' fallback
assert.equal(typeof ctx._cleanup, 'function'); assert.doesNotThrow(() => ctx._cleanup()); // last effect is the renewal stopper; must clear its timer cleanly
await new Promise((resolve) => setTimeout(resolve, 10)); assert.deepEqual(rejections, []); // stopping the loop must not surface a rejection
} finally { process.off('unhandledRejection', onRejection); }
});
test('X214 apply without fiber arms no renewal timer', async () => {
// Renewal only starts for a real Loader-mounted instance (`cloud && ctx.fiber`); a bare ctx must leave the loop untouched.
const realSetTimeout = globalThis.setTimeout; const armed = []; globalThis.setTimeout = (fn, ms, ...rest) => { armed.push(ms); return realSetTimeout(fn, ms, ...rest); };
try {
let effectFn; const ctx = { effect(fn) { effectFn = fn; }, llm: { registerAdapter: () => () => {}, registerConfigurableProviders: () => () => {}, registerModelDiscovery: () => () => {} } };
assert.ok(!ctx.fiber); apply(ctx, { cloudOnly: true }); assert.deepEqual(armed, []); // no timer at all during apply
assert.equal(typeof effectFn, 'function'); const t0 = Date.now(); effectFn(); assert.ok(Date.now() - t0 < 1000); // dispose path is synchronous and instant
await new Promise((resolve) => realSetTimeout(resolve, 0)); assert.equal(armed.filter((ms) => ms >= 1000).length, 0); // no long-delay renewal timer on a later tick either
} finally { globalThis.setTimeout = realSetTimeout; }
});
