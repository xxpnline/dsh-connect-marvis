/**
 * v2 core deep-dive regression suite: i18n, capability matrix, model directory,
 * account pool policy and the cross-process daily/snapshot/activity helpers.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { CONTEXT_WINDOW, DEFAULT_MAX_TOKENS, DEFAULT_MODEL_ID, defaultModel, describeProvider, listModels, readCachedCatalog, refreshModelCatalog, resolveModel } from '../.v2-test/targets/models.js'
import { AccountStore } from '../.v2-test/targets/accounts.js'

test('Y100 model constants match the gateway limits', () => {
  assert.equal(DEFAULT_MODEL_ID, 'default')
  assert.equal(CONTEXT_WINDOW, 49152)
  assert.equal(DEFAULT_MAX_TOKENS, 8192)
})
test('Y101 defaultModel localizes name and description', () => {
  const en = defaultModel('en')
  const zh = defaultModel('zh-CN')
  assert.equal(en.id, 'default')
  assert.equal(en.name, 'Smart mix (local gateway)')
  assert.equal(zh.name, '省心组合（本机 gateway）')
  assert.match(zh.description, /自动选择模型/)
})
test('Y102 listModels always includes the default model', () => {
  assert.deepEqual(listModels(), [defaultModel('en')])
})
test('Y103 listModels converts customModels to custom:<id>', () => {
  const models = listModels({ customModels: [{ id: 'gpt', name: 'GPT' }, { id: 'claude' }] })
  assert.deepEqual(models.slice(1), [
    { id: 'custom:gpt', name: 'GPT', description: 'Marvis custom provider gpt' },
    { id: 'custom:claude', name: 'claude', description: 'Marvis custom provider claude' },
  ])
})
test('Y104 listModels skips entries without an id', () => {
  assert.deepEqual(listModels({ customModels: [null, {}, { id: '   ' }] }), [defaultModel('en')])
})
test('Y105 listModels ignores a non-array customModels', () => {
  assert.deepEqual(listModels({ customModels: 'oops' }), [defaultModel('en')])
})
test('Y106 listModels trims ids', () => {
  const models = listModels({ customModels: [{ id: '  spaced  ' }] })
  assert.equal(models[1].id, 'custom:spaced')
  assert.equal(models[1].name, 'spaced')
})
test('Y107 resolveModel returns the default context and token limits', () => {
  const r = resolveModel('marvis', '')
  assert.deepEqual(r, {
    provider: 'marvis', id: 'default', name: 'Smart mix (local gateway)',
    description: 'The local Marvis gateway picks the model; the cloud provider has the same auto-route as its default slot.',
    context: { contextWindow: 49152 }, defaultMaxTokens: 8192,
  })
})
test('Y108 resolveModel resolves a custom model', () => {
  const r = resolveModel('marvis', 'custom:gpt', { customModels: [{ id: 'gpt', name: 'GPT' }] })
  assert.equal(r.name, 'GPT')
  assert.equal(r.id, 'custom:gpt')
  assert.deepEqual(r.context, { contextWindow: 49152 })
})
test('Y109 resolveModel falls back to the id for an unknown model', () => {
  const r = resolveModel('marvis', 'custom:missing', {})
  assert.equal(r.name, 'custom:missing')
  assert.equal('description' in r, false)
})
test('Y110 describeProvider returns the base text without an account', () => {
  const store = new AccountStore({ home: tmpDir() })
  assert.equal(describeProvider({ accountStore: store }), 'Local Marvis gateway: smart mix + credit balance')
})
test('Y111 describeProvider appends the active label', async () => {
  const home = tmpDir()
  const store = new AccountStore({ home })
  await store.add({ label: 'Main', token: 'tok-main', host: '127.0.0.1', port: 10123 })
  assert.equal(describeProvider({ home, accountStore: store }), 'Local Marvis gateway: smart mix + credit balance · Main')
})
test('Y112 describeProvider falls back when the store throws', () => {
  const broken = { active() { throw new Error('broken') } }
  assert.equal(describeProvider({ accountStore: broken }), 'Local Marvis gateway: smart mix + credit balance')
})
test('Y113 describeProvider localizes the base text', () => {
  const home = tmpDir()
  assert.equal(describeProvider({ home, locale: 'zh-CN', accountStore: new AccountStore({ home }) }), '本机 Marvis gateway：省心组合 + 积分额度')
})

// ---- G5 success path + the G3 scope hole, added in round 9 ----
function catalogResponse(modelId, name) {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ code: 0, providers: [{ provider: 'marvis', plans: [{ enable: 1, models: [{ model_id: modelId, name }] }] }] })
    },
  }
}
test('Y114 refreshModelCatalog persists a catalogue that a scoped reader can see', async () => {
  const home = tmpDir('marvis-refresh-')
  const calls = []
  const result = await refreshModelCatalog({
    home,
    accessKey: 'test-access-key',
    timeoutMs: 500,
    cookieReader: async () => 'openid=abc; accessToken=def',
    fetchImpl: async (url, init) => { calls.push({ url, headers: init.headers }); return catalogResponse('main-auto', 'Main Auto') },
  })
  assert.equal(result.ok, true, 'a well-formed response must succeed: ' + String(result.reason))
  assert.equal(result.count, 1)
  assert.equal(calls.length, 1)
  assert.ok(String(calls[0].url).includes('marvis_list_custom_llm_provider'), 'the documented endpoint is used')
  assert.ok(calls[0].headers['Ual-Access-Signature'], 'the request is signed, not anonymous')
  // G3: no draft stage. A reader resolving the same root must see it immediately.
  const scoped = listModels({}, 'en', { home }).map((m) => m.id)
  assert.ok(scoped.includes('custom:main-auto'), 'the refreshed model is visible without an apply step: ' + scoped.join(','))
  assert.equal(resolveModel('marvis', 'custom:main-auto', {}, 'en', { home }).name, 'Main Auto')
})
test('Y115 the catalogue scope decides which state directory is read', async () => {
  // This is the hole the same review found: before the scope was threaded through, a refresh
  // into an explicit home was invisible to every reader, because the read resolved the state
  // directory from the ambient environment. A refresh that nobody can read is not a refresh.
  const home = tmpDir('marvis-refresh-scope-')
  const other = tmpDir('marvis-refresh-other-')
  const wrote = await refreshModelCatalog({
    home,
    accessKey: 'k',
    timeoutMs: 500,
    cookieReader: async () => 'openid=a; accessToken=b',
    fetchImpl: async () => catalogResponse('split-brain', 'Split Brain'),
  })
  assert.equal(wrote.ok, true)
  assert.ok(listModels({}, 'en', { home }).some((m) => m.id === 'custom:split-brain'), 'the home it was written to must see it')
  assert.ok(!listModels({}, 'en', { home: other }).some((m) => m.id === 'custom:split-brain'), 'a different home must not')
  assert.equal(readCachedCatalog({ home: other }), undefined)
})
test('Y116 a failed refresh leaves an existing catalogue untouched', async () => {
  const home = tmpDir('marvis-refresh-keep-')
  const ok = await refreshModelCatalog({
    home,
    accessKey: 'k',
    timeoutMs: 500,
    cookieReader: async () => 'openid=a; accessToken=b',
    fetchImpl: async () => catalogResponse('keep-me', 'Keep'),
  })
  assert.equal(ok.ok, true)
  const before = listModels({}, 'en', { home }).map((m) => m.id)
  assert.ok(before.includes('custom:keep-me'))
  const failed = await refreshModelCatalog({
    home,
    accessKey: 'k',
    timeoutMs: 500,
    cookieReader: async () => 'openid=a; accessToken=b',
    fetchImpl: async () => { throw new Error('network down') },
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.reason, 'unreachable')
  assert.deepEqual(listModels({}, 'en', { home }).map((m) => m.id), before, 'a failed refresh must not destroy the previous catalogue')
})

// ---- end of generated suite ----
