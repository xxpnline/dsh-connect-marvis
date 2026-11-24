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

const { discoverServicePorts, evaluate, listTargets, pickPageTarget } = await import('../.v2-test/targets/cdp.js');

test('CD200 pickPageTarget empty', async () => {
assert.equal(pickPageTarget([]), undefined); assert.equal(pickPageTarget(null), undefined);
});
test('CD201 pickPageTarget filters non-page', async () => {
const targets = [{ type: 'background_page', webSocketDebuggerUrl: 'ws://bg' }, { type: 'page', webSocketDebuggerUrl: 'ws://p' }]; assert.equal(pickPageTarget(targets).webSocketDebuggerUrl, 'ws://p');
});
test('CD202 pickPageTarget requires debugger url', async () => {
assert.equal(pickPageTarget([{ type: 'page' }, { type: 'page', webSocketDebuggerUrl: '' }]).webSocketDebuggerUrl, ''); // empty string is a string
});
test('CD203 pickPageTarget prefers marvis client url', async () => {
const targets = [{ type: 'page', title: 'Other', url: 'https://x', webSocketDebuggerUrl: 'ws://o' }, { type: 'page', title: '', url: 'https://marvis-client.yyb.qq.com/', webSocketDebuggerUrl: 'ws://m' }]; assert.equal(pickPageTarget(targets).webSocketDebuggerUrl, 'ws://m');
});
test('CD204 pickPageTarget prefers marvis-client url over other pages', async () => {
const targets = [{ type: 'page', title: 'Other', url: 'https://o', webSocketDebuggerUrl: 'ws://o' }, { type: 'page', title: '', url: 'https://marvis-client.yyb.qq.com/app', webSocketDebuggerUrl: 'ws://m' }]; assert.equal(pickPageTarget(targets).webSocketDebuggerUrl, 'ws://m');
});
test('CD205 pickPageTarget falls back to first page', async () => {
const targets = [{ type: 'page', title: 'A', webSocketDebuggerUrl: 'ws://a' }, { type: 'page', title: 'B', webSocketDebuggerUrl: 'ws://b' }]; assert.equal(pickPageTarget(targets).webSocketDebuggerUrl, 'ws://a');
});
test('CD206 listTargets returns array of records', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'page' }, null, 'x', 42] }); try { assert.equal((await listTargets({ cdpPort: 9222 })).length, 1); } finally { globalThis.fetch = original; }
});
test('CD207 listTargets non-array rejects', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => ({}) }); try { await assert.rejects(listTargets({ cdpPort: 9222 }), (e) => e.code === CODES.UNREACHABLE && /did not return an array/.test(e.detail)); } finally { globalThis.fetch = original; }
});
test('CD208 listTargets 401 maps to AUTH', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 401, ok: false }); try { await assert.rejects(listTargets({ cdpPort: 9222 }), (e) => e.code === CODES.AUTH && /cdp http 401/.test(e.detail)); } finally { globalThis.fetch = original; }
});
test('CD209 listTargets network error maps to UNREACHABLE', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); }; try { await assert.rejects(listTargets({ cdpPort: 9222 }), (e) => e.code === CODES.UNREACHABLE && /ECONNREFUSED/.test(e.detail)); } finally { globalThis.fetch = original; }
});
test('CD210 evaluate resolves value from CDP frame', async () => {
const OriginalWS = globalThis.WebSocket; globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send(text) { const m = JSON.parse(text); assert.equal(m.params.expression, '1+1'); listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: 2 } } }) }); }, close() {} }; }; try { assert.equal(await evaluate('ws://x', '1+1', { timeoutMs: 100 }), 2); } finally { globalThis.WebSocket = OriginalWS; }
});
test('CD211 evaluate CDP error maps to UNREACHABLE', async () => {
const OriginalWS = globalThis.WebSocket; globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 1, error: { message: 'bad expression' } }) }); }, close() {} }; }; try { await assert.rejects(evaluate('ws://x', 'bad', { timeoutMs: 100 }), (e) => e.code === CODES.UNREACHABLE && /bad expression/.test(e.detail)); } finally { globalThis.WebSocket = OriginalWS; }
});
test('CD212 evaluate exceptionDetails maps to UNREACHABLE', async () => {
const OriginalWS = globalThis.WebSocket; globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 1, result: { exceptionDetails: { text: 'boom' } } }) }); }, close() {} }; }; try { await assert.rejects(evaluate('ws://x', 'bad', { timeoutMs: 100 }), (e) => e.code === CODES.UNREACHABLE && /cdp exception boom/.test(e.detail)); } finally { globalThis.WebSocket = OriginalWS; }
});
test('CD213 evaluate ignores unrelated ids', async () => {
const OriginalWS = globalThis.WebSocket; globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 2, result: { result: { value: 'wrong' } } }) }); listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: 'right' } } }) }); }, close() {} }; }; try { assert.equal(await evaluate('ws://x', 'x', { timeoutMs: 100 }), 'right'); } finally { globalThis.WebSocket = OriginalWS; }
});
test('CD214 evaluate socket error maps to UNREACHABLE', async () => {
const OriginalWS = globalThis.WebSocket; globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.error({}), 1); }, send() {}, close() {} }; }; try { await assert.rejects(evaluate('ws://x', 'x', { timeoutMs: 100 }), (e) => e.code === CODES.UNREACHABLE && /socket error/.test(e.detail)); } finally { globalThis.WebSocket = OriginalWS; }
});
test('CD215 discoverServicePorts no page', async () => {
const original = globalThis.fetch; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [] }); try { await assert.rejects(discoverServicePorts({ cdpPort: 9222 }), (e) => e.code === CODES.UNREACHABLE && /no Marvis page/.test(e.detail)); } finally { globalThis.fetch = original; }
});
test('CD216 discoverServicePorts missing token', async () => {
const original = globalThis.fetch; const OriginalWS = globalThis.WebSocket; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'page', webSocketDebuggerUrl: 'ws://p', url: 'https://marvis.example' }] }); globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: {} } } }) }); }, close() {} }; }; try { await assert.rejects(discoverServicePorts({ cdpPort: 9222, timeoutMs: 100 }), (e) => e.code === CODES.AUTH && /no gateway token/.test(e.detail)); } finally { globalThis.fetch = original; globalThis.WebSocket = OriginalWS; }
});
test('CD217 discoverServicePorts returns gateway data', async () => {
const original = globalThis.fetch; const OriginalWS = globalThis.WebSocket; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'page', webSocketDebuggerUrl: 'ws://p', url: 'https://marvis.example' }] }); globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: { gateway: { port: 10123, token: 'tok', host: '10.0.0.5' }, extra: 1 } } } }) }); }, close() {} }; }; try { const r = await discoverServicePorts({ cdpPort: 9222, timeoutMs: 100 }); assert.equal(r.gateway.host, '10.0.0.5'); assert.equal(r.gateway.port, 10123); assert.equal(r.gateway.token, 'tok'); assert.equal(r.targetUrl, 'https://marvis.example'); assert.equal(r.ports.extra, 1); } finally { globalThis.fetch = original; globalThis.WebSocket = OriginalWS; }
});
test('CD218 discoverServicePorts defaults host', async () => {
const original = globalThis.fetch; const OriginalWS = globalThis.WebSocket; globalThis.fetch = async () => ({ status: 200, ok: true, json: async () => [{ type: 'page', webSocketDebuggerUrl: 'ws://p' }] }); globalThis.WebSocket = function () { const listeners = {}; return { addEventListener(k, fn) { listeners[k] = fn; if (k === 'open') setTimeout(() => listeners.open({}), 0); }, send() { listeners.message({ data: JSON.stringify({ id: 1, result: { result: { value: { gateway: { port: 10123, token: 'tok' } } } } }) }); }, close() {} }; }; try { const r = await discoverServicePorts({ cdpPort: 9222, timeoutMs: 100 }); assert.equal(r.gateway.host, '127.0.0.1'); } finally { globalThis.fetch = original; globalThis.WebSocket = OriginalWS; }
});
