/**
 * Direct tests for the handler module carved out of `web-routes-actions.ts` in v1.7.0.
 *
 * The route suite already walks each action end to end through a stub `http` request, so what
 * is left to pin down here is the part the HTTP layer cannot see: what a handler returns, what
 * it refuses, and — the invariant that matters most — that no projection carries a token.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  ACTION_HANDLERS,
  accountRemoveAction,
  accountUseAction,
  accountsExportAction,
  accountsImportAction,
  failure,
  maskAccount,
  poolPolicyAction,
  contextRescueAction,
} from '../.v2-test/targets/account-actions.js'
import { AccountStore } from '../.v2-test/targets/accounts.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { activityPath } from '../.v2-test/targets/activity.js'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-actions-'))
}

/** The minimum `ActionContext` a handler reads; nothing here talks to a gateway. */
function contextAt(home) {
  return { home, env: {}, config: {}, locale: 'zh', deps: {} }
}

async function seeded(home, label = 'primary') {
  const store = new AccountStore({ home, env: {} })
  await store.add({ label, host: '127.0.0.1', port: 10123, token: 'tok-abcd1234efgh', tokenSource: 'manual' })
  return store
}

/** A jar that records what the handler appended, without touching a real gateway. */
function envFor(context, store, body = {}, action = 'test') {
  return {
    action,
    o: context,
    body,
    store,
    probeHealth: async () => ({ code: 0, agentReady: true }),
    probeWallet: async () => ({ avail: 10, total: 20, used: 10 }),
  }
}

test('A01 maskAccount never carries the token, only its shape', () => {
  const masked = maskAccount({ id: 'a1', label: 'primary', host: '127.0.0.1', port: 10123, token: 'tok-abcd1234efgh', tokenSource: 'manual' })
  assert.equal(masked.tokenMasked, 'tok-abcd****(16)')
  assert.equal(Object.prototype.hasOwnProperty.call(masked, 'token'), false)
  assert.equal(JSON.stringify(masked).includes('1234efgh'), false)
  // A record without a token keeps a null mask rather than an empty string.
  assert.equal(maskAccount({ id: 'a2' }).tokenMasked, null)
})

test('A02 failure keeps the canonical code and the localized sentence', () => {
  const domain = failure(new MarvisError(CODES.NO_ACCOUNT, { detail: 'no active account' }), 'zh')
  assert.equal(domain.ok, false)
  assert.equal(domain.error, CODES.NO_ACCOUNT)
  assert.equal(typeof domain.message, 'string')
  assert.equal(domain.message.length > 0, true)
  assert.equal(JSON.stringify(domain).includes('no active account'), false, 'the raw detail is not echoed')

  const unknown = failure(new Error('boom'), 'en')
  assert.equal(unknown.error, CODES.GATEWAY_ERROR)
  assert.equal(typeof unknown.message, 'string')
})

test('A03 poolPolicyAction refuses an empty patch and logs a real one', async () => {
  const home = tempDir()
  const context = contextAt(home)
  const store = await seeded(home)
  await assert.rejects(() => poolPolicyAction(envFor(context, store, {}, 'pool-policy')), /no policy field in body/)

  const result = await poolPolicyAction(envFor(context, store, { autoSwitch: false }, 'pool-policy'))
  assert.equal(result.ok, true)
  assert.equal(result.action, 'pool-policy')
  assert.equal(result.policy.autoSwitch, false)
  assert.equal(result.file, 'pool-policy.json')

  const logged = readFileSync(activityPath(home, {}), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(logged.at(-1).kind, 'pool-policy', 'the view setting is in the activity log, not dropped')
  assert.equal(logged.at(-1).autoSwitch, false)
})

test('A05 accountUse and accountRemove need a ref and report the pool afterwards', async () => {
  const home = tempDir()
  const context = contextAt(home)
  const store = await seeded(home, 'first')
  await store.add({ label: 'second', host: '127.0.0.1', port: 10124, token: 'tok-second000000', tokenSource: 'manual' })

  await assert.rejects(() => accountUseAction(envFor(context, store, {}, 'account-use')), /ref is required/)
  const used = await accountUseAction(envFor(context, store, { ref: 'second' }, 'account-use'))
  assert.equal(used.ok, true)
  assert.equal(used.activeId, store.active()?.id)
  assert.equal(used.accounts.length, 2)
  assert.equal(JSON.stringify(used).includes('tok-second000000'), false, 'the pool is always masked')

  const removed = await accountRemoveAction(envFor(context, store, { ref: 'first' }, 'account-remove'))
  assert.equal(removed.ok, true)
  assert.equal(removed.accounts.length, 1)
  await assert.rejects(() => accountRemoveAction(envFor(context, store, { ref: 'gone' }, 'account-remove')), /no account gone/)
})

test('A06 accountsExport refuses tokens and accountsImport reports what landed', async () => {
  const home = tempDir()
  const context = contextAt(home)
  const store = await seeded(home)

  await assert.rejects(
    () => accountsExportAction(envFor(context, store, { includeTokens: true }, 'accounts-export')),
    /includeTokens is not available over HTTP/,
  )
  const exported = await accountsExportAction(envFor(context, store, {}, 'accounts-export'))
  assert.equal(exported.includeTokens, false)
  assert.equal(JSON.stringify(exported).includes('tok-abcd1234efgh'), false)

  await assert.rejects(() => accountsImportAction(envFor(context, store, {}, 'accounts-import')), /payload is required/)
  const imported = await accountsImportAction(envFor(context, store, {
    mode: 'merge',
    payload: { accounts: [{ label: 'imported', host: '127.0.0.1', port: 10125, token: 'tok-imported00000' }] },
  }, 'accounts-import'))
  assert.equal(imported.added, 1)
  assert.equal(imported.mode, 'merge')
  assert.equal(imported.accounts.length, 2)
})

test('A07 the dispatch table covers every account-pool action id', async () => {
  const { ACTION_PATHS } = await import('../.v2-test/targets/web-routes-actions.js')
  // The path table also carries the five cloud verbs, which are served by `web-routes-cloud`;
  // what matters here is that no pool action is reachable by path but missing from dispatch.
  const POOL_ACTIONS = [
    'account-use',
    'account-remove',
    'account-test',
    'account-refresh',
    'accounts-test-batch',
    'accounts-export',
    'accounts-import',
    'accounts-redetect',
    'pool-policy',
    'context-warn',
    'context-rescue',
  ]
  const handlers = Object.keys(ACTION_HANDLERS).sort()
  assert.equal(JSON.stringify(handlers), JSON.stringify([...POOL_ACTIONS].sort()), 'dispatch has exactly the pool actions')
  for (const id of POOL_ACTIONS) {
    assert.equal(typeof ACTION_PATHS[id.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())], 'string', `${id} has a path`)
  }
  for (const id of ['cloud-import', 'cloud-select', 'cloud-remove', 'cloud-rename', 'cloud-login']) {
    assert.equal(handlers.includes(id), false, `${id} is not a pool handler`)
  }
})


test('A08 contextRescueAction saves a real boolean through the settings writer', async () => {
  const home = tempDir()
  const store = await seeded(home)
  const saved = []
  const ctx = { ...contextAt(home), deps: { saveContextRescue: async (v) => { saved.push(v) } } }
  const off = await contextRescueAction(envFor(ctx, store, { contextRescue: false }, 'context-rescue'))
  assert.equal(off.ok, true)
  assert.equal(off.contextRescue, false)
  const on = await contextRescueAction(envFor(ctx, store, { contextRescue: 'true' }, 'context-rescue'))
  assert.equal(on.contextRescue, true)
  assert.deepEqual(saved, [false, true])
})

test('A09 contextRescueAction refuses coercion traps and a missing writer', async () => {
  const home = tempDir()
  const store = await seeded(home)
  const ctx = { ...contextAt(home), deps: { saveContextRescue: async () => {} } }
  for (const bad of [undefined, null, 0, 1, '', 'yes', []]) {
    await assert.rejects(
      contextRescueAction(envFor(ctx, store, { contextRescue: bad }, 'context-rescue')),
      (err) => err.code === CODES.CONFIG,
      JSON.stringify(bad),
    )
  }
  await assert.rejects(
    contextRescueAction(envFor(contextAt(home), store, { contextRescue: true }, 'context-rescue')),
    (err) => err.code === CODES.CONFIG && /settings service/.test(err.detail),
  )
})
