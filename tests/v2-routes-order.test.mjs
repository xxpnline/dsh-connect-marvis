/**
 * v2 Web route order / dispatch-contract tests.
 *
 * Focus (not covered by tests/web-routes.test.mjs):
 *  - ROUTE_PATHS is a frozen 31-entry table; each spec and its methods array are frozen.
 *  - createWebRoutes emits 31 exact routes followed by exactly one prefix catch-all.
 *  - guard() checks loopback BEFORE method on both read and action endpoints.
 *  - 405 carries Allow for every route spec; method matching is case-insensitive.
 *  - registerWebRoutes rolls back disposers LIFO on partial failure and on dispose.
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { ACTION_PATHS } from '../.v2-test/targets/web-routes-actions.js'
import {
  ROUTE_PATHS,
  WEB_ROUTE_PREFIX,
  createWebRoutes,
  registerWebRoutes,
  resetSummaryInflight,
} from '../.v2-test/targets/web-routes.js'

const NOW = Date.parse('2026-11-24T00:00:00.000Z')

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-v2-order-'))
}

function makeConfig(overrides = {}) {
  return normalizeConfig({ stateDir: tempDir(), quotaGuardEnabled: false, ...overrides })
}

function makeDeps(overrides = {}) {
  return {
    accountStore: { list: () => [], active: () => null },
    resolveToken: async () => { throw new Error('no token') },
    peekWalletCache: () => null,
    limiterSnapshot: async () => ({ active: 0, config: {}, account: {} }),
    now: () => NOW,
    ...overrides,
  }
}

function makeRoutes(overrides = {}) {
  resetSummaryInflight()
  return createWebRoutes({ config: makeConfig(), deps: makeDeps(), locale: 'en', ...overrides })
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

async function call(route, { method = 'GET', url, headers = {}, remote = '127.0.0.1', body } = {}) {
  const res = makeRes()
  const req = {
    method,
    url: url ?? route.path,
    headers: { host: '127.0.0.1:17801', ...headers },
    socket: { remoteAddress: remote },
    on(event, fn) {
      if (body === undefined) return req
      if (event === 'end') setImmediate(() => fn())
      return req
    },
  }
  await route.handler(req, res)
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body) }
}

const EXPECTED_IDS = [
  'summary', 'snapshots', 'usage-days', 'models', 'capabilities', 'diagnostics',
  'account-use', 'account-remove', 'account-test', 'account-refresh',
  'accounts-test-batch', 'accounts-export', 'accounts-import', 'accounts-redetect',
  'activity', 'pool', 'pool-policy', 'routes',
  'cloud-accounts', 'cloud-authorize', 'cloud-import', 'cloud-select', 'cloud-remove', 'cloud-rename', 'cloud-login', 'cloud-check',
  'cloud-qr-start', 'cloud-qr-poll', 'cloud-qr-cancel',
  // v1.15: per-account credit balances, read by the overview's credits card.
  'cloud-wallets',
  // v1.16: the switch bench table, read by the account rows' "paused" badge.
  'cloud-pool',
  // v1.24.36: the near-window reminder setting, written through DSH's settings service.
  'context-warn',
  // v1.25.0: the overflow auto-fold toggle, same settings-service path.
  'context-rescue',
]

const ACTION_IDS = [
  'account-use', 'account-remove', 'account-test', 'account-refresh',
  'accounts-test-batch', 'accounts-export', 'accounts-import', 'accounts-redetect',
  'pool-policy', 'context-warn', 'context-rescue',
  'cloud-import', 'cloud-select', 'cloud-remove', 'cloud-rename', 'cloud-login', 'cloud-check',
  'cloud-qr-start', 'cloud-qr-poll', 'cloud-qr-cancel',
]

test('O01 ROUTE_PATHS is 33 frozen specs with frozen path/method contract fields', () => {
  assert.equal(WEB_ROUTE_PREFIX, '/marvis')
  assert.equal(Object.isFrozen(ROUTE_PATHS), true)
  assert.equal(ROUTE_PATHS.length, 33)
  assert.deepEqual(ROUTE_PATHS.map((spec) => spec.id), EXPECTED_IDS)
  for (const spec of ROUTE_PATHS) {
    assert.equal(Object.isFrozen(spec), true, `spec ${spec.id} must be frozen`)
    assert.equal(Object.isFrozen(spec.methods), true, `spec ${spec.id}.methods must be frozen`)
    assert.equal(spec.kind, 'exact')
    assert.equal(spec.path.startsWith(`${WEB_ROUTE_PREFIX}/`), true, `spec ${spec.id} must live under the prefix`)
    assert.equal(spec.methods.length, 1, `spec ${spec.id} must declare a single method`)
    assert.deepEqual(spec.methods, ACTION_IDS.includes(spec.id) ? ['POST'] : ['GET'], `spec ${spec.id} method`)
  }
  assert.equal(ROUTE_PATHS.filter((spec) => ACTION_IDS.includes(spec.id)).length, 20)
  assert.throws(() => { ROUTE_PATHS[0].id = 'changed' }, TypeError)
  assert.throws(() => { ROUTE_PATHS[0].methods.push('POST') }, TypeError)
  assert.throws(() => { ROUTE_PATHS.push({}) }, TypeError)
})

test('O02 action spec paths are exactly the ACTION_PATHS contract (no drift)', () => {
  const byId = new Map(ROUTE_PATHS.map((spec) => [spec.id, spec]))
  assert.deepEqual(byId.get('account-use').path, ACTION_PATHS.accountUse)
  assert.deepEqual(byId.get('account-remove').path, ACTION_PATHS.accountRemove)
  assert.deepEqual(byId.get('account-test').path, ACTION_PATHS.accountTest)
  assert.deepEqual(byId.get('account-refresh').path, ACTION_PATHS.accountRefresh)
  assert.deepEqual(byId.get('accounts-test-batch').path, ACTION_PATHS.accountsTestBatch)
  assert.deepEqual(byId.get('accounts-export').path, ACTION_PATHS.accountsExport)
  assert.deepEqual(byId.get('accounts-import').path, ACTION_PATHS.accountsImport)
  assert.deepEqual(byId.get('accounts-redetect').path, ACTION_PATHS.accountsRedetect)
  assert.deepEqual(byId.get('pool-policy').path, ACTION_PATHS.poolPolicy)
  assert.deepEqual(byId.get('context-warn').path, ACTION_PATHS.contextWarn)
  assert.deepEqual(byId.get('context-rescue').path, ACTION_PATHS.contextRescue)
  assert.equal(new Set(ROUTE_PATHS.map((spec) => spec.path)).size, ROUTE_PATHS.length, 'every spec must own a distinct path')
  assert.equal(byId.get('routes').path, `${WEB_ROUTE_PREFIX}/routes`)
})

test('O03 createWebRoutes appends exactly one prefix catch-all after 30 exact routes', () => {
  const routes = makeRoutes()
  const exact = ROUTE_PATHS.length
  assert.equal(routes.length, exact + 1)
  assert.deepEqual(routes.slice(0, exact).map((r) => [r.kind, r.path]), ROUTE_PATHS.map((s) => [s.kind, s.path]))
  assert.deepEqual(routes[exact], { kind: 'prefix', path: WEB_ROUTE_PREFIX, handler: routes[exact].handler })
  assert.equal(typeof routes[exact].handler, 'function')
  for (const route of routes) assert.equal(typeof route.handler, 'function', `${route.path} handler`)
  // The catch-all must be last so earlier exact routes always win.
  assert.equal(routes[exact].path.length < routes[exact - 1].path.length, true)
})

test('O04 /routes meta payload publishes every spec path in table order', async () => {
  const routes = makeRoutes()
  const { status, json } = await call(routes[17], { url: '/marvis/routes' })
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.deepEqual(json.routes, ROUTE_PATHS.map((spec) => ({ path: spec.path, kind: spec.kind, methods: [...spec.methods] })))
  assert.equal(json.prefix, WEB_ROUTE_PREFIX)
  assert.equal(json.stale, false)
})

test('O05 guard checks loopback BEFORE method on read endpoints', async () => {
  const routes = makeRoutes()
  const { status, headers, json } = await call(routes[0], { method: 'DELETE', remote: '198.51.100.7' })
  assert.equal(status, 403, 'loopback rejection must win over a bad method')
  assert.equal(json.ok, false)
  assert.equal(json.error.code, 'MARVIS_FORBIDDEN')
  assert.equal(json.error.message, 'Requests must come from loopback.')
  assert.equal(headers.Allow, 'GET')
  assert.deepEqual(Object.keys(json.error), ['code', 'message'], 'envelope error has no enumerable extras')
})

test('O06 guard checks loopback BEFORE method on action endpoints', async () => {
  const routes = makeRoutes()
  const { status, headers, json } = await call(routes[6], { method: 'GET', remote: '203.0.113.9' })
  assert.equal(status, 403, 'action loopback rejection must win over GET-on-POST')
  assert.equal(json.error.code, 'MARVIS_FORBIDDEN')
  assert.equal(json.error.message, 'Requests must come from loopback.')
  assert.equal(headers.Allow, 'POST')
})

test('O07 403 is decided by remote address, Host header and Origin header independently', async () => {
  const routes = makeRoutes()
  for (const headers of [
    { host: 'evil.example:443' },
    { origin: 'http://evil.example:8080' },
    { origin: 'not-a-url' },
  ]) {
    const { status, json } = await call(routes[0], { headers, remote: '127.0.0.1' })
    assert.equal(status, 403, `expected 403 for ${JSON.stringify(headers)}`)
    assert.equal(json.error.code, 'MARVIS_FORBIDDEN')
  }
  for (const headers of [
    { host: 'localhost:17801' },
    { host: '[::1]:17801' },
    { origin: 'http://127.0.0.1:17801' },
  ]) {
    const { status, json } = await call(routes[0], { headers, remote: '127.0.0.1' })
    assert.equal(status, 200, `expected 200 for ${JSON.stringify(headers)}`)
    assert.equal(json.ok, true)
  }
})

test('O08 prefix catch-all returns 403 without Allow off-loopback and 404 with no Allow on-loopback', async () => {
  const routes = makeRoutes()
  const catchAll = routes[ROUTE_PATHS.length]
  const bad = await call(catchAll, { url: '/marvis/does-not-exist', method: 'DELETE', remote: '198.51.100.7' })
  assert.equal(bad.status, 403)
  assert.equal(bad.json.error.code, 'MARVIS_FORBIDDEN')
  assert.equal(bad.headers.Allow, undefined, 'prefix 403 must not claim a method allow-list')
  const good = await call(catchAll, { url: '/marvis/does-not-exist' })
  assert.equal(good.status, 404)
  assert.equal(good.json.error.code, 'MARVIS_NOT_FOUND')
  assert.equal(good.json.error.message, 'Unknown /marvis route.')
  assert.equal(good.headers.Allow, undefined)
})

test('O09 every spec rejects a foreign method with 405 + matching Allow', async () => {
  const routes = makeRoutes()
  for (let index = 0; index < ROUTE_PATHS.length; index += 1) {
    const spec = ROUTE_PATHS[index]
    const wrong = spec.methods[0] === 'GET' ? 'POST' : 'GET'
    const { status, headers, json } = await call(routes[index], { method: wrong })
    assert.equal(status, 405, `route ${spec.id} with ${wrong}`)
    assert.equal(json.ok, false)
    assert.equal(json.error.code, 'MARVIS_METHOD_NOT_ALLOWED')
    assert.equal(json.error.message, `This route only accepts ${spec.methods[0]}.`)
    assert.equal(headers.Allow, spec.methods[0])
  }
})

test('O10 method comparison is case-insensitive; missing method defaults to GET', async () => {
  const routes = makeRoutes()
  const lower = await call(routes[0], { method: 'get' })
  assert.equal(lower.status, 200)
  const posted = await call(routes[6], { method: 'post', url: '/marvis/account-use', body: '' })
  assert.equal(posted.status, 400, 'lowercase post must reach body validation, not be a 405')
  assert.equal(posted.json.error.code, 'MARVIS_CONFIG')
  const absent = await call(routes[0], { method: undefined })
  assert.equal(absent.status, 200, 'undefined method must be treated as GET')
  const actionAbsent = await call(routes[6], { method: undefined, url: '/marvis/account-use' })
  assert.equal(actionAbsent.status, 405)
  assert.equal(actionAbsent.headers.Allow, 'POST')
})

test('O11 registerWebRoutes requires a webServer.register function', () => {
  assert.throws(() => registerWebRoutes({}, { config: makeConfig() }), (err) => err.code === CODES.CONFIG)
  assert.throws(() => registerWebRoutes({ webServer: {} }, { config: makeConfig() }), (err) => err.code === CODES.CONFIG)
  assert.throws(() => registerWebRoutes(null, { config: makeConfig() }), (err) => err.code === CODES.CONFIG)
})

test('O12 successful registration disposes every route in strict LIFO order', () => {
  const events = []
  const registered = []
  const webCtx = {
    webServer: {
      register(route) {
        const id = registered.length
        registered.push(route)
        return {
          dispose() {
            events.push(`dispose:${id}:${route.path}`)
            if (id === 7) throw new Error('best-effort disposer must not abort the rest')
          },
        }
      },
    },
  }
  const dispose = registerWebRoutes(webCtx, { config: makeConfig(), deps: makeDeps() })
  const exact = ROUTE_PATHS.length
  assert.equal(registered.length, exact + 1)
  assert.deepEqual(registered.map((r) => r.path), [...ROUTE_PATHS.map((s) => s.path), WEB_ROUTE_PREFIX])
  assert.deepEqual(events, [])
  dispose()
  assert.equal(events.length, exact + 1)
  assert.deepEqual(events.slice(0, 4), [
    `dispose:${exact}:/marvis`,
    `dispose:${exact - 1}:/marvis/context-rescue`,
    `dispose:${exact - 2}:/marvis/context-warn`,
    `dispose:${exact - 3}:/marvis/cloud-pool`,
  ])
  assert.equal(events.at(-1), 'dispose:0:/marvis/summary')
  dispose()
  assert.equal(events.length, exact + 1, 'combined disposer is one-shot')
})

test('O13 partial registration rolls back only installed routes, in LIFO order', () => {
  const events = []
  let seen = 0
  const boom = new Error('register failed at 5')
  const webCtx = {
    webServer: {
      register(route) {
        const id = seen++
        if (id === 5) throw boom
        events.push(`register:${id}`)
        return () => events.push(`dispose:${id}:${route.path}`)
      },
    },
  }
  assert.throws(() => registerWebRoutes(webCtx, { config: makeConfig(), deps: makeDeps() }), (err) => err === boom)
  assert.deepEqual(events, [
    'register:0', 'register:1', 'register:2', 'register:3', 'register:4',
    'dispose:4:/marvis/capabilities', 'dispose:3:/marvis/models',
    'dispose:2:/marvis/usage-days', 'dispose:1:/marvis/snapshots', 'dispose:0:/marvis/summary',
  ])
})

test('O14 function and object disposers are both supported during rollback', () => {
  const events = []
  let seen = 0
  const webCtx = {
    webServer: {
      register() {
        const id = seen++
        if (id === 3) throw new Error('stop')
        events.push(`register:${id}`)
        return id % 2 === 0
          ? { dispose: () => events.push(`obj:${id}`) }
          : () => events.push(`fn:${id}`)
      },
    },
  }
  assert.throws(() => registerWebRoutes(webCtx, { config: makeConfig(), deps: makeDeps() }), /stop/)
  assert.deepEqual(events, ['register:0', 'register:1', 'register:2', 'obj:2', 'fn:1', 'obj:0'])
})
