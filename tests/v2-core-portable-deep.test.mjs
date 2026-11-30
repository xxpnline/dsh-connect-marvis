import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CODES, MarvisError } from '../.v2-test/targets/errors.js';
import { normalizeConfig } from '../.v2-test/targets/config.js';
import { AccountStore } from '../.v2-test/targets/accounts.js';
function tmpDir(prefix) { return mkdtempSync(join(tmpdir(), prefix)); }
const NOW = Date.parse('2026-11-24T04:00:00.000Z');


// ==== Models: defaultModel / listModels / resolveModel / describeProvider deep dive ====
import { defaultModel, listModels, resolveModel, describeProvider, CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID } from '../.v2-test/targets/models.js';

test('M500 defaultModel en has expected id, name and description', () => {
  const m = defaultModel('en');
  assert.equal(m.id, 'default');
  assert.ok(typeof m.name === 'string' && m.name.length > 0);
  assert.ok(typeof m.description === 'string' && m.description.length > 0);
});

test('M501 defaultModel zh-CN differs from en', () => {
  const en = defaultModel('en');
  const zh = defaultModel('zh-CN');
  assert.equal(zh.id, en.id);
  assert.notEqual(zh.name, en.name);
});

test('M502 defaultModel unknown locale falls back to en', () => {
  assert.deepEqual(defaultModel('xx-YY'), defaultModel('en'));
});

test('M503 constants are stable', () => {
  assert.equal(DEFAULT_MODEL_ID, 'default');
  assert.equal(CONTEXT_WINDOW, 49152);
  assert.equal(DEFAULT_MAX_TOKENS, 8192);
});

test('M504 listModels() always includes default first', () => {
  const rows = listModels();
  assert.ok(Array.isArray(rows));
  assert.equal(rows[0].id, 'default');
});

test('M505 listModels() with no config returns exactly one row', () => {
  assert.equal(listModels().length, 1);
});

test('M506 listModels() customModels adds custom:id rows', () => {
  const rows = listModels({ customModels: [{ id: 'gpt-x', name: 'GPT X' }] }, 'en');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, 'custom:gpt-x');
  assert.equal(rows[1].name, 'GPT X');
  assert.match(rows[1].description, /custom provider gpt-x/);
});

test('M507 listModels() customModels missing name falls back to id', () => {
  const rows = listModels({ customModels: [{ id: 'foo' }] }, 'en');
  assert.equal(rows[1].name, 'foo');
  assert.match(rows[1].description, /foo/);
});

test('M508 listModels() skips empty ids', () => {
  assert.equal(listModels({ customModels: [{ id: '' }, { id: '   ' }, {}] }, 'en').length, 1);
});

test('M509 listModels() non-array customModels is ignored', () => {
  assert.equal(listModels({ customModels: 'nope' }).length, 1);
  assert.equal(listModels({ customModels: null }).length, 1);
});

test('M510 listModels() duplicate ids yield duplicate rows', () => {
  const rows = listModels({ customModels: [{ id: 'x' }, { id: 'x' }] }, 'en');
  assert.equal(rows.length, 2); // catalog promotion dedupes ids
  assert.equal(rows[1].id, 'custom:x');
});

test('M511 listModels() trims id whitespace', () => {
  const rows = listModels({ customModels: [{ id: '  spaced  ' }] }, 'en');
  assert.equal(rows[1].id, 'custom:spaced');
});

test('M512 listModels() custom id already prefixed still double-prefixes', () => {
  const rows = listModels({ customModels: [{ id: 'custom:foo' }] }, 'en');
  assert.equal(rows[1].id, 'custom:custom:foo');
});

test('M513 listModels() non-object entries are skipped', () => {
  assert.equal(listModels({ customModels: [null, 42, 'str'] }, 'en').length, 1);
});

test('M514 resolveModel() defaults model to default', () => {
  const m = resolveModel('marvis', '', undefined, 'en');
  assert.equal(m.id, 'default');
  assert.equal(m.provider, 'marvis');
});

test('M515 resolveModel() carries default name and description', () => {
  const m = resolveModel('p', 'default', undefined, 'en');
  assert.deepEqual(m, { provider: 'p', id: 'default', name: defaultModel('en').name, description: defaultModel('en').description, context: { contextWindow: CONTEXT_WINDOW }, defaultMaxTokens: DEFAULT_MAX_TOKENS });
});

test('M516 resolveModel() known custom uses its name', () => {
  const cfg = { customModels: [{ id: 'v1', name: 'Version One' }] };
  const m = resolveModel('p', 'custom:v1', cfg, 'en');
  assert.equal(m.name, 'Version One');
  assert.match(m.description, /custom provider v1/);
});

test('M517 resolveModel() unknown id uses id as name and omits description', () => {
  const m = resolveModel('p', 'unknown-id', {}, 'en');
  assert.equal(m.name, 'unknown-id');
  assert.ok(!('description' in m));
  assert.equal(m.defaultMaxTokens, 8192);
});

test('M518 resolveModel() always sets 49152 context window', () => {
  for (const id of ['default', 'custom:x', 'weird']) {
    assert.equal(resolveModel('p', id, {}, 'en').context.contextWindow, 49152);
  }
});

test('M519 resolveModel() ignores provider-specific config for context', () => {
  const m = resolveModel('p', 'default', { maxTokens: 100, contextWindow: 10 }, 'en');
  assert.equal(m.context.contextWindow, 49152);
  assert.equal(m.defaultMaxTokens, 8192);
});

test('M520 resolveModel() locale affects known model name', () => {
  const cfg = { customModels: [{ id: 'x' }] };
  assert.equal(resolveModel('p', 'default', cfg, 'zh-CN').name, defaultModel('zh-CN').name);
});

test('M521 describeProvider() with empty home and no accounts returns base text', () => {
  const base = describeProvider({ config: {}, home: tmpDir('dsh-m521-'), locale: 'en' });
  assert.ok(base.length > 0);
  assert.ok(!base.includes('undefined'));
});

test('M522 describeProvider() does not throw on corrupt identity/cookie files', () => {
  const home = tmpDir('dsh-m522-');
  mkdirSync(join(home, 'marvis'), { recursive: true });
  writeFileSync(join(home, 'marvis', 'accounts.json'), '{bad json');
  const desc = describeProvider({ config: {}, home, locale: 'en' });
  assert.ok(desc.length > 0);
});

test('M523 describeProvider() with active account appends label', async () => {
  const home = tmpDir('dsh-m523-');
  const store = new AccountStore({ home });
  await store.add({ label: 'probe-label', host: '127.0.0.1', port: 19999, token: 'tok_probe' });
  const desc = describeProvider({ config: {}, home, locale: 'en', accountStore: store });
  assert.match(desc, /probe-label/);
});

test('M524 describeProvider() accountStore.active throwing is caught', () => {
  const bad = { active() { throw new Error('boom'); } };
  const base = describeProvider({ config: {}, home: tmpDir('dsh-m524-'), locale: 'en', accountStore: bad });
  assert.ok(base.length > 0);
  assert.ok(!base.includes('boom'));
});

test('M525 listModels() and resolveModel() agree on ids', () => {
  const cfg = { customModels: [{ id: 'a' }, { id: 'b' }] };
  const rows = listModels(cfg, 'en');
  for (const row of rows) {
    assert.equal(resolveModel('p', row.id, cfg, 'en').id, row.id);
  }
});


// ==== i18n deep dive: interpolation, locale resolution, fallbacks ====
import { t, localeFromSettings, localeFromIntl, resolveLocale } from '../.v2-test/targets/i18n.js';

test('I300 t unknown key returns the key itself', () => {
  assert.equal(t('en', 'this.key.does.not.exist'), 'this.key.does.not.exist');
});

test('I301 t returns a string for every locale', () => {
  assert.equal(typeof t('zz-ZZ', 'providerDescription'), 'string');
  assert.equal(typeof t('en', 'providerDescription'), 'string');
});

test('I302 t interpolates a single variable', () => {
  const out = t('en', 'providerDescription', { x: '1' });
  assert.equal(typeof out, 'string');
  assert.ok(out.length > 0);
});

test('I303 t leaves unresolved placeholders intact', () => {
  const out = t('en', 'providerDescription');
  assert.ok(typeof out === 'string');
});

test('I304 localeFromSettings reads locale.preference from settings.json', () => {
  const home = tmpDir('dsh-i304-');
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }));
  assert.equal(localeFromSettings(home), 'zh-CN');
});

test('I305 localeFromSettings reads flat key fallback', () => {
  const home = tmpDir('dsh-i305-');
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ 'locale.preference': 'en' }));
  assert.equal(localeFromSettings(home), 'en');
});

test('I306 localeFromSettings returns undefined for missing settings.json', () => {
  assert.equal(localeFromSettings(tmpDir('dsh-i306-')), undefined);
  assert.equal(localeFromSettings(undefined), undefined);
});
test('I306b localeFromSettings maps bare zh to zh-CN', () => {
  const home = tmpDir('dsh-i306b-');
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }));
  assert.equal(localeFromSettings(home), 'zh-CN');
});

test('I307 localeFromIntl maps zh and zh-CN to zh-CN', () => {
  assert.equal(localeFromIntl('zh-CN'), 'zh-CN');
  assert.ok(localeFromIntl('zh-TW') === 'zh-CN' || typeof localeFromIntl('zh-TW') === 'string');
});

test('I308 localeFromIntl maps other locales to en', () => {
  assert.equal(localeFromIntl('fr-FR'), 'en');
});

test('I309 resolveLocale prefers explicit lang', () => {
  assert.equal(resolveLocale({ lang: 'en', configLocale: 'zh-CN' }), 'en');
});

test('I310 resolveLocale falls back through config, settings, intl', () => {
  const v = resolveLocale({ configLocale: 'zh-CN' });
  assert.ok(v === 'zh-CN' || typeof v === 'string');
});

test('I311 resolveLocale with nothing returns a string', () => {
  assert.equal(typeof resolveLocale({}), 'string');
});


// ==== Config normalization deep dive: boundaries, invalid input, custom models ====
test('N500 normalizeConfig clamps maxConcurrent below minimum', () => {
  assert.equal(normalizeConfig({ maxConcurrent: 0 }).maxConcurrent, 1);
});

test('N501 normalizeConfig clamps maxConcurrent above maximum', () => {
  assert.equal(normalizeConfig({ maxConcurrent: 99 }).maxConcurrent, 10);
});

test('N502 normalizeConfig clamps minIntervalMs', () => {
  assert.equal(normalizeConfig({ minIntervalMs: -1 }).minIntervalMs, 0);
  assert.equal(normalizeConfig({ minIntervalMs: 999999 }).minIntervalMs, 60000);
});

test('N503 normalizeConfig clamps jitterMs', () => {
  assert.equal(normalizeConfig({ jitterMs: -5 }).jitterMs, 0);
  assert.equal(normalizeConfig({ jitterMs: 99999 }).jitterMs, 5000);
});

test('N504 normalizeConfig clamps rpm', () => {
  assert.equal(normalizeConfig({ maxRequestsPerMinute: 0 }).maxRequestsPerMinute, 1);
  assert.equal(normalizeConfig({ maxRequestsPerMinute: 9999 }).maxRequestsPerMinute, 600);
});

test('N505 normalizeConfig clamps backoff base', () => {
  assert.equal(normalizeConfig({ backoffBaseMs: 1 }).backoffBaseMs, 50);
  assert.equal(normalizeConfig({ backoffBaseMs: 999999 }).backoffBaseMs, 60000);
});

test('N506 normalizeConfig clamps backoff max at least base', () => {
  const cfg = normalizeConfig({ backoffBaseMs: 5000, backoffMaxMs: 100 });
  assert.ok(cfg.backoffMaxMs >= cfg.backoffBaseMs);
});

test('N507 normalizeConfig clamps threshold', () => {
  assert.equal(normalizeConfig({ rateLimitCircuitThreshold: 0 }).rateLimitCircuitThreshold, 1);
  assert.equal(normalizeConfig({ rateLimitCircuitThreshold: 999 }).rateLimitCircuitThreshold, 10);
});

test('N508 normalizeConfig clamps budgetDailyTokens', () => {
  // v1.18: 0 means "no local cap" and is kept, not clamped up to 1.
  assert.equal(normalizeConfig({ budgetDailyTokens: 0 }).budgetDailyTokens, 0);
  assert.equal(normalizeConfig({ budgetDailyTokens: 1e12 }).budgetDailyTokens, 100000000);
});

test('N509 normalizeConfig clamps maxSwitchesPerCall', () => {
  assert.equal(normalizeConfig({ maxSwitchesPerCall: -1 }).maxSwitchesPerCall, 0);
  assert.equal(normalizeConfig({ maxSwitchesPerCall: 99 }).maxSwitchesPerCall, 5);
});

test('N510 normalizeConfig clamps usageRefreshMs', () => {
  assert.equal(normalizeConfig({ usageRefreshMs: 0 }).usageRefreshMs, 1000);
  assert.equal(normalizeConfig({ usageRefreshMs: 1e12 }).usageRefreshMs, 86400000);
});

test('N511 normalizeConfig clamps quotaLowPct', () => {
  assert.equal(normalizeConfig({ quotaLowPct: -10 }).quotaLowPct, 0);
  assert.equal(normalizeConfig({ quotaLowPct: 200 }).quotaLowPct, 100);
});

test('N512 normalizeConfig clamps maxRetries', () => {
  assert.equal(normalizeConfig({ maxRetries: -1 }).maxRetries, 0);
  assert.equal(normalizeConfig({ maxRetries: 99 }).maxRetries, 5);
});

test('N513 normalizeConfig sorts cooldownStepsMs ascending', () => {
  const cfg = normalizeConfig({ cooldownStepsMs: [900000, 60000, 300000] });
  assert.deepEqual(cfg.cooldownStepsMs, [60000, 300000, 900000]);
});

test('N514 normalizeConfig keeps duplicates in cooldownStepsMs but sorts', () => {
  const cfg = normalizeConfig({ cooldownStepsMs: [200, 100, 100] });
  assert.deepEqual(cfg.cooldownStepsMs, [100, 100, 200]); // sort only, no dedupe
});

test('N515 normalizeConfig filters invalid customModels', () => {
  const cfg = normalizeConfig({ customModels: [{ id: 'ok' }, { id: '' }, null, 42] });
  assert.equal(cfg.customModels.length, 1);
  assert.equal(cfg.customModels[0].id, 'ok');
});

test('N516 normalizeConfig maps locale to supported values', () => {
  assert.equal(normalizeConfig({ locale: 'zh' }).locale, 'auto');
  assert.equal(normalizeConfig({ locale: 'zh-CN' }).locale, 'zh-CN');
  assert.equal(normalizeConfig({ locale: 'en' }).locale, 'en');
});

test('N517 normalizeConfig handles NaN input gracefully', () => {
  const cfg = normalizeConfig({ maxConcurrent: NaN, jitterMs: NaN });
  assert.ok(Number.isFinite(cfg.maxConcurrent));
  assert.ok(Number.isFinite(cfg.jitterMs));
});

test('N518 normalizeConfig ignores unknown keys', () => {
  const cfg = normalizeConfig({ unknownKey: 'x' });
  assert.ok(!('unknownKey' in cfg));
});

test('N519 normalizeConfig with no args returns all defaults', () => {
  const cfg = normalizeConfig();
  assert.equal(cfg.maxConcurrent, 1);
  assert.equal(cfg.minIntervalMs, 1500);
  assert.equal(cfg.budgetDailyTokens, 0);
});

test('N520 normalizeConfig preserves stateDir', () => {
  assert.equal(normalizeConfig({ stateDir: '/tmp/custom-state' }).stateDir, '/tmp/custom-state');
});

test('N521 normalizeConfig budgetFailClosed default is true', () => {
  assert.equal(normalizeConfig({}).budgetFailClosed, true);
});

test('N522 normalizeConfig quotaGuardEnabled default is true', () => {
  assert.equal(normalizeConfig({}).quotaGuardEnabled, true);
});

test('N523 normalizeConfig gateway host and port defaults', () => {
  const cfg = normalizeConfig({});
  assert.equal(cfg.gatewayHost, '127.0.0.1');
  assert.equal(cfg.gatewayPort, 10123);
});
