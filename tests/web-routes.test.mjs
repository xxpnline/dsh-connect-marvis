/**
 * U1 route tests (PLAN-UI §4.1): 14 cases, no real network, no real gateway.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../.v2-test/targets/config.js'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { Limiter, accountEntry, recordFailure, recordSuccess } from '../.v2-test/targets/limiter.js'
import { readSnapshotPoints, recordSnapshot } from '../.v2-test/targets/snapshots.js'
import { createWebRoutes, registerWebRoutes, WEB_ROUTE_PREFIX } from '../.v2-test/targets/web-routes.js'

const NOW = Date.parse('2026-11-23T06:00:00.000Z')
const TOKEN = 'mock-token-u1-0000000000000000'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-u1-'))
}

function makeConfig(dir, overrides = {}) {
  return normalizeConfig({ stateDir: dir, quotaGuardEnabled: false, ...overrides })
}

function makeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(key, value) {
      this.headers[key] = value
    },
    end(body) {
      this.body = body
    },
  }
}

async function call(routes, index, url, { method = 'GET', headers = {}, remote = '127.0.0.1' } = {}) {
  const res = makeRes()
  await routes[index].handler(
    { method, url, headers: { host: '127.0.0.1:17801', ...headers }, socket: { remoteAddress: remote } },
    res,
  )
  return { status: res.statusCode, headers: res.headers, json: JSON.parse(res.body) }
}

function makeDeps(overrides = {}) {
  return {
    accountStore: { list: () => [], active: () => null },
    readIdentity: async () => ({
      available: true,
      identity: {
        loggedIn: true,
        loginType: 'wechat',
        nickname: 'Tester',
        openidMasked: 'oAN1****(28)',
        hasAvatar: true,
        tokenExpiresAt: '2026-11-23T10:00:00.000Z',
        tokenExpiresInSec: 3600,
        tokenExpired: false,
      },
      session: { openid: 'oAN1testopenid', accesstoken: 'mv_test' },
    }),
    resolveToken: async () => ({ token: TOKEN, host: '127.0.0.1', port: 10123, source: 'cache' }),
    checkHealth: async () => ({ agentReady: true }),
    getWallet: async () => ({ avail_tokens: 900, total_tokens: 1000, used_tokens: 100, frozen_tokens: 0, cached: false }),
    peekWalletCache: () => null,
    recordSnapshot: async () => ({ created: true }),
    readSnapshotPoints: () => ({ points: [], source: 'none' }),
    limiterSnapshot: async () => ({
      active: 0,
      config: { minIntervalMs: 1500 },
      account: { cooldownUntil: 0, consecutiveRateLimits: 0, nextAllowedAt: 0, daily429: { date: '2026-11-23', count: 2 } },
    }),
    now: () => NOW,
    ...overrides,
  }
}

test('T01 exact routes exported under /marvis (13 reads + 20 actions)', async () => {
  const mod = await import('../.v2-test/targets/web-routes.js')
  assert.deepEqual(Object.keys(mod).sort(), ['ROUTE_PATHS', 'WEB_ROUTE_PREFIX', 'createWebRoutes', 'registerWebRoutes', 'resetSummaryInflight'])
  assert.equal(WEB_ROUTE_PREFIX, '/marvis')
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  assert.equal(routes.length, 34)
  assert.deepEqual(routes.map((route) => [route.kind, route.path]), [
    ['exact', '/marvis/summary'],
    ['exact', '/marvis/snapshots'],
    ['exact', '/marvis/usage-days'],
    ['exact', '/marvis/models'],
    ['exact', '/marvis/capabilities'],
    ['exact', '/marvis/diagnostics'],
    ['exact', '/marvis/account-use'],
    ['exact', '/marvis/account-remove'],
    ['exact', '/marvis/account-test'],
    ['exact', '/marvis/account-refresh'],
    ['exact', '/marvis/accounts-test-batch'],
    ['exact', '/marvis/accounts-export'],
    ['exact', '/marvis/accounts-import'],
    ['exact', '/marvis/accounts-redetect'],
    ['exact', '/marvis/activity'],
    ['exact', '/marvis/pool'],
    ['exact', '/marvis/pool-policy'],
    ['exact', '/marvis/routes'],
    ['exact', '/marvis/cloud-accounts'],
    ['exact', '/marvis/cloud-authorize'],
    ['exact', '/marvis/cloud-import'],
    ['exact', '/marvis/cloud-select'],
    ['exact', '/marvis/cloud-remove'],
    ['exact', '/marvis/cloud-rename'],
    ['exact', '/marvis/cloud-login'],
    ['exact', '/marvis/cloud-check'],
    ['exact', '/marvis/cloud-qr-start'],
    ['exact', '/marvis/cloud-qr-poll'],
    ['exact', '/marvis/cloud-qr-cancel'],
    ['exact', '/marvis/cloud-wallets'],
    ['exact', '/marvis/cloud-pool'],
    ['exact', '/marvis/context-warn'],
    ['exact', '/marvis/context-rescue'],
    ['prefix', '/marvis'],
  ])
})

test('T02 summary happy path (ready, live wallet, limiter, accounts)', async () => {
  const dir = tempDir()
  const routes = createWebRoutes({ config: makeConfig(dir), deps: makeDeps(), locale: 'en' })
  const { status, headers, json } = await call(routes, 0, '/marvis/summary')
  assert.equal(status, 200)
  assert.equal(headers['Content-Type'], 'application/json; charset=utf-8')
  assert.equal(headers['Cache-Control'], 'no-store')
  assert.equal(json.ok, true)
  assert.equal(json.connection.state, 'ready')
  assert.equal(json.connection.agentReady, true)
  assert.equal(json.wallet.source, 'live')
  assert.equal(json.contextWarnRatio, 0.85)
  assert.equal(json.wallet.avail, 900)
  assert.equal(json.wallet.stale, false)
  assert.equal(json.budget.enabled, true)
  assert.equal(json.budget.usedTokens, 0)
  assert.equal(json.limiter.today429, 2)
  assert.equal(json.provider.id, 'marvis')
  assert.equal(json.provider.displayName, 'Marvis')
  assert.equal(json.provider.defaultModel, 'default')
  assert.equal(json.provider.defaultModelName, 'Marvis 默认')
  assert.equal(json.budget.source, 'usage')
  assert.equal(json.connection.error, null)
  assert.deepEqual(json.selection, { provider: null, model: null, reasoningEffort: null, source: 'unknown' })
  assert.equal(json.limiter.active, false)
  assert.equal(json.limiter.cooldownUntil, null)
  assert.equal(json.limiter.nextAllowedAt, null)
  assert.deepEqual(json.accounts, [])
  assert.deepEqual(json.warnings, [])
  // v1.15.1: the console says which half it is, so the client does not have to guess from
  // a probe. Nothing sets cloudOnly here, and the default is the cloud console.
  assert.equal(json.mode, 'cloud')
})

test('T02c an explicit cloudOnly:false reports gateway mode, and the mode never leaks a token', async () => {
  const dir = tempDir()
  const on = createWebRoutes({
    config: { ...makeConfig(dir), cloudOnly: false },
    deps: makeDeps(),
    locale: 'en',
  })
  const { status, json } = await call(on, 0, '/marvis/summary')
  assert.equal(status, 200)
  assert.equal(json.mode, 'gateway')

  const off = createWebRoutes({ config: makeConfig(dir), deps: makeDeps(), locale: 'en' })
  const second = await call(off, 0, '/marvis/summary')
  assert.equal(second.json.mode, 'cloud')
  // The field is a two-word label, not a place credential material could ride along.
  assert.match(second.json.mode, /^(cloud|gateway)$/)
})

test('T03 no token -> 200 with wallet:null and connection no-token', async () => {
  let walletCalls = 0
  const deps = makeDeps({
    accountStore: { list: () => [], active: () => null },
    resolveToken: async () => {
      throw new MarvisError(CODES.AUTH, { detail: 'no credential' })
    },
    getWallet: async () => {
      walletCalls += 1
      return {}
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { status, json } = await call(routes, 0, '/marvis/summary')
  assert.equal(status, 200)
  assert.equal(json.connection.state, 'no-token')
  assert.equal(json.wallet, null)
  assert.equal(walletCalls, 0)
})

test('T03b summary carries the cloud vault count so a cloud-only setup is not read as broken', async () => {
  const dir = tempDir()
  const nowMs = NOW
  mkdirSync(join(dir, 'marvis'), { recursive: true })
  writeFileSync(
    join(dir, 'marvis', 'cloud-accounts.json'),
    JSON.stringify({
      version: 1,
      active: 'openid-live',
      accounts: [
        { openid: 'openid-live', label: 'Live', loginType: 'QC', accessToken: 'a', refreshToken: 'r', guid: 'g', expiresAt: Math.floor(nowMs / 1000) + 86400 * 30, savedAt: nowMs - 1000 },
        { openid: 'openid-dead', label: 'Dead', loginType: 'WX', accessToken: 'a', refreshToken: 'r', guid: 'g', expiresAt: Math.floor(nowMs / 1000) - 10, savedAt: nowMs - 1000 },
      ],
    }),
    'utf8',
  )
  const deps = makeDeps({
    accountStore: { list: () => [], active: () => null },
    resolveToken: async () => ({ token: 'cloud-only-token', host: '127.0.0.1', port: 10123, source: 'token' }),
    checkHealth: async () => {
      throw new MarvisError(CODES.UNREACHABLE, { detail: 'gateway down' })
    },
  })
  const routes = createWebRoutes({ config: makeConfig(dir), home: dir, deps, locale: 'en' })
  const { status, json } = await call(routes, 0, '/marvis/summary')
  assert.equal(status, 200)
  // The local probe still reports the truth...
  assert.equal(json.connection.state, 'unreachable')
  // ...and the new field tells the console there is another way in.
  assert.equal(json.cloud.accounts, 2)
  assert.equal(json.cloud.usable, 1, 'an expired login is not usable')
  assert.equal(json.cloud.active, 'openid-live')
  // The projection must stay token-free: this payload feeds an HTTP route.
  const body = JSON.stringify(json.cloud)
  for (const secret of ['accessToken', 'refreshToken', 'guid', 'a', 'r']) {
    if (secret.length > 3) assert.equal(body.includes(secret), false, 'no credential material leaks: ' + secret)
  }
})

test('T04 wallet failure falls back to cache with source=cache', async () => {
  const deps = makeDeps({
    getWallet: async () => {
      throw new MarvisError(CODES.UNREACHABLE, { detail: 'wallet timeout' })
    },
    peekWalletCache: () => ({ avail: 500, total: 1000, used: 500, frozen: 0, status: 1, cached: true, cachedAt: NOW - 120_000 }),
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { status, json } = await call(routes, 0, '/marvis/summary')
  assert.equal(status, 200)
  assert.equal(json.wallet.source, 'cache')
  assert.equal(json.wallet.stale, true)
  assert.equal(json.wallet.avail, 500)
})

test('T05 budget exceeded -> 200 with over:true (never 500)', async () => {
  const dir = tempDir()
  writeFileSync(
    join(dir, 'usage.json'),
    JSON.stringify({ version: 1, updatedAt: 0, days: {}, lastWallet: null, walletBaseline: null, budget: { date: '2026-11-23', usedTokens: 150 } }),
  )
  const config = makeConfig(dir, { budgetDailyTokens: 100 })
  const routes = createWebRoutes({ config, deps: makeDeps() })
  const { status, json } = await call(routes, 0, '/marvis/summary')
  assert.equal(status, 200)
  assert.equal(json.budget.over, true)
  assert.equal(json.budget.failClosed, true)
  assert.equal(json.budget.usedTokens, 150)
  assert.equal(json.budget.remainingTokens, 0)
})

test('T06 non-GET -> 405 with Allow: GET', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  const { status, headers, json } = await call(routes, 0, '/marvis/summary', { method: 'POST' })
  assert.equal(status, 405)
  assert.equal(headers.Allow, 'GET')
  assert.equal(json.error.code, 'MARVIS_METHOD_NOT_ALLOWED')
  assert.match(json.error.message, /only accepts GET/)
})

test('T07 non-loopback remote address -> 403', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  const { status, json } = await call(routes, 0, '/marvis/summary', { remote: '10.0.0.5' })
  assert.equal(status, 403)
  assert.equal(json.error.code, 'MARVIS_FORBIDDEN')
})

test('T08 handler error -> 500 with credentials redacted', async () => {
  const deps = makeDeps({
    readSnapshotPoints: () => {
      throw new Error('boom token=super-secret-token openid=abc 123e4567-e89b-12d3-a456-426614174000')
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { status, json } = await call(routes, 1, '/marvis/snapshots')
  assert.equal(status, 500)
  assert.equal(json.error.code, 'MARVIS_INTERNAL')
  const text = JSON.stringify(json)
  assert.equal(text.includes('super-secret-token'), false)
  assert.equal(text.includes('123e4567'), false)
  assert.equal(text.includes('<redacted>'), true)
})

test('T09 days outside 1..90 is a 400 usage error, in-range values pass through', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  for (const bad of ['0', '99', 'abc', '-1', '1.5']) {
    const res = await call(routes, 2, `/marvis/usage-days?days=${bad}`)
    assert.equal(res.status, 400, `days=${bad} must be rejected, not silently defaulted`)
    assert.equal(res.json.error.code, 'MARVIS_CONFIG')
  }
  assert.equal((await call(routes, 2, '/marvis/usage-days?days=3')).json.days, 3)
  assert.equal((await call(routes, 2, '/marvis/usage-days?days=90')).json.days, 90)
  assert.equal((await call(routes, 2, '/marvis/usage-days')).json.days, 7)
})

test('T10 snapshots with no points returns [] and source none (no zero filling)', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  const { status, json } = await call(routes, 1, '/marvis/snapshots?days=7')
  assert.equal(status, 200)
  assert.deepEqual(json.points, [])
  assert.equal(json.source, 'none')
  assert.equal(json.note, 'daily quota snapshot (not check-in)')
})

test('T11 snapshots migrate daily/*.json read-only when snapshots.json is absent', async () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'daily'), { recursive: true })
  writeFileSync(
    join(dir, 'daily', '2026-11-22.json'),
    JSON.stringify({ date: '2026-11-22', generatedAt: '2026-11-22T06:00:00.000Z', wallet: { avail: 800, total: 1000, used: 200, frozen: 0 } }),
  )
  const config = makeConfig(dir)
  const routes = createWebRoutes({ config, deps: makeDeps({ readSnapshotPoints }) })
  const { json } = await call(routes, 1, '/marvis/snapshots?days=7')
  assert.equal(json.source, 'daily-migration')
  assert.equal(json.points.length, 1)
  assert.equal(json.points[0].date, '2026-11-22')
  assert.equal(json.points[0].remainingPct, 80)
  assert.equal(existsSync(join(dir, 'snapshots.json')), false)
})

test('T12 usage-days maps stored rows and never touches the gateway', async () => {
  const dir = tempDir()
  writeFileSync(
    join(dir, 'usage.json'),
    JSON.stringify({
      version: 1,
      updatedAt: 0,
      days: {
        '2026-11-23': { input: 10, output: 5, cached: 2, total: 15, source: 'usage_logs', byAgentTag: { chat: 15 } },
        '2026-11-22': { input: 20, output: 7, cached: 3, total: 27, source: 'usage_logs', byAgentTag: { chat: 27 } },
      },
      lastWallet: null,
      walletBaseline: null,
      budget: { date: '2026-11-23', usedTokens: 15 },
    }),
  )
  let walletCalls = 0
  const deps = makeDeps({
    getWallet: async () => {
      walletCalls += 1
      return {}
    },
  })
  const routes = createWebRoutes({ config: makeConfig(dir), deps })
  const { status, json } = await call(routes, 2, '/marvis/usage-days?days=7')
  assert.equal(status, 200)
  assert.equal(json.source, 'usage_logs')
  assert.equal(json.total, 42)
  assert.equal(json.items.length, 2)
  assert.deepEqual(json.items.map((item) => item.date), ['2026-11-23', '2026-11-22'])
  assert.equal(json.items[0].total, 15)
  assert.equal(walletCalls, 0)
})

test('T13 duplicate registration throws, first disposer removes all routes', async () => {
  const server = {
    routes: new Map(),
    register(route) {
      if (this.routes.has(route.path)) throw new Error(`duplicate route ${route.path}`)
      this.routes.set(route.path, route)
      return () => this.routes.delete(route.path)
    },
  }
  const options = { config: makeConfig(tempDir()), deps: makeDeps() }
  const dispose = registerWebRoutes({ webServer: server }, options)
  assert.equal(server.routes.size, 34)
  assert.throws(() => registerWebRoutes({ webServer: server }, options), /duplicate route/)
  assert.equal(server.routes.size, 34)
  dispose()
  assert.equal(server.routes.size, 0)
  const second = registerWebRoutes({ webServer: server }, options)
  assert.equal(server.routes.size, 34)
  second()
})

test('T14 recordSnapshot same-day idempotent; legacy limiter state reads daily429 as 0', async () => {
  const dir = tempDir()
  const config = makeConfig(dir)
  const wallet = { avail: 700, total: 1000, used: 300, frozen: 0 }
  const first = await recordSnapshot({ home: dir, config, wallet, now: NOW })
  const mtime = statSync(join(dir, 'snapshots.json')).mtimeMs
  const second = await recordSnapshot({ home: dir, config, wallet: { ...wallet, avail: 1 }, now: NOW })
  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.equal(statSync(join(dir, 'snapshots.json')).mtimeMs, mtime)
  const state = JSON.parse(readFileSync(join(dir, 'snapshots.json'), 'utf8'))
  assert.deepEqual(Object.keys(state.days), ['2026-11-23'])
  assert.equal(state.days['2026-11-23'].avail, 700)

  assert.equal(accountEntry({}, 'a').daily429.count, 0)
  writeFileSync(join(dir, 'limiter.json'), JSON.stringify({ version: 1, updatedAt: 0, accounts: { acc_default: { nextAllowedAt: 0 } } }))
  const snap = await new Limiter({ config, home: dir }).snapshot()
  assert.equal(snap.today429, 0)
  const bumped = recordFailure(
    { version: 1, updatedAt: 0, accounts: {} },
    { accountId: 'a', now: NOW, error: new MarvisError(CODES.RATE_LIMITED), config: { rateLimitCircuitThreshold: 3, cooldownStepsMs: [60000], backoffBaseMs: 1000, backoffMaxMs: 60000 } },
  )
  assert.equal(bumped.state.accounts.a.daily429.count, 1)
  const kept = recordSuccess(bumped.state, { accountId: 'a', now: NOW })
  assert.equal(kept.accounts.a.daily429.count, 1)
})

test('T15 selection echoes query params (source=query); limiter null/boolean semantics', async () => {
  const deps = makeDeps({
    limiterSnapshot: async () => ({
      active: 2,
      config: { minIntervalMs: 1500 },
      account: {
        cooldownUntil: NOW + 30_000,
        consecutiveRateLimits: 1,
        nextAllowedAt: NOW + 1_500,
        daily429: { date: '2026-11-23', count: 3 },
      },
    }),
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { json } = await call(routes, 0, '/marvis/summary?provider=marvis&model=default&reasoningEffort=high')
  assert.deepEqual(json.selection, { provider: 'marvis', model: 'default', reasoningEffort: 'high', source: 'query' })
  assert.equal(json.limiter.active, true)
  assert.equal(json.limiter.cooldownUntil, NOW + 30_000)
  assert.equal(json.limiter.cooldownRemainingMs, 30_000)
  assert.equal(json.limiter.nextAllowedAt, NOW + 1_500)
  assert.equal(json.limiter.today429, 3)

  const unknownModel = await call(routes, 0, '/marvis/summary?model=not-a-model')
  assert.equal(unknownModel.json.selection.model, null)
  assert.equal(unknownModel.json.selection.source, 'query')
})

test('T16 connection.error is an object: null when ready, coded on failure, HEALTH_FAILED warning', async () => {
  const ready = await call(createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() }), 0, '/marvis/summary')
  assert.equal(ready.json.connection.state, 'ready')
  assert.equal(ready.json.connection.error, null)

  const notReady = await call(
    createWebRoutes({
      config: makeConfig(tempDir()),
      deps: makeDeps({ checkHealth: async () => ({ agentReady: false }) }),
    }),
    0,
    '/marvis/summary',
  )
  assert.equal(notReady.json.connection.state, 'agent-not-ready')
  assert.deepEqual(notReady.json.connection.error, { code: 'MARVIS_AGENT_NOT_READY', message: 'agent_ready=false' })

  const failed = await call(
    createWebRoutes({
      config: makeConfig(tempDir()),
      deps: makeDeps({
        checkHealth: async () => {
          throw new MarvisError(CODES.AUTH, { detail: 'gateway said token=abc123 openid=oAN1secret 123e4567-e89b-12d3-a456-426614174000' })
        },
      }),
    }),
    0,
    '/marvis/summary',
  )
  assert.equal(failed.json.connection.state, 'auth')
  assert.equal(failed.json.connection.error.code, 'MARVIS_AUTH')
  assert.equal(typeof failed.json.connection.error.message, 'string')
  assert.equal(failed.json.connection.error.message.includes('abc123'), false)
  assert.equal(failed.json.connection.error.message.includes('oAN1secret'), false)
  assert.equal(failed.json.connection.error.message.includes('123e4567'), false)
  assert.equal(failed.json.warnings.some((item) => item.code === 'HEALTH_FAILED'), true)
})

test('T17 fresh=1 forces a live wallet read; without it the throttle may return cache', async () => {
  const calls = []
  const deps = makeDeps({
    getWallet: async (args) => {
      calls.push({ force: args.force, ttlMs: args.ttlMs })
      return args.force
        ? { avail_tokens: 900, total_tokens: 1000, used_tokens: 100, frozen_tokens: 0, cached: false }
        : { avail_tokens: 800, total_tokens: 1000, used_tokens: 200, frozen_tokens: 0, cached: true, cachedAt: NOW - 1000 }
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const fresh = await call(routes, 0, '/marvis/summary?fresh=1')
  assert.equal(fresh.json.wallet.source, 'live')
  assert.deepEqual(calls[0], { force: true, ttlMs: 0 })
  const throttled = await call(routes, 0, '/marvis/summary')
  assert.equal(throttled.json.wallet.source, 'cache')
  assert.deepEqual(calls[1], { force: false, ttlMs: 60000 })
})

test('T18 accounts lastError.message is sanitized (no token/openid/UUID leak)', async () => {
  const deps = makeDeps({
    accountStore: {
      list: () => [
        {
          id: 'acc_a1',
          label: 'a1',
          benchedUntil: 0,
          wallet: null,
          lastOkAt: null,
          lastError: {
            code: 'MARVIS_AUTH',
            message: 'TOPSECRET token=abc123 openid=oAN1secret 123e4567-e89b-12d3-a456-426614174000',
            at: '2026-01-01T00:00:00Z',
          },
        },
      ],
      active: () => null,
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { json } = await call(routes, 0, '/marvis/summary')
  const text = JSON.stringify(json)
  for (const secret of ['TOPSECRET', 'abc123', 'oAN1secret', '123e4567']) assert.equal(text.includes(secret), false, secret)
  assert.equal(json.accounts[0].lastError.code, 'MARVIS_AUTH')
  assert.equal(json.accounts[0].lastError.message.length > 0, true)
  assert.equal(json.accounts[0].lastError.message.includes('TOPSECRET'), false)
})

test('T19 cached wallet: stale and updatedAt derive from cachedAt + quotaTtlMs', async () => {
  const cachedAt = NOW - 30_000
  const deps = makeDeps({
    getWallet: async () => ({ avail_tokens: 700, total_tokens: 1000, used_tokens: 300, frozen_tokens: 0, cached: true, cachedAt }),
  })
  const within = await call(createWebRoutes({ config: makeConfig(tempDir(), { quotaTtlMs: 60000 }), deps }), 0, '/marvis/summary')
  assert.equal(within.json.wallet.source, 'cache')
  assert.equal(within.json.wallet.stale, false)
  assert.equal(within.json.wallet.updatedAt, new Date(cachedAt).toISOString())
  const expired = await call(createWebRoutes({ config: makeConfig(tempDir(), { quotaTtlMs: 10000 }), deps }), 0, '/marvis/summary')
  assert.equal(expired.json.wallet.stale, true)
  assert.equal(expired.json.wallet.updatedAt, new Date(cachedAt).toISOString())
})

// ---------------------------------------------------------------- v0.4 action routes
// These cover the mutating console routes. Every case asserts the two invariants that
// matter more than the happy path: credentials never leave masked, and a non-loopback
// peer is refused before the store is touched.

/** A request object with a real stream so `readBody` can consume it. */
function postReq(url, body, { headers = {}, remote = '127.0.0.1', method = 'POST' } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const listeners = new Map()
  return {
    method,
    url,
    headers: { host: '127.0.0.1:17801', ...headers },
    socket: { remoteAddress: remote },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return this
    },
    emit(event, ...args) {
      for (const fn of listeners.get(event) ?? []) fn(...args)
    },
    // Drive the stream on the next tick, matching a real socket.
    start() {
      setImmediate(() => {
        for (const chunk of chunks) this.emit('data', chunk)
        this.emit('end')
      })
    },
  }
}

async function post(routes, index, url, body, options = {}) {
  const res = makeRes()
  const req = postReq(url, body, options)
  const done = routes[index].handler(req, res)
  req.start()
  await done
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null }
}

function makeStore(initial = []) {
  const state = { accounts: initial.map((a) => ({ ...a })), activeId: initial.find((a) => a.active)?.id ?? null, calls: [] }
  return {
    state,
    list({ mask = true } = {}) {
      state.calls.push(['list', mask])
      return state.accounts.map((a) => ({ ...a, token: mask ? `${String(a.token).slice(0, 8)}****(${String(a.token).length})` : a.token }))
    },
    active() {
      return state.accounts.find((a) => a.id === state.activeId) ?? null
    },
    async use(ref) {
      state.calls.push(['use', ref])
      const found = state.accounts.find((a) => a.id === ref || a.label === ref)
      if (!found) throw new MarvisError(CODES.NO_ACCOUNT, { detail: `no account matching ${ref}` })
      state.activeId = found.id
    },
    async remove(ref) {
      state.calls.push(['remove', ref])
      state.accounts = state.accounts.filter((a) => a.id !== ref)
      if (state.activeId === ref) state.activeId = null
    },
    async markOk(id) {
      state.calls.push(['markOk', id])
    },
    async markError(id, error) {
      state.calls.push(['markError', id, error?.code])
    },
  }
}

// Three console read routes (models/capabilities/diagnostics) sit in front of the actions,
// so the action indices are 6-9. Kept in one place so a route reshuffle is a one-line fix.
const ACTION_INDEX = { use: 6, remove: 7, test: 8, refresh: 9, batch: 10, export: 11, import: 12, redetect: 13 }

test('T20 action routes are POST-only', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps() })
  for (const index of Object.values(ACTION_INDEX)) {
    const res = makeRes()
    await routes[index].handler({ method: 'GET', url: routes[index].path, headers: { host: '127.0.0.1:17801' }, socket: { remoteAddress: '127.0.0.1' } }, res)
    assert.equal(res.statusCode, 405, routes[index].path)
    assert.equal(JSON.parse(res.body).error.code, 'MARVIS_METHOD_NOT_ALLOWED')
  }
})

test('T21 action routes refuse non-loopback peers before touching the store', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  for (const index of Object.values(ACTION_INDEX)) {
    const { status, json } = await post(routes, index, routes[index].path, { ref: 'a1' }, { remote: '10.1.2.3' })
    assert.equal(status, 403, routes[index].path)
    assert.equal(json.error.code, 'MARVIS_FORBIDDEN')
  }
  assert.equal(store.state.calls.length, 0, 'store must not be consulted for a remote peer')
})

test('T22 account-use switches the active account and never echoes a token', async () => {
  const store = makeStore([
    { id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true },
    { id: 'a2', label: 'L2', host: '127.0.0.1', port: 10124, token: 'tok-bbbbbbbbbbbbbbbb' },
  ])
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  const { status, json } = await post(routes, ACTION_INDEX.use, '/marvis/account-use', { ref: 'a2' })
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.activeId, 'a2')
  assert.equal(store.state.activeId, 'a2')
  const text = JSON.stringify(json)
  assert.equal(text.includes('tok-bbbbbbbbbbbbbbbb'), false, 'raw token must never appear')
  assert.equal(json.accounts.find((a) => a.id === 'a2').tokenMasked, 'tok-bbbb****(20)')
})

test('T23 account-use with an unknown ref is a canonical failure, not a crash', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  const { status, json } = await post(routes, ACTION_INDEX.use, '/marvis/account-use', { ref: 'nope' })
  assert.equal(status, 200)
  assert.equal(json.ok, false)
  assert.equal(json.error.code, CODES.NO_ACCOUNT)
  assert.equal(json.message.length > 0, true)
})

test('T24 account-use without a ref is a 400 usage error', async () => {
  const store = makeStore()
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  const { status, json } = await post(routes, ACTION_INDEX.use, '/marvis/account-use', {})
  assert.equal(status, 400)
  assert.equal(json.error.code, CODES.CONFIG)
})

test('T25 malformed JSON body is a 400, never a 500', async () => {
  const store = makeStore()
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  const { status, json } = await post(routes, ACTION_INDEX.use, '/marvis/account-use', 'not-json{')
  assert.equal(status, 400)
  assert.equal(json.error.code, CODES.CONFIG)
  assert.equal(store.state.calls.length, 0)
})

test('T26 account-remove drops the account and clears activeId', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: store }) })
  const { status, json } = await post(routes, ACTION_INDEX.remove, '/marvis/account-remove', { ref: 'a1' })
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.activeId, null)
  assert.equal(json.accounts.length, 0)
})

test('T27 account-test success marks the account ok and returns the wallet', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const deps = makeDeps({
    accountStore: store,
    checkHealth: async () => ({ agentReady: true }),
    getWallet: async () => ({ avail: 900, total: 1000, used: 100, frozen: 0 }),
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { status, json } = await post(routes, ACTION_INDEX.test, '/marvis/account-test', {})
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.agentReady, true)
  assert.deepEqual(json.wallet, { avail: 900, total: 1000, used: 100 })
  assert.deepEqual(store.state.calls.find((c) => c[0] === 'markOk'), ['markOk', 'a1'])
})

test('T28 account-test auth failure is reported and recorded, not thrown', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const deps = makeDeps({
    accountStore: store,
    checkHealth: async () => {
      throw new MarvisError(CODES.AUTH, { status: 401, detail: 'health http 401' })
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { status, json } = await post(routes, ACTION_INDEX.test, '/marvis/account-test', {})
  assert.equal(status, 200, 'a failed probe is data for the console, not an HTTP error')
  assert.equal(json.ok, false)
  assert.equal(json.error.code, CODES.AUTH)
  assert.equal(json.agentReady, false)
  assert.deepEqual(store.state.calls.find((c) => c[0] === 'markError'), ['markError', 'a1', CODES.AUTH])
})

test('T29 account-test with no accounts is MARVIS_NO_ACCOUNT', async () => {
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps: makeDeps({ accountStore: makeStore() }) })
  const { status, json } = await post(routes, ACTION_INDEX.test, '/marvis/account-test', {})
  assert.equal(status, 200)
  assert.equal(json.error.code, CODES.NO_ACCOUNT)
})

test('T30 account-refresh forces a live read (ttlMs 0)', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  let seen = null
  const deps = makeDeps({
    accountStore: store,
    getWallet: async (options) => {
      seen = options
      return { avail: 500, total: 1000, used: 500, frozen: 0 }
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { json } = await post(routes, ACTION_INDEX.refresh, '/marvis/account-refresh', {})
  assert.equal(json.ok, true)
  assert.equal(json.wallet.avail, 500)
  assert.equal(seen.force, true)
  assert.equal(seen.ttlMs, 0)
})

test('T31 action failure text never leaks a gateway message', async () => {
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const deps = makeDeps({
    accountStore: store,
    checkHealth: async () => {
      throw new MarvisError(CODES.GATEWAY_ERROR, { detail: 'TOPSECRET token=abc123 openid=oAN1secret' })
    },
  })
  const routes = createWebRoutes({ config: makeConfig(tempDir()), deps })
  const { json } = await post(routes, ACTION_INDEX.test, '/marvis/account-test', {})
  const text = JSON.stringify(json)
  for (const secret of ['TOPSECRET', 'abc123', 'oAN1secret']) assert.equal(text.includes(secret), false, secret)
})

// ---------------------------------------------------------------------------
// v0.5 account-pool actions: batch test, export/import, redetect, activity log.
// The pool below is a real AccountStore over a temp dir, not a stub: these paths
// write files, and only a real store proves the round-trip.
// ---------------------------------------------------------------------------

const POOL_INDEX = { batch: 10, export: 11, import: 12, redetect: 13, activity: 14 }

async function realStore(dir) {
  const { AccountStore } = await import('../.v2-test/targets/accounts.js')
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'good', host: '127.0.0.1', port: 10123, token: 'tok-good-0000000000000000' })
  await store.add({ label: 'bad', host: '127.0.0.1', port: 10123, token: 'tok-bad-00000000000000000' })
  return store
}

test('T45 batch test probes every selected account and reports pass/fail per row', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({
    home: dir,
    config: makeConfig(dir),
    deps: makeDeps({
      accountStore: store,
      checkHealth: async ({ token }) => {
        if (String(token).startsWith('tok-bad')) throw new MarvisError(CODES.AUTH, { detail: 'health http 401' })
        return { agentReady: true }
      },
    }),
  })
  const { status, json } = await post(routes, POOL_INDEX.batch, '/marvis/accounts-test-batch', { refs: ['good', 'bad'] })
  assert.equal(status, 200)
  assert.equal(json.tested, 2)
  assert.equal(json.passed, 1)
  assert.equal(json.failed, 1)
  const bad = json.results.find((row) => row.label === 'bad')
  assert.equal(bad.ok, false)
  assert.equal(bad.error, CODES.AUTH)
  const badRow = store.list({ mask: false }).find((row) => row.label === 'bad')
  assert.equal(badRow.lastError.code, CODES.AUTH)
})

test('T46 batch test with no accounts is a domain refusal, not a 500', async () => {
  const dir = tempDir()
  const { AccountStore } = await import('../.v2-test/targets/accounts.js')
  const empty = new AccountStore({ home: dir, env: {} })
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: empty }) })
  const { status, json } = await post(routes, POOL_INDEX.batch, '/marvis/accounts-test-batch', { refs: [] })
  assert.equal(status, 200)
  assert.equal(json.ok, false)
  assert.equal(json.error.code, CODES.NO_ACCOUNT)
})

test('T47 export never carries a plaintext token over HTTP (C-A09 resolution)', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const plain = await post(routes, POOL_INDEX.export, '/marvis/accounts-export', {})
  assert.equal(plain.status, 200)
  assert.equal(plain.json.includeTokens, false)
  assert.equal(JSON.stringify(plain.json.payload).includes('tok-good-0000'), false)
  assert.match(plain.json.payload.accounts[0].tokenMasked, /\*\*\*\*\(/)
  // `includeTokens: true` is refused outright. It used to hand back plaintext over HTTP, which
  // CONTRACTS-V2 C-A09 left in a TBD conflict state and C-P12 forbids; the switch now lives in
  // `marvis accounts export --include-tokens --out <file>`, where the file system is the boundary.
  const withTokens = await post(routes, POOL_INDEX.export, '/marvis/accounts-export', { includeTokens: true })
  assert.equal(withTokens.status, 400)
  assert.equal(withTokens.json.error.code, CODES.CONFIG)
  assert.equal(JSON.stringify(withTokens.json).includes('tok-good-0000'), false)
})

test('T48 import merges without duplicating labels and skips rows without a token', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const payload = {
    accounts: [
      { label: 'imported', host: '127.0.0.1', port: 10123, token: 'tok-import-000000000000000' },
      { label: 'good', host: '127.0.0.1', port: 10123, token: 'tok-dupe-00000000000000000' },
      { label: 'masked-only', host: '127.0.0.1', port: 10123, tokenMasked: 'tok-****(8)' },
    ],
  }
  const { status, json } = await post(routes, POOL_INDEX.import, '/marvis/accounts-import', { payload, mode: 'merge' })
  assert.equal(status, 200)
  assert.equal(json.added, 1)
  assert.equal(json.skipped, 2)
  assert.equal(store.list().length, 3)
  assert.equal(json.accounts.some((row) => row.label === 'imported'), true)
})

test('T49 import replace clears the pool first, then adds', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const payload = { accounts: [{ label: 'only', host: 'localhost', port: 10123, token: 'tok-only-00000000000000000' }] }
  const { json } = await post(routes, POOL_INDEX.import, '/marvis/accounts-import', { payload, mode: 'replace' })
  assert.equal(json.added, 1)
  assert.deepEqual(store.list().map((row) => row.label), ['only'])
})

test('T50 redetect adopts the machine login and is idempotent on a second call', async () => {
  const dir = tempDir()
  const { AccountStore } = await import('../.v2-test/targets/accounts.js')
  const { detectMachineAccount } = await import('../.v2-test/targets/web-routes-actions.js')
  const store = new AccountStore({ home: dir, env: {} })
  // The real gateway token rotates with the Marvis session, so the test injects the two
  // boundaries (token resolution and the renderer cookie) and still exercises the store work.
  const detectAccount = (args) => detectMachineAccount({
    ...args,
    resolve: async () => ({ token: 'tok-machine-00000000000000000', host: '127.0.0.1', port: 10123 }),
    identity: async () => ({ available: true, identity: { nickname: '测试机', openidMasked: 'oTES****(28)' } }),
  })
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store, detectAccount }) })
  const first = await post(routes, POOL_INDEX.redetect, '/marvis/accounts-redetect', {})
  assert.equal(first.json.found, true)
  assert.equal(first.json.created, true)
  assert.equal(first.json.label, '本机登录 · 测试机')
  assert.equal(store.list().length, 1)
  const second = await post(routes, POOL_INDEX.redetect, '/marvis/accounts-redetect', {})
  assert.equal(second.json.created, false)
  assert.equal(store.list().length, 1)
})

test('T51 the activity route returns newest first and never leaks the token', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  await post(routes, POOL_INDEX.batch, '/marvis/accounts-test-batch', { refs: ['good'] })
  await post(routes, 6, '/marvis/account-use', { ref: 'good' })
  const { status, json } = await call(routes, POOL_INDEX.activity, '/marvis/activity?limit=10')
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.ok(json.total >= 2)
  assert.equal(json.items[0].kind, 'account-use')
  assert.equal(JSON.stringify(json).includes('tok-good-0000'), false)
})

test('T52 activity honours the limit parameter and bad values fall back to 50', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  for (let i = 0; i < 3; i += 1) await post(routes, 6, '/marvis/account-use', { ref: 'good' })
  const two = await call(routes, POOL_INDEX.activity, '/marvis/activity?limit=2')
  assert.equal(two.json.items.length, 2)
  assert.equal(two.json.limit, 2)
  const bad = await call(routes, POOL_INDEX.activity, '/marvis/activity?limit=abc')
  assert.equal(bad.json.limit, 50)
})

test('T52b the activity route filters by kind and pages with offset', async () => {
  const dir = tempDir()
  const store = await realStore(dir)
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const useIndex = routes.findIndex((r) => r.path === '/marvis/account-use')
  for (let i = 0; i < 3; i += 1) await post(routes, useIndex, '/marvis/account-use', { ref: 'good' })
  const testIndex = routes.findIndex((r) => r.path === '/marvis/account-test')
  for (let i = 0; i < 2; i += 1) await post(routes, testIndex, '/marvis/account-test', { ref: 'good' })
  const uses = await call(routes, POOL_INDEX.activity, '/marvis/activity?kind=account-use&limit=2')
  assert.equal(uses.status, 200)
  assert.equal(uses.json.items.length, 2)
  assert.ok(uses.json.items.every((item) => item.kind === 'account-use'), 'the filter is applied by the server')
  assert.ok(uses.json.matched >= 3)
  assert.equal(uses.json.next, 2)
  const rest = await call(routes, POOL_INDEX.activity, '/marvis/activity?kind=account-use&limit=2&offset=2')
  assert.ok(rest.json.items.length >= 1)
  assert.equal(rest.json.offset, 2)
  const kinds = await call(routes, POOL_INDEX.activity, '/marvis/activity?limit=1')
  assert.ok(Array.isArray(kinds.json.kinds) && kinds.json.kinds.length >= 2, 'every kind is counted, not just the page')
  assert.equal(kinds.json.items.length, 1)
  const junk = await call(routes, POOL_INDEX.activity, '/marvis/activity?offset=-4&kind=%20%20')
  assert.equal(junk.json.offset, 0, 'a negative offset falls back to the first page')
})
test('T53 /marvis/pool reports the effective policy and masked candidacy', async () => {
  const dir = tempDir()
  const store = makeStore([
    { id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true, benchedUntil: Date.now() + 60000, lastError: { code: 'MARVIS_QUOTA', message: 'x' } },
    { id: 'a2', label: 'L2', host: '127.0.0.1', port: 10124, token: 'tok-bbbbbbbbbbbbbbbb' },
  ])
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const res = await call(routes, routes.findIndex((r) => r.path === '/marvis/pool'), '/marvis/pool')
  const body = res.json
  assert.equal(res.status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.policy.autoSwitch, false)
  assert.equal(body.file, 'pool-policy.json')
  assert.equal(body.accounts.length, 2)
  assert.equal(body.benched, 1)
  assert.equal(body.usable, 1)
  assert.equal(body.accounts[0].benchedReason, 'MARVIS_QUOTA')
  assert.equal(body.accounts[1].benched, false)
  assert.equal(JSON.stringify(body).includes('tok-bbbb'), false, 'no plaintext token')
})

test('T54 POST /marvis/pool-policy persists a clamped policy and the read route reflects it', async () => {
  const dir = tempDir()
  const store = makeStore([{ id: 'a1', label: 'L1', host: '127.0.0.1', port: 10123, token: 'tok-aaaaaaaaaaaaaaaa', active: true }])
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: store }) })
  const index = routes.findIndex((r) => r.path === '/marvis/pool-policy')
  const { status, json } = await post(routes, index, '/marvis/pool-policy', { autoSwitch: false, maxSwitchesPerCall: 99 })
  assert.equal(status, 200)
  assert.equal(json.ok, true)
  assert.equal(json.policy.autoSwitch, false)
  assert.equal(json.policy.maxSwitchesPerCall, 5, 'clamped by the policy module, not trusted raw')
  const read = await call(routes, routes.findIndex((r) => r.path === '/marvis/pool'), '/marvis/pool')
  assert.equal(read.json.policy.autoSwitch, false)
})

test('T55 POST /marvis/pool-policy rejects a body without any policy field', async () => {
  const dir = tempDir()
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps() })
  const index = routes.findIndex((r) => r.path === '/marvis/pool-policy')
  const { status, json } = await post(routes, index, '/marvis/pool-policy', { ref: 'a1' })
  assert.equal(status, 400)
  assert.equal(json.error.code, 'MARVIS_CONFIG')
})

test('T56 GET /marvis/pool on an empty store is a valid answer, not an error', async () => {
  const dir = tempDir()
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps({ accountStore: makeStore([]) }) })
  const res = await call(routes, routes.findIndex((r) => r.path === '/marvis/pool'), '/marvis/pool')
  assert.equal(res.status, 200)
  assert.equal(res.json.accounts.length, 0)
  assert.equal(res.json.usable, 0)
  assert.equal(res.json.activeId, null)
})

test('T57 POST /marvis/context-warn validates the ratio and forwards it to the settings writer', async () => {
  const dir = tempDir()
  const saved = []
  const routes = createWebRoutes({
    home: dir,
    config: makeConfig(dir),
    deps: makeDeps({ saveContextWarnRatio: async (value) => { saved.push(value) } }),
  })
  const index = routes.findIndex((r) => r.path === '/marvis/context-warn')
  const good = await post(routes, index, '/marvis/context-warn', { contextWarnRatio: 0.9 })
  assert.equal(good.status, 200)
  assert.equal(good.json.ok, true)
  assert.equal(good.json.contextWarnRatio, 0.9)
  assert.deepEqual(saved, [0.9])

  const off = await post(routes, index, '/marvis/context-warn', { contextWarnRatio: '0' })
  assert.equal(off.status, 200)
  assert.equal(off.json.contextWarnRatio, 0)
  assert.deepEqual(saved, [0.9, 0])

  for (const body of [
    { contextWarnRatio: 1 },
    { contextWarnRatio: -0.1 },
    { contextWarnRatio: 'abc' },
    { contextWarnRatio: true },
    { contextWarnRatio: '' },
    { contextWarnRatio: '  ' },
    { contextWarnRatio: [] },
    { contextWarnRatio: null },
    {},
  ]) {
    const bad = await post(routes, index, '/marvis/context-warn', body)
    assert.equal(bad.status, 400, JSON.stringify(body))
    assert.equal(bad.json.error.code, 'MARVIS_CONFIG')
  }
  assert.deepEqual(saved, [0.9, 0], 'invalid values must not reach the settings service')
})

test('T58 POST /marvis/context-warn reports a missing settings writer instead of pretending to save', async () => {
  const dir = tempDir()
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps() })
  const index = routes.findIndex((r) => r.path === '/marvis/context-warn')
  const res = await post(routes, index, '/marvis/context-warn', { contextWarnRatio: 0.8 })
  assert.equal(res.status, 400)
  assert.equal(res.json.error.code, 'MARVIS_CONFIG')
})

test('T58b POST /marvis/context-rescue validates the boolean and forwards it to the settings writer', async () => {
  const dir = tempDir()
  const saved = []
  const routes = createWebRoutes({
    home: dir,
    config: makeConfig(dir),
    deps: makeDeps({ saveContextRescue: async (value) => { saved.push(value) } }),
  })
  const index = routes.findIndex((r) => r.path === '/marvis/context-rescue')
  const off = await post(routes, index, '/marvis/context-rescue', { contextRescue: false })
  assert.equal(off.status, 200)
  assert.equal(off.json.ok, true)
  assert.equal(off.json.contextRescue, false)
  const on = await post(routes, index, '/marvis/context-rescue', { contextRescue: 'true' })
  assert.equal(on.status, 200)
  assert.equal(on.json.contextRescue, true)
  assert.deepEqual(saved, [false, true])
  for (const body of [{ contextRescue: 0 }, { contextRescue: '' }, { contextRescue: null }, {}]) {
    const bad = await post(routes, index, '/marvis/context-rescue', body)
    assert.equal(bad.status, 400, JSON.stringify(body))
    assert.equal(bad.json.error.code, 'MARVIS_CONFIG')
  }
  assert.deepEqual(saved, [false, true], 'invalid values must not reach the settings service')
  // Missing writer: honest failure, not a pretend save.
  const bare = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps() })
  const bareIndex = bare.findIndex((r) => r.path === '/marvis/context-rescue')
  const missing = await post(bare, bareIndex, '/marvis/context-rescue', { contextRescue: true })
  assert.equal(missing.status, 400)
})

test('T58c /summary reports the effective contextRescue toggle', async () => {
  const dir = tempDir()
  const routes = createWebRoutes({ home: dir, config: makeConfig(dir), deps: makeDeps() })
  const { json } = await call(routes, 0, '/marvis/summary')
  assert.equal(json.contextRescue, true, 'default ON')
  const offRoutes = createWebRoutes({ home: dir, config: { ...makeConfig(dir), contextRescue: false }, deps: makeDeps() })
  const off = await call(offRoutes, 0, '/marvis/summary')
  assert.equal(off.json.contextRescue, false)
})

test('T59 /summary reports the live contextWarnRatio, not the activation snapshot', async () => {
  const dir = tempDir()
  let current = 0.85
  const live = { ...makeConfig(dir) }
  delete live.contextWarnRatio
  Object.defineProperty(live, 'contextWarnRatio', { enumerable: true, get: () => current })
  const routes = createWebRoutes({ home: dir, config: live, deps: makeDeps() })
  const first = await call(routes, 0, '/marvis/summary')
  assert.equal(first.json.contextWarnRatio, 0.85)
  current = 0.7
  const second = await call(routes, 0, '/marvis/summary')
  assert.equal(second.json.contextWarnRatio, 0.7, 'a settings write must be visible without a plugin reload')
})

// ---- v1.27.3: the auto-fold capability must be VISIBLE in diagnostics ----------------
// v1.25.0's rescue silently did nothing for two versions: the host `compaction` service lives
// inside the Agent preset's isolation scope on dsh-web-app profiles, the plugin could not
// resolve it, and every refusal said "no foldable range" — pointing at the history instead of
// the composition. This check makes that state readable from the console.

function rescueCheckWith(services) {
  const dir = tempDir()
  const routes = createWebRoutes({
    home: dir,
    config: makeConfig(dir),
    deps: makeDeps(services === undefined ? {} : { rescueServices: () => services }),
  })
  return routes
}

test('T-RS1 diagnostics names the auto-fold services and their availability', async () => {
  const dir = tempDir()
  const route = (services) => createWebRoutes({
    home: dir,
    config: makeConfig(dir),
    deps: makeDeps({ rescueServices: () => services }),
  })
  const index = route({ meter: true, compaction: true, agents: true }).findIndex((r) => r.path === '/marvis/diagnostics')
  const full = await call(route({ meter: true, compaction: true, agents: true }), index, '/marvis/diagnostics')
  const fullCheck = full.json.checks.find((c) => c.id === 'rescue.services')
  assert.ok(fullCheck, 'the auto-fold check must be published')
  assert.equal(fullCheck.level, 'ok')
  assert.match(fullCheck.detail, /宿主压缩服务可用/)

  // The dsh-web-app case: compaction is out of reach from the host plane. Not a fault, and the
  // text has to say the local fold covers it — otherwise it reads like a broken install.
  const partial = await call(route({ meter: true, compaction: false, agents: true }), index, '/marvis/diagnostics')
  const partialCheck = partial.json.checks.find((c) => c.id === 'rescue.services')
  assert.equal(partialCheck.level, 'ok', 'a preset-scoped compaction is normal on dsh-web-app')
  assert.match(partialCheck.detail, /2\/3/)
  assert.match(partialCheck.detail, /本地折叠/, 'the user must be told the fallback works')
})
