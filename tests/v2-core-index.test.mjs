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
// v0.7 registers two providers (gateway marvis + cloud marvis-cloud), three calls each.
// v1.15 ships cloud-only by default, so the pair is requested explicitly here.
const calls = []; const ctx = { llm: { registerAdapter(...a) { calls.push(['adapter', ...a]); return () => {}; }, registerConfigurableProviders(...a) { calls.push(['config', ...a]); return () => {}; }, registerModelDiscovery(...a) { calls.push(['discovery', ...a]); return () => {}; } } }; apply(ctx, { cloudOnly: false }); assert.equal(calls.length, 6); const gw = calls.filter((c) => c[0] === 'adapter'); assert.deepEqual(gw[0][1], ['marvis']); assert.deepEqual(gw[1][1], ['marvis-cloud']);
});
test('X202 apply configurable settings path empty', async () => {
let cfg = []; const ctx = { llm: { registerAdapter: () => () => {}, registerConfigurableProviders(v) { cfg.push(...v); return () => {}; }, registerModelDiscovery: () => () => {} } }; apply(ctx, { cloudOnly: false }); assert.equal(cfg[0].provider, 'marvis'); assert.deepEqual(cfg[0].settingsPath, []); assert.equal(cfg[0].settingsNs, 'marvis'); assert.equal(cfg[1].provider, 'marvis-cloud'); assert.deepEqual(cfg[1].settingsPath, []); assert.equal(cfg[1].settingsNs, 'marvis-cloud');
});
test('X203 apply model discovery async', async () => {
let fn; const ctx = { llm: { registerAdapter: () => () => {}, registerConfigurableProviders: () => () => {}, registerModelDiscovery(ns, f) { if (ns === 'marvis') fn = f; return () => {}; } } }; apply(ctx, { cloudOnly: false }); const models = await fn(); assert.ok(models.some((m) => m.id === 'default'));
});
test('X204 apply disposal handles', async () => {
let disposed = 0; const ctx = { llm: { registerAdapter: () => () => { disposed++; }, registerConfigurableProviders: () => ({ dispose() { disposed++; } }), registerModelDiscovery: () => () => { disposed++; } }, on(ev, fn) { if (ev === 'dispose') this._d = fn; } }; apply(ctx, { cloudOnly: false }); ctx._d(); assert.equal(disposed, 6);
});
test('X205 apply effect hook', async () => {
let disposed = 0; let effectFn; const ctx = { effect(fn) { effectFn = fn(); }, llm: { registerAdapter: () => () => { disposed++; }, registerConfigurableProviders: () => () => { disposed++; }, registerModelDiscovery: () => () => { disposed++; } } }; apply(ctx, { cloudOnly: false }); assert.ok(effectFn, 'effect hook must be registered'); effectFn(); assert.equal(disposed, 6);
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
