/** v2 core deep-dive: adapter credential resolution, attachment collection, conversation cache. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') { return mkdtempSync(join(tmpdir(), prefix)) }
const NOW = Date.parse('2026-11-24T04:00:00.000Z')

import { MarvisAdapter, resetConversationCache } from '../.v2-test/targets/adapter.js'
import AccountStore from '../.v2-test/targets/accounts.js'

function adapterWith(store, config = {}, deps = {}) {
  return new MarvisAdapter({
    config: normalizeConfig(config),
    home: tmpDir(),
    locale: 'en',
    deps: { accountStore: store, resolveToken: async () => { throw new MarvisError(CODES.AUTH, 'no token') }, checkHealth: async () => ({ agentReady: true }), ...deps },
  })
}
class NoopGateway {
  constructor() {}
  async connect() {}
  async request(event) { if (event === 'conversations.create') return { payload: { conversation_id: 'c1' } }; return { payload: {} } }
  close() {}
}
function addAccount(store, label, token) {
  return store.add({ label, token, host: '127.0.0.1', port: 10123 })
}
async function drain(gen) { for await (const _chunk of gen) {} }

test('R100 resolveCredential prefers the active account over deps.resolveToken', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  await addAccount(store, 'A', 'acc-token')
  const a = adapterWith(store, { gatewayToken: 'cfg-token' }, { resolveToken: async () => ({ token: 'dep-token' }) })
  const c = await a.resolveCredential()
  assert.equal(c.token, 'acc-token')
  assert.equal(c.account.label, 'A')
})
test('R101 resolveCredential returns host, port and token from the active account', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  await addAccount(store, 'A', 'acc-token')
  const c = await adapterWith(store).resolveCredential()
  assert.equal(c.host, '127.0.0.1')
  assert.equal(c.port, 10123)
  assert.equal(c.token, 'acc-token')
})
test('R102 resolveCredential falls back to deps.resolveToken without accounts', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const c = await adapterWith(store, {}, { resolveToken: async () => ({ token: 'dep-token', host: 'h', port: 1 }) }).resolveCredential()
  assert.equal(c.token, 'dep-token')
  assert.equal(c.host, 'h')
  assert.equal(c.account, null)
})
test('R103 resolveCredential picks the next non-benched account', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a1 = await addAccount(store, 'A', 'tok-a')
  await addAccount(store, 'B', 'tok-b')
  // 100_000ms, not 1_000ms: this test only needs "a1 is benched right now". A one-second bench would
  // silently expire on a loaded machine and the failure would blame the product for being slow.
  await store.bench(a1.id, 100000)
  const c = await adapterWith(store).resolveCredential()
  assert.equal(c.token, 'tok-b')
})
test('R104 resolveCredential throws NO_ACCOUNT when all accounts are benched', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a1 = await addAccount(store, 'A', 'tok-a')
  await store.bench(a1.id, 100000)
  await assert.rejects(() => adapterWith(store).resolveCredential(), (e) => e.code === CODES.NO_ACCOUNT && /all accounts are benched/.test(e.message))
})
test('R105 resolveCredential surfaces a deps.resolveToken failure', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const e = new MarvisError(CODES.AUTH, 'dep failed')
  await assert.rejects(() => adapterWith(store, {}, { resolveToken: () => { throw e } }).resolveCredential(), (err) => err === e)
})
test('R106 rotateAccount benches the failing id and activates the next', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a1 = await addAccount(store, 'A', 'tok-a')
  const a2 = await addAccount(store, 'B', 'tok-b')
  const adapter = adapterWith(store)
  const credential = { account: a1, token: a1.token }
  const error = new MarvisError(CODES.AUTH, 'bad token')
  // Bracketed, not banded: the bench is written somewhere inside [before, after], so these two
  // bounds pin the window to exactly 1000ms regardless of how long this test itself takes to run.
  // A "+/-(5000)" band here measured the machine and failed at 18.6s of duration under load.
  const before = Date.now()
  const result = await adapter.rotateAccount(credential, error, { benchAuthMs: 1000 })
  const after = Date.now()
  const benchedUntil = (await store.list()).find((x) => x.id === a1.id).benchedUntil
  assert.equal(result.account.id, a2.id)
  assert.equal(result.token, 'tok-b')
  assert.ok(benchedUntil - before >= 1000, `benched ${benchedUntil - before}ms from before the call, expected about 1000ms`)
  assert.ok(benchedUntil - after <= 1000, `benched ${benchedUntil - after}ms from the call returning, expected about 1000ms`)
  assert.equal((await store.active()).id, a2.id)
})
test('R107 rotateAccount returns null when no alternative remains', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a1 = await addAccount(store, 'A', 'tok-a')
  const result = await adapterWith(store).rotateAccount({ account: a1 }, new MarvisError(CODES.AUTH), { benchAuthMs: 1000 })
  assert.equal(result, null)
})
test('R108 rotateAccount is disabled when autoSwitch is false', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a1 = await addAccount(store, 'A', 'tok-a')
  await addAccount(store, 'B', 'tok-b')
  const result = await adapterWith(store, { autoSwitch: false }).rotateAccount({ account: a1 }, new MarvisError(CODES.AUTH), {})
  assert.equal(result, null)
})
test('R109 poolPolicy merges config flags into the read policy', () => {
  const dir = tmpDir()
  writeFileSync(join(dir, 'pool-policy.json'), JSON.stringify({ autoSwitch: true, maxSwitchesPerCall: 4, benchAuthMs: 123 }))
  const a = adapterWith(null, { maxSwitchesPerCall: 1, autoSwitch: true }, { env: { MARVIS_STATE_DIR: dir } })
  assert.equal(a.poolPolicy().maxSwitchesPerCall, 1)
  assert.equal(a.poolPolicy().benchAuthMs, 123)
})
test('R110 effectiveImageInput returns the base model default', () => {
  const a = adapterWith(null, {})
  assert.equal(a.effectiveImageInput('default'), false)
})
test('R111 effectiveImageInput honours a custom model override', () => {
  const a = adapterWith(null, { customModels: [{ id: 'vision', imageInput: true }, { id: 'text', imageInput: false }] })
  assert.equal(a.effectiveImageInput('custom:vision'), true)
  assert.equal(a.effectiveImageInput('custom:text'), false)
})
test('R112 collectAttachments is disabled by default', () => {
  const a = adapterWith(null, {})
  assert.deepEqual(a.collectAttachments([{ content: [{ type: 'image', data: 'x' }] }], false), [])
})
test('R113 collectAttachments reads block.data', () => {
  const a = adapterWith(null, {})
  const r = a.collectAttachments([{ content: [{ type: 'image', data: 'base64', mimeType: 'image/png' }] }], true)
  assert.equal(r.length, 1)
  assert.equal(r[0].data, 'base64')
  assert.equal(r[0].mime_type, 'image/png')
})
test('R114 collectAttachments reads block.source.data and media_type', () => {
  const a = adapterWith(null, {})
  const r = a.collectAttachments([{ content: [{ type: 'image', source: { data: 'AAA', media_type: 'image/jpeg' } }] }], true)
  assert.equal(r[0].data, 'AAA')
  assert.equal(r[0].mime_type, 'image/jpeg')
})
test('R115 collectAttachments reads block.image and mediaType', () => {
  const a = adapterWith(null, {})
  const r = a.collectAttachments([{ content: [{ type: 'image', image: 'BBB', mediaType: 'image/webp' }] }], true)
  assert.equal(r[0].data, 'BBB')
  assert.equal(r[0].mime_type, 'image/webp')
})
test('R116 collectAttachments caps at four images', () => {
  const a = adapterWith(null, {})
  const blocks = Array.from({ length: 7 }, (_, i) => ({ type: 'image', data: String(i) }))
  assert.equal(a.collectAttachments([{ content: blocks }], true).length, 4)
})
test('R117 collectAttachments ignores non-image blocks and missing data', () => {
  const a = adapterWith(null, {})
  const blocks = [{ type: 'text', text: 'look' }, { type: 'image', mimeType: 'image/png' }]
  assert.deepEqual(a.collectAttachments([{ content: blocks }], true), [])
})
test('R118 ensureConversation caches by session id and honours purpose', async () => {
  resetConversationCache()
  let calls = 0
  const gateway = { request: async () => { calls += 1; return { payload: { conversation_id: 'conv-1' } } } }
  const a = adapterWith(null, {})
  assert.equal(await a.ensureConversation(gateway, { sessionId: 's1' }), 'conv-1')
  assert.equal(await a.ensureConversation(gateway, { sessionId: 's1' }), 'conv-1')
  assert.equal(calls, 1)
  await a.ensureConversation(gateway, { sessionId: 's1', purpose: 'fresh' })
  assert.equal(calls, 2)
})
test('R119 ensureConversation throws when no conversation id is returned', async () => {
  const gateway = { request: async () => ({ payload: {} }) }
  await assert.rejects(() => adapterWith(null, {}).ensureConversation(gateway, { sessionId: 'x' }), (e) => e.code === CODES.GATEWAY_ERROR && /no conversation_id/.test(e.detail))
})
test('R120 rememberConversation evicts the oldest beyond 200 entries', async () => {
  resetConversationCache()
  const a = adapterWith(null, {})
  for (let i = 0; i < 205; i += 1) a.rememberConversation('k' + i, 'c' + i)
  let calls = 0
  const gateway = { request: async () => { calls += 1; return { payload: { conversation_id: 'new' } } } }
  assert.equal(await a.ensureConversation(gateway, { sessionId: 'k0' }), 'new')
  assert.equal(calls, 1)
})
test('R121 providerInfo exposes a description and an id', () => {
  const a = adapterWith(null, { gatewayToken: 'abc' })
  const info = a.providerInfo('marvis')
  assert.equal(info.id, 'marvis')
  assert.equal(typeof info.description, 'string')
})
test('R122 listModels always includes the default model', async () => {
  const a = adapterWith(null, {})
  const models = await a.listModels('marvis')
  assert.ok(models.some((m) => m.id === 'default'))
  assert.ok(models.every((m) => m.provider === 'marvis'))
})
test('R123 stream emits an aborted finish for an already aborted signal', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  await addAccount(store, 'A', 'tok')
  const ac = new AbortController()
  ac.abort()
  const chunks = []
  for await (const c of adapterWith(store).stream({ prompt: 'hi', signal: ac.signal })) chunks.push(c)
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].type, 'finish')
  assert.equal(chunks[0].reason.kind, 'aborted')
  assert.equal(chunks[0].reason.failure.code, 'ABORTED')
})
test('R124 stream rejects an empty flattened prompt', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  await addAccount(store, 'A', 'tok')
  const a = adapterWith(store, { quotaGuardEnabled: false }, { Gateway: NoopGateway, flatten: () => '   ' })
  const chunks = []
  for await (const c of a.stream({ messages: [{ role: 'user', content: 'x' }] })) chunks.push(c)
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.CONFIG)
  assert.match(chunks.at(-1).reason.failure.message, /empty prompt/)
})
test('R125 stream rejects a flattened prompt larger than the byte cap', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  await addAccount(store, 'A', 'tok')
  const a = adapterWith(store, { quotaGuardEnabled: false }, { Gateway: NoopGateway, flatten: () => 'x'.repeat(49152 * 3 + 1) })
  const chunks = []
  for await (const c of a.stream({ messages: [{ role: 'user', content: 'x' }] })) chunks.push(c)
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.CONTEXT_WINDOW_EXCEEDED)
})
test('R126 stream fails closed when no credential can be resolved', async () => {
  const store = new AccountStore({ home: tmpDir(), env: {} })
  const a = adapterWith(store, {}, { resolveToken: () => { throw new MarvisError(CODES.AUTH, 'none') } })
  const chunks = []
  for await (const c of a.stream({ prompt: 'hi' })) chunks.push(c)
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.failure.code, CODES.AUTH)
})

// ---- end of generated suite ----
