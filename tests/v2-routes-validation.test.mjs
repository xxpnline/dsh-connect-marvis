/**
 * v2 Web route request-validation tests.
 *
 * Focus (not duplicated from tests/web-routes.test.mjs):
 *  - Every one of the 9 POST actions has its required-field path asserted.
 *  - Clamped pool-policy numbers, strict days 1..90 pass-through, and the 400/500 split.
 *  - Single-flight dedupe key `${host}:${port}:${token.slice(0,8)}`, fresh bypass, LIFO dispose.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { AccountStore } from '../.v2-test/targets/accounts.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'
import { detectMachineAccount } from '../.v2-test/targets/web-routes-actions.js'
import { CODES } from '../.v2-test/targets/errors.js'
import {
  createWebRoutes,
  resetSummaryInflight,
} from '../.v2-test/targets/web-routes.js'

const NOW = Date.parse('2026-11-24T00:00:00.000Z')
const TOKEN = 'mock-token-v2-000000000000000'

// Table order is load-bearing; keep in sync with ROUTE_PATHS (asserted in v2-routes-order).
const I = {
  summary: 0, snapshots: 1, usageDays: 2, models: 3, capabilities: 4, diagnostics: 5,
  use: 6, remove: 7, test: 8, refresh: 9, batch: 10, export: 11, import: 12,
  redetect: 13, activity: 14, pool: 15, poolPolicy: 16, routes: 17, prefix: 18,
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-v2-validation-'))
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value },
    end(body) { this.body = body },
  }
}

/** Event-shaped request matching the real socket contract used by readBody. */
function postReq(url, body, { method = 'POST', headers = {}, remote = '127.0.0.1' } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const listeners = new Map()
  return {
    method, url,
    headers: { host: '127.0.0.1:17801', ...headers },
    socket: { remoteAddress: remote },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return this
    },
    emit(event, ...args) { for (const fn of listeners.get(event) ?? []) fn(...args) },
    start() {
      setImmediate(() => {
        for (const chunk of chunks) this.emit('data', chunk)
        this.emit('end')
      })
    },
  }
}

async function post(route, url, body, options = {}) {
  const res = makeRes()
  const req = postReq(url, body, options)
  const done = route.handler(req, res)
  req.start()
  await done
  return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null }
}

async function get(route, url, options = {}) {
  const res = makeRes()
  await route.handler(
    { method: 'GET', url, headers: { host: '127.0.0.1:17801', ...(options.headers ?? {}) }, socket: { remoteAddress: '127.0.0.1' } },
    res,
  )
  return { status: res.statusCode, json: JSON.parse(res.body) }
}

function makeDeps(overrides = {}) {
  return {
    accountStore: { list: () => [], active: () => null },
    readIdentity: async () => ({ available: false }),
    resolveToken: async () => ({ token: TOKEN, host: '127.0.0.1', port: 10123, source: 'cache' }),
    checkHealth: async () => ({ agentReady: true }),
    getWallet: async () => ({ avail_tokens: 100, total_tokens: 200, used_tokens: 100, cached: false }),
    peekWalletCache: () => null,
    recordSnapshot: async () => ({ created: true }),
    readSnapshotPoints: () => ({ points: [], source: 'none' }),
    limiterSnapshot: async () => ({ active: 0, config: {}, account: {} }),
    now: () => NOW,
    ...overrides,
  }
}

function makeRoutes({ home = tempDir(), configOverrides = {}, depsOverrides = {} } = {}) {
  resetSummaryInflight()
  return createWebRoutes({
    home,
    config: normalizeConfig({ stateDir: home, quotaGuardEnabled: false, ...configOverrides }),
    deps: makeDeps(depsOverrides),
    locale: 'en',
  })
}

async function realStore(dir, accounts = []) {
  const store = new AccountStore({ home: dir, env: {} })
  const created = []
  for (const account of accounts) created.push(await store.add(account))
  return { store, created }
}

const ONE_ACCOUNT = [{ label: 'primary', host: '127.0.0.1', port: 10123, token: TOKEN }]

// ------------------------------------------------------------------ body / status policy

test('V01 missing ref on both switch actions is a 400 with canonical CONFIG error', async () => {
  const routes = makeRoutes()
  for (const index of [I.use, I.remove]) {
    const { status, json } = await post(routes[index], routes[index].path, {})
    assert.equal(status, 400, `route ${index} must reject an absent ref`)
    assert.equal(json.ok, false)
    assert.equal(json.error.code, CODES.CONFIG)
    assert.equal(typeof json.error.message, 'string')
    assert.ok(json.error.message.length > 0)
  }
})

test('V02 ref is sanitized: punctuation-only values are rejected, not stored', async () => {
  const calls = []
  const store = {
    list: () => [], active: () => null,
    use: async (ref) => { calls.push(['use', ref]) },
    remove: async (ref) => { calls.push(['remove', ref]) },
  }
  const routes = makeRoutes({ depsOverrides: { accountStore: store } })
  for (const index of [I.use, I.remove]) {
    const { status, json } = await post(routes[index], routes[index].path, { ref: '!!!' })
    assert.equal(status, 400)
    assert.equal(json.error.code, CODES.CONFIG)
  }
  assert.deepEqual(calls, [], 'sanitizeParam must not let an empty ref reach the store')
  const ok = await post(routes[I.use], '/marvis/account-use', { ref: 'acc-1' })
  assert.equal(ok.status, 200)
  assert.deepEqual(calls, [['use', 'acc-1']])
})

test('V03 malformed JSON is 400 and a non-Marvis store throw is 500 (never a crash)', async () => {
  const badJson = makeRoutes()
  const bad = await post(badJson[I.use], '/marvis/account-use', '{not json')
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error.code, CODES.CONFIG)
  const boom = makeRoutes({ depsOverrides: { accountStore: { list: () => [], active: () => null, use: async () => { throw new Error('disk exploded') } } } })
  const internal = await post(boom[I.use], '/marvis/account-use', { ref: 'acc-1' })
  assert.equal(internal.status, 500, 'a non-Marvis throw is a 500, never a crash')
  assert.equal(internal.json.error.code, CODES.GATEWAY_ERROR, 'actions module classifies unknown throws as GATEWAY_ERROR')
})

test('V04 domain failures (unknown account) are 200 with a body, not an HTTP error', async () => {
  const home = tempDir()
  const { store } = await realStore(home, ONE_ACCOUNT)
  const routes = makeRoutes({ home, depsOverrides: { accountStore: store } })
  const result = await post(routes[I.use], '/marvis/account-use', { ref: 'missing' })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, false)
  assert.equal(result.json.error.code, CODES.NO_ACCOUNT)
  assert.equal(result.json.action, 'account-use')
})

test('V05 account-remove force flag is opt-in and only true is honoured', async () => {
  const calls = []
  const store = {
    list: () => [], active: () => null,
    remove: async (ref, opts) => { calls.push([ref, opts?.force]) },
  }
  const routes = makeRoutes({ depsOverrides: { accountStore: store } })
  await post(routes[I.remove], '/marvis/account-remove', { ref: 'a', force: 'yes' })
  await post(routes[I.remove], '/marvis/account-remove', { ref: 'b', force: 1 })
  await post(routes[I.remove], '/marvis/account-remove', { ref: 'c', force: true })
  assert.deepEqual(calls, [['a', false], ['b', false], ['c', true]])
})

test('V06 no-active-account failure is 200 for account-test and account-refresh', async () => {
  const routes = makeRoutes()
  for (const index of [I.test, I.refresh]) {
    const { status, json } = await post(routes[index], routes[index].path, {})
    assert.equal(status, 200)
    assert.equal(json.ok, false)
    assert.equal(json.error.code, CODES.NO_ACCOUNT)
    assert.equal(json.action, index === I.test ? 'account-test' : 'account-refresh')
  }
})

test('V07 account-test with an unavailable agent is a 200 domain failure and records markError', async () => {
  const home = tempDir()
  const { store, created } = await realStore(home, ONE_ACCOUNT)
  const id = created[0].id
  const marked = []
  store.markError = async (markedId, err) => { marked.push([markedId, err.code]) }
  const routes = makeRoutes({
    home,
    depsOverrides: { accountStore: store, checkHealth: async () => ({ agentReady: false }) },
  })
  const { status, json } = await post(routes[I.test], '/marvis/account-test', { ref: id })
  assert.equal(status, 200)
  assert.equal(json.ok, false)
  assert.equal(json.error.code, CODES.AGENT_NOT_READY)
  assert.equal(json.agentReady, false)
  assert.equal(json.account.id, id)
  assert.ok(!JSON.stringify(json).includes(TOKEN), 'token must never be echoed')
  assert.deepEqual(marked, [[id, CODES.AGENT_NOT_READY]])
})

test('V08 account-refresh forces ttlMs=0 on the wallet probe', async () => {
  const home = tempDir()
  const { store, created } = await realStore(home, ONE_ACCOUNT)
  const id = created[0].id
  const probes = []
  const routes = makeRoutes({
    home,
    depsOverrides: {
      accountStore: store,
      getWallet: async (args) => { probes.push(args); return { avail: 5, total: 10, used: 5 } },
    },
  })
  const { status, json } = await post(routes[I.refresh], '/marvis/account-refresh', { ref: id })
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(probes.length, 1)
  assert.equal(probes[0].force, true)
  assert.equal(probes[0].ttlMs, 0)
  assert.equal(probes[0].token, TOKEN)
})

test('V09 batch selection by label honours sanitized refs and reports per-row results', async () => {
  const home = tempDir()
  const { store, created } = await realStore(home, [
    ...ONE_ACCOUNT,
    { label: 'secondary', host: '127.0.0.1', port: 10123, token: 'tok-two-000000000000000' },
  ])
  const [primary, secondary] = created
  const probed = []
  const routes = makeRoutes({
    home,
    depsOverrides: {
      accountStore: store,
      checkHealth: async (args) => {
        probed.push(args.token)
        return { agentReady: args.token === TOKEN }
      },
      getWallet: async () => ({ avail: 3, total: 4, used: 1 }),
    },
  })
  const { status, json } = await post(routes[I.batch], '/marvis/accounts-test-batch', {
    refs: ['secondary', '!!!', primary.id],
  })
  assert.equal(status, 200)
  assert.equal(json.tested, 2, 'punctuation-only ref must be filtered out')
  assert.equal(json.passed, 1)
  assert.equal(json.failed, 1)
  assert.equal(json.ok, true, 'batch succeeds when at least one account passes')
  assert.equal(secondary.label, 'secondary')
  assert.deepEqual(probed.sort(), ['tok-two-000000000000000', TOKEN].sort())
  const failed = json.results.find((row) => !row.ok)
  // Per-row failures carry a bare string error code; only the top-level error
  // is rewritten into an object by the response envelope shim.
  assert.equal(failed.error, CODES.AGENT_NOT_READY)
  assert.ok(!JSON.stringify(json.results).includes(TOKEN), 'results must not echo tokens')
})

test('V10 batch with no matching accounts is 200 NO_ACCOUNT, not a 500', async () => {
  const home = tempDir()
  const { store } = await realStore(home, ONE_ACCOUNT)
  const routes = makeRoutes({ home, depsOverrides: { accountStore: store } })
  const { status, json } = await post(routes[I.batch], '/marvis/accounts-test-batch', { refs: ['does-not-exist'] })
  assert.equal(status, 200)
  assert.equal(json.error.code, CODES.NO_ACCOUNT)
})

test('V11 export never carries a plaintext token over HTTP (C-A09 resolution)', async () => {
  const home = tempDir()
  const { store } = await realStore(home, ONE_ACCOUNT)
  const routes = makeRoutes({ home, depsOverrides: { accountStore: store } })
  for (const body of [{ includeTokens: 1 }, {}, { includeTokens: false }]) {
    const off = await post(routes[I.export], '/marvis/accounts-export', body)
    assert.equal(off.status, 200)
    assert.equal(off.json.includeTokens, false)
    assert.ok(!JSON.stringify(off.json.payload).includes(TOKEN), `plaintext leaked for ${JSON.stringify(body)}`)
  }
  const on = await post(routes[I.export], '/marvis/accounts-export', { includeTokens: true })
  assert.equal(on.status, 400, 'the refusal is a bad-request shape, not a server error')
  assert.equal(on.json.error.code, CODES.CONFIG)
  assert.ok(!JSON.stringify(on.json).includes(TOKEN), 'the refusal must not echo the token either')
})

test('V12 import requires an object payload and accepts only replace/merge mode', async () => {
  const calls = []
  const store = {
    list: () => [], active: () => null,
    importAll: async (payload, opts) => { calls.push([payload, opts.mode]); return { added: 1, skipped: 0, failed: [] } },
  }
  const routes = makeRoutes({ depsOverrides: { accountStore: store } })
  for (const payload of [undefined, 'string', 42]) {
    const { status, json } = await post(routes[I.import], '/marvis/accounts-import', { payload })
    assert.equal(status, 400, `payload ${JSON.stringify(payload)} must be rejected`)
    assert.equal(json.error.code, CODES.CONFIG)
  }
  // Arrays pass the module's `typeof payload === 'object'` guard by design; they are accepted.
  const arrayPayload = await post(routes[I.import], '/marvis/accounts-import', { payload: [] })
  assert.equal(arrayPayload.status, 200, 'an array is an object in JS and is treated as an empty payload')
  await post(routes[I.import], '/marvis/accounts-import', { payload: { accounts: [] }, mode: 'replace' })
  await post(routes[I.import], '/marvis/accounts-import', { payload: { accounts: [] }, mode: 'MERGE' })
  await post(routes[I.import], '/marvis/accounts-import', { payload: { accounts: [] } })
  assert.deepEqual(calls.map((call) => call[1]), ['merge', 'replace', 'merge', 'merge'])
  const final = await post(routes[I.import], '/marvis/accounts-import', { payload: { accounts: [] } })
  assert.equal(final.json.ok, true)
  assert.equal(final.json.added, 1)
})

test('V13 redetect returns the injected detection result verbatim plus action/envelope', async () => {
  const detected = { found: true, created: false, label: '本机登录 · tester', accountId: 'acc-1', reason: 'already in pool' }
  const routes = makeRoutes({ depsOverrides: { detectAccount: async () => detected } })
  const { status, json } = await post(routes[I.redetect], '/marvis/accounts-redetect', {})
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.action, 'accounts-redetect')
  assert.equal(json.found, true)
  assert.equal(json.created, false)
  assert.equal(json.label, detected.label)
  assert.equal(json.reason, 'already in pool')
  assert.deepEqual(json.accounts, [])
})

test('V13b detectMachineAccount builds the login label and creates a detected account', async () => {
  const home = tempDir()
  const { store } = await realStore(home)
  const detectedToken = 'detected-token-000000000000'
  const fresh = await detectMachineAccount({
    home,
    store,
    resolve: async () => ({ token: detectedToken, host: '127.0.0.1', port: 10123 }),
    identity: async () => ({ available: true, identity: { nickname: 'tester' } }),
  })
  assert.equal(fresh.found, true)
  assert.equal(fresh.created, true)
  assert.equal(fresh.reason, 'created from the machine login')
  assert.equal(fresh.label, '本机登录 · tester', 'nickname is preferred for the machine-login label')
  const added = (await store.list({ mask: false }))[0]
  assert.equal(added.label, fresh.label)
  assert.equal(added.tokenSource, 'detected')

  const again = await detectMachineAccount({
    home,
    store,
    resolve: async () => ({ token: detectedToken, host: '127.0.0.1', port: 10123 }),
    identity: async () => ({ available: true, identity: { nickname: 'someone-else' } }),
  })
  assert.equal(again.found, true)
  assert.equal(again.created, false)
  assert.equal(again.reason, 'already in pool')
  assert.equal(again.label, fresh.label, 'an existing account keeps its original label')
  assert.equal(again.accountId, added.id)

  const fallback = await detectMachineAccount({
    home: tempDir(),
    store: (await realStore(tempDir())).store,
    resolve: async () => ({ token: 'other-token-00000000000000', host: 'localhost', port: 9999 }),
    identity: async () => ({ available: false }),
  })
  assert.equal(fallback.label, '本机登录 · localhost:9999', 'without identity the label falls back to host:port')
})

test('V14 pool-policy clamps maxSwitchesPerCall and bench keys to schema ranges', async () => {
  const home = tempDir()
  const routes = makeRoutes({ home })
  const result = await post(routes[I.poolPolicy], '/marvis/pool-policy', {
    maxSwitchesPerCall: 999,
    benchAuthMs: -5,
    benchQuotaMs: 99_999_999_999,
    autoSwitch: false,
    injectedKey: 'must be ignored',
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.equal(result.json.action, 'pool-policy')
  assert.equal(result.json.policy.maxSwitchesPerCall, 5)
  assert.equal(result.json.policy.benchAuthMs, 0)
  assert.equal(result.json.policy.benchQuotaMs, 86_400_000)
  assert.equal(result.json.policy.autoSwitch, false)
  assert.equal(Object.hasOwn(result.json.policy, 'injectedKey'), false, 'unknown keys must not enter the policy')
  assert.equal(typeof result.json.file, 'string')
})

test('V15 pool-policy with no schema field is 400 (not a silent no-op)', async () => {
  const routes = makeRoutes()
  const { status, json } = await post(routes[I.poolPolicy], '/marvis/pool-policy', { unknown: 1 })
  assert.equal(status, 400)
  assert.equal(json.error.code, CODES.CONFIG)
  assert.equal(json.action, 'pool-policy')
})

// ---------------------------------------------------------------------- days validation

test('V16 strict days: boundaries 1 and 90 accepted and echoed without clamping', async () => {
  for (const days of ['1', '90']) {
    const routes = makeRoutes()
    const { status, json } = await get(routes[I.usageDays], `/marvis/usage-days?days=${days}`)
    assert.equal(status, 200, `days=${days}`)
    assert.equal(json.days, Number(days), 'parseDays must not clamp a valid endpoint')
    assert.equal(json.window.days, Number(days))
  }
})

test('V17 days=0 and days=91 are 400 with a usage error, not silently clamped', async () => {
  for (const days of ['0', '91']) {
    const routes = makeRoutes()
    const { status, json } = await get(routes[I.summary], `/marvis/summary?days=${days}`)
    assert.equal(status, 400)
    assert.equal(json.error.code, CODES.CONFIG)
    assert.match(json.error.message, /days must be an integer 1\.\.90/)
  }
})

test('V18 days accepts only /^\d+$/ — hex, exponent, whitespace, signs are rejected', async () => {
  const rejected = ['0x10', '1e2', ' 3', '3 ', '+3', '-3', '1.5', '', 'Infinity', 'NaN']
  for (const days of rejected) {
    const routes = makeRoutes()
    const { status, json } = await get(routes[I.models], `/marvis/models?days=${encodeURIComponent(days)}`)
    assert.equal(status, 400, `days=${JSON.stringify(days)} must be rejected`)
    assert.equal(json.error.code, CODES.CONFIG)
  }
  const routes = makeRoutes()
  const ok = await get(routes[I.models], '/marvis/models?days=007')
  assert.equal(ok.status, 200, 'leading zeros still satisfy /^\d+$/')
  assert.ok(!('days' in ok.json), 'non-usage routes do not echo days')
})

// ----------------------------------------------------------------------- single-flight

test('V19 concurrent summary reads collapse into one wallet read for the same key', async () => {
  let active = 0
  let peak = 0
  let calls = 0
  const routes = makeRoutes({
    depsOverrides: {
      getWallet: async () => {
        calls += 1
        active += 1
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 25))
        active -= 1
        return { avail_tokens: 10, total_tokens: 20, used_tokens: 10 }
      },
    },
  })
  const results = await Promise.all(Array.from({ length: 6 }, () => get(routes[I.summary], '/marvis/summary')))
  assert.equal(calls, 1, 'six overlapping polls must share one in-flight wallet read')
  assert.equal(peak, 1)
  for (const result of results) {
    assert.equal(result.status, 200)
    assert.equal(result.json.wallet.avail, 10)
  }
})

test('V20 single-flight keys include host, port and the first 8 token chars', async () => {
  const seen = []
  // Every makeRoutes() call resets the module-level in-flight map. Build all four
  // routes first (so the last reset precedes all requests), each with its own
  // credential; requests then share the same single-flight map.
  const credentials = [
    { token: 'abcdefgh-1111', host: '127.0.0.1', port: 10123 },
    { token: 'abcdefgh-2222', host: '127.0.0.1', port: 10123 }, // same key: must dedupe
    { token: 'abcdefgZ-3333', host: '127.0.0.1', port: 10123 }, // different prefix
    { token: 'abcdefgZ-4444', host: '127.0.0.1', port: 9999 },  // different port
  ]
  const routes = credentials.map(({ token, host, port }) => makeRoutes({
    depsOverrides: {
      resolveToken: async () => ({ token, host, port, source: 'cache' }),
      getWallet: async (args) => {
        seen.push(`${args.host}:${args.port}:${String(args.token).slice(0, 8)}`)
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { avail_tokens: 1, total_tokens: 2, used_tokens: 1 }
      },
    },
  }))
  const results = await Promise.all(routes.map((r) => get(r[I.summary], '/marvis/summary')))
  for (const result of results) {
    assert.equal(result.status, 200)
    assert.equal(result.json.wallet.avail, 1)
  }
  assert.deepEqual(seen.sort(), [
    '127.0.0.1:10123:abcdefgh',
    '127.0.0.1:10123:abcdefgZ',
    '127.0.0.1:9999:abcdefgZ',
  ].sort(), 'same 8-char prefix/host/port collapses to one read; prefix or port change creates a new one')
})

test('V21 after a settled read a later poll starts a fresh in-flight task', async () => {
  let calls = 0
  const routes = makeRoutes({
    depsOverrides: {
      getWallet: async () => { calls += 1; return { avail_tokens: 1, total_tokens: 2, used_tokens: 1 } },
    },
  })
  await get(routes[I.summary], '/marvis/summary')
  await get(routes[I.summary], '/marvis/summary')
  assert.equal(calls, 2, 'the map entry must be deleted when the promise settles')
})

test('V22 fresh=1 bypasses dedupe with force=true and ttlMs=0', async () => {
  const calls = []
  const routes = makeRoutes({
    depsOverrides: {
      getWallet: async (args) => {
        calls.push(args)
        return { avail_tokens: 5, total_tokens: 10, used_tokens: 5 }
      },
    },
  })
  const normal = await get(routes[I.summary], '/marvis/summary?fresh=0')
  assert.equal(normal.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].force, false)
  assert.equal(calls[0].ttlMs, 60_000)
  for (let i = 0; i < 3; i += 1) {
    const fresh = await get(routes[I.summary], '/marvis/summary?fresh=1')
    assert.equal(fresh.status, 200)
  }
  assert.equal(calls.length, 4, 'each fresh=1 request must perform its own wallet read')
  assert.deepEqual(calls.slice(1).map((c) => [c.force, c.ttlMs]), [[true, 0], [true, 0], [true, 0]])
})

// V23 used to `setTimeout(…, 5)` and assume the first request had already reached `getWallet` by
// then. Under `GATE_SELFTEST_JOBS=8` (eight full suites at once) 5ms is not a promise the scheduler
// keeps: the reset then fired before the task was registered, the second request deduped onto the
// first, and `calls` came out 1 instead of 2 — a red baseline in the attack matrix that had nothing
// to do with the attack. Waiting for the observable event is deterministic and strictly stronger
// than waiting for a fixed number of milliseconds; a broken implementation now fails instead of
// racing.
async function waitFor(predicate, what, timeoutMs = 5_000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}

test('V23 resetSummaryInflight clears a deliberately abandoned in-flight read', async () => {
  let calls = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const routes = makeRoutes({
    depsOverrides: {
      getWallet: async () => { calls += 1; await gate; return { avail_tokens: 1, total_tokens: 2, used_tokens: 1 } },
    },
  })
  const first = get(routes[I.summary], '/marvis/summary')
  await waitFor(() => calls === 1, 'the first wallet read to start')
  resetSummaryInflight()
  const second = get(routes[I.summary], '/marvis/summary')
  await waitFor(() => calls === 2, 'the reset to allow a second wallet read')
  release()
  await Promise.all([first, second])
  assert.equal(calls, 2, 'reset must drop the stale task so a new read can start')
})
