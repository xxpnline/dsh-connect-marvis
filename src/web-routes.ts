/**
 * `/marvis` HTTP routes for the settings console: 6 read routes, 4 POST actions, one
 * static self-description route and one JSON-404 catch-all for the rest of the namespace.
 *
 * ── Response envelope (locked by T32) ───────────────────────────────────────────────
 * Every response is `{ok:true, ...}` or `{ok:false, error:{code, message}}`. Nothing else
 * ever leaves this file: `error` is an object, never a bare string.
 *
 * ── HTTP status policy (locked by T33/T34/T39/T40) ──────────────────────────────────
 *  200  success, AND domain failures (AUTH / NO_ACCOUNT / AGENT_NOT_READY / QUOTA /
 *       RATE_LIMITED / ...). A dead gateway is data the console renders, not a transport
 *       error, so it must not turn into a red HTTP failure the browser treats as a crash.
 *  400  the request shape is wrong (bad `days`, missing `ref`, bad JSON) → CODES.CONFIG.
 *  403  the peer is not loopback (checked before anything else, including the method).
 *  404  a path inside `/marvis` that does not exist.
 *  405  wrong method: read routes are GET-only, action routes are POST-only.
 *  500  ONLY for a non-MarvisError exception (unexpected bug). A MarvisError never
 *       reaches 500 — it is either a 400 (config) or a 200 (domain failure).
 *
 * Views/util live in `web-routes-views.js` / `web-routes-util.js` (U1-R6 split).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import { AccountStore } from './accounts.js'
import { readActivity } from './activity.js'
import { normalizeConfig } from './config.js'
import { CODES, MarvisError, messageFor, type Locale } from './errors.js'
import { checkHealth } from './gateway.js'
import { readIdentity } from './identity.js'
import { DEFAULT_MODEL_ID, listModels } from './models.js'
import { readSnapshotPoints, recordSnapshot } from './snapshots.js'
import { resolveToken } from './tokens.js'
import { emptyUsageState, readUsage, summarizeUsage } from './usage.js'
import { getWallet, peekWalletCache } from './wallet.js'
import { ACTION_PATHS, runAction } from './web-routes-actions.js'
import { capabilitiesPayload, diagnosticsPayload, modelsPayload, poolPayload } from './web-routes-console.js'
import {
  DAYS_MAX,
  DAYS_MIN,
  TRANSPORT_CODES,
  cacheStamp,
  errorObject,
  failure,
  isLoopback,
  parseDays,
  safeMessage,
  sanitizeParam,
  sendJson,
  warning,
} from './web-routes-util.js'
import { accountsView, budgetView, limiterView, walletView } from './web-routes-views.js'

export const WEB_ROUTE_PREFIX = '/marvis'

interface RouteSpec {
  id: string
  path: string
  kind: 'exact' | 'prefix'
  methods: readonly string[]
}

/**
 * THE route table. Order is load-bearing: `createWebRoutes` emits exactly this order and
 * T44 asserts it, so appending is the only safe edit. `ACTION_INDEX` in the test file and
 * any `routes[index]` use in scripts depend on it (never insert in the middle).
 *
 * `methods` is the contract the wrapper enforces (405) and the one the meta route publishes.
 */
export const ROUTE_PATHS = Object.freeze([
  Object.freeze({ id: 'summary', path: `${WEB_ROUTE_PREFIX}/summary`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'snapshots', path: `${WEB_ROUTE_PREFIX}/snapshots`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'usage-days', path: `${WEB_ROUTE_PREFIX}/usage-days`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'models', path: `${WEB_ROUTE_PREFIX}/models`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'capabilities', path: `${WEB_ROUTE_PREFIX}/capabilities`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'diagnostics', path: `${WEB_ROUTE_PREFIX}/diagnostics`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'account-use', path: ACTION_PATHS.accountUse, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'account-remove', path: ACTION_PATHS.accountRemove, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'account-test', path: ACTION_PATHS.accountTest, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'account-refresh', path: ACTION_PATHS.accountRefresh, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'accounts-test-batch', path: ACTION_PATHS.accountsTestBatch, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'accounts-export', path: ACTION_PATHS.accountsExport, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'accounts-import', path: ACTION_PATHS.accountsImport, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'accounts-redetect', path: ACTION_PATHS.accountsRedetect, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'activity', path: `${WEB_ROUTE_PREFIX}/activity`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'pool', path: `${WEB_ROUTE_PREFIX}/pool`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'pool-policy', path: ACTION_PATHS.poolPolicy, kind: 'exact', methods: Object.freeze(['POST']) }),
  // Appended last on purpose: it keeps every action index above stable.
  Object.freeze({ id: 'routes', path: `${WEB_ROUTE_PREFIX}/routes`, kind: 'exact', methods: Object.freeze(['GET']) }),
])

const ACTION_IDS = new Set([
  'account-use',
  'account-remove',
  'account-test',
  'account-refresh',
  'accounts-test-batch',
  'accounts-export',
  'accounts-import',
  'accounts-redetect',
  'pool-policy',
])

interface RouteDeps {
  accountStore?: AccountStore
  resolveToken?: typeof resolveToken
  checkHealth?: typeof checkHealth
  getWallet?: typeof getWallet
  peekWalletCache?: typeof peekWalletCache
  recordSnapshot?: typeof recordSnapshot
  readSnapshotPoints?: typeof readSnapshotPoints
  readIdentity?: typeof readIdentity
  limiterSnapshot?: () => Promise<unknown>
  detectAccount?: (input: { home?: string; env?: NodeJS.ProcessEnv; store?: AccountStore }) => Promise<unknown>
  poolPolicy?: () => unknown
  now?: () => number
}

interface RouteOptions {
  config?: unknown
  home?: string
  env?: NodeJS.ProcessEnv
  locale?: Locale
  deps?: RouteDeps
}

type Warning = ReturnType<typeof warning>
type Context = ReturnType<typeof context>
type WebConfig = Parameters<typeof normalizeConfig>[0]

/**
 * Single-flight for the wallet read behind `/summary` (T36/T37).
 *
 * Five console tabs poll `/summary` at once; without this every poll opens its own gateway
 * socket for the same token. Concurrent reads with the same `fresh` semantics now share one
 * `getWallet` promise. `fresh=1` deliberately does NOT participate: the user asked for a
 * forced refresh, so debouncing it would be lying about what the button does.
 *
 * Keyed by endpoint+token prefix so two accounts never share a balance. The entry is
 * removed when the read settles, so a later poll starts a new one.
 */
const summaryInflight = new Map<string, Promise<unknown>>()

/** @param {string} key @param {() => Promise<unknown>} run */
function walletOnce(key: string, run: () => Promise<unknown>): Promise<unknown> {
  const pending = summaryInflight.get(key)
  if (pending !== undefined) return pending
  const task = (async () => run())().finally(() => {
    if (summaryInflight.get(key) === task) summaryInflight.delete(key)
  })
  summaryInflight.set(key, task)
  return task
}

/** Test-only handle so a suite can prove nothing leaks between cases. */
export function resetSummaryInflight() {
  summaryInflight.clear()
}

/**
 * Build the per-request context. `deps` lets tests replace the gateway/state calls.
 */
function context({ config, home, env = process.env, locale = 'en', deps = {} }: RouteOptions = {}) {
  return {
    config: normalizeConfig(config as WebConfig) as MarvisConfigWithIndex,
    home,
    env,
    locale,
    now: deps.now ?? Date.now,
    warnings: [] as Warning[],
    deps: {
      accountStore: deps.accountStore,
      resolveToken: deps.resolveToken ?? resolveToken,
      checkHealth: deps.checkHealth ?? checkHealth,
      getWallet: deps.getWallet ?? getWallet,
      peekWalletCache: deps.peekWalletCache ?? peekWalletCache,
      recordSnapshot: deps.recordSnapshot ?? recordSnapshot,
      readSnapshotPoints: deps.readSnapshotPoints ?? readSnapshotPoints,
      limiterSnapshot: deps.limiterSnapshot,
      detectAccount: deps.detectAccount,
      poolPolicy: deps.poolPolicy,
    },
  }
}

type MarvisConfigWithIndex = ReturnType<typeof normalizeConfig> & Record<string, unknown>

/** Echo, never invent: absent parameters stay null (PLAN-UI §2.2 `selection`). */
function selectionView(url: URL, config: MarvisConfigWithIndex, locale: Locale) {
  const providerParam = url.searchParams.get('provider')
  const modelParam = url.searchParams.get('model')
  const effortParam = url.searchParams.get('reasoningEffort') ?? url.searchParams.get('effort')
  if (providerParam === null && modelParam === null && effortParam === null) {
    return { provider: null, model: null, reasoningEffort: null, source: 'unknown' }
  }
  const models = listModels(config, locale)
  const requestedModel = modelParam === null ? '' : sanitizeParam(modelParam, '')
  return {
    provider: providerParam === null ? null : sanitizeParam(providerParam, '') || null,
    model: requestedModel && models.some((item) => item.id === requestedModel) ? requestedModel : null,
    reasoningEffort: effortParam === null ? null : sanitizeParam(effortParam, '') || null,
    source: 'query',
  }
}

/**
 * Who is signed in to the local Marvis app.
 *
 * Expected to be unavailable when the app runs without the debugging port, so this never fails
 * the payload: it reports `available:false` with the reason and the console renders "unknown".
 */
async function identityView(o: Context, now: number, warnings: Warning[]) {
  const probe = (o.deps as RouteDeps).readIdentity ?? readIdentity
  try {
    const live = await probe({ cdpPort: o.config?.cdpPort })
    if (!live?.available) {
      return { available: false, reason: live?.reason ?? 'unknown', checkedAt: new Date(now).toISOString(), loggedIn: false }
    }
    const identity = (live.identity ?? {}) as Record<string, unknown>
    return {
      available: true,
      loggedIn: identity.loggedIn === true,
      loginType: identity.loginType ?? 'unknown',
      nickname: identity.nickname ?? '',
      openidMasked: identity.openidMasked ?? '',
      hasAvatar: identity.hasAvatar === true,
      tokenExpiresAt: identity.tokenExpiresAt ?? null,
      tokenExpiresInSec: identity.tokenExpiresInSec ?? null,
      tokenExpired: identity.tokenExpired ?? null,
      checkedAt: new Date(now).toISOString(),
    }
  } catch (err) {
    warnings.push(warning('IDENTITY_UNAVAILABLE', err))
    return { available: false, reason: 'probe_failed', checkedAt: new Date(now).toISOString(), loggedIn: false }
  }
}

interface Credential {
  token: string
  host?: string
  port?: number
  source: string
}

/** Read-only `GET /marvis/summary` payload. */
async function handleSummary(o: Context, url: URL, { days, now }: { days: number; now: number }) {
  const warnings: Warning[] = []
  const store = o.deps.accountStore ?? new AccountStore({ home: o.home, env: o.env })
  const accounts = (() => {
    try {
      return store.list({ mask: true })
    } catch (err) {
      warnings.push(warning('ACCOUNTS_CORRUPT', err))
      return []
    }
  })()
  const active = (() => {
    try {
      return store.active()
    } catch {
      return null
    }
  })()

  let usage: ReturnType<typeof emptyUsageState>
  try {
    usage = readUsage({ home: o.home, config: o.config, env: o.env })
  } catch (err) {
    warnings.push(warning('USAGE_UNAVAILABLE', err))
    usage = emptyUsageState()
  }
  let summary: ReturnType<typeof summarizeUsage>
  try {
    summary = summarizeUsage(usage, { days, now, quotaLowPct: o.config.quotaLowPct })
  } catch (err) {
    warnings.push(warning('USAGE_UNAVAILABLE', err))
    summary = summarizeUsage(emptyUsageState(), { days, now, quotaLowPct: o.config.quotaLowPct })
  }

  let credential: Credential | null = null
  let activeAccount = active
  if (activeAccount) {
    credential = { token: activeAccount.token, host: activeAccount.host, port: Number(activeAccount.port) || o.config.gatewayPort, source: 'account' }
  } else {
    try {
      const found = await o.deps.resolveToken({ config: o.config, home: o.home, env: o.env })
      credential = { ...found, source: found.source ?? 'token' }
      activeAccount = null
    } catch {
      credential = null
    }
  }

  const limiter = await limiterView({ ...o, warnings } as unknown as Parameters<typeof limiterView>[0], now)
  const account = await identityView(o, now, warnings)
  const base = {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    provider: { id: 'marvis', displayName: 'Marvis', defaultModel: DEFAULT_MODEL_ID, defaultModelName: 'Marvis 默认' },
    budget: budgetView(usage, o.config, now),
    accounts: accountsView(accounts, active?.id ?? null, now, o.locale),
    account,
    limiter,
    selection: selectionView(url, o.config, o.locale),
    warnings,
  }

  // `fresh=1` bypasses the 60 s wallet throttle; plan limits still apply to this read-only call.
  const fresh = url.searchParams.get('fresh') === '1'
  const ttlMs = fresh ? 0 : Number(o.config.quotaTtlMs) || 60000

  if (!credential?.token) {
    return {
      ...base,
      ...cacheStamp(now, now, ttlMs),
      connection: { state: 'no-token', agentReady: false, checkedAt: new Date(now).toISOString(), error: null },
      wallet: null,
    }
  }

  const { host, port, token } = credential
  const key = `${host}:${port}:${String(token).slice(0, 8)}`
  const readWallet = () => o.deps.getWallet({ host, port, token, timeoutMs: 5000, ttlMs, force: fresh, home: o.home })
  const walletPromise = fresh ? readWallet() : walletOnce(key, readWallet)
  const [healthResult, walletResult] = await Promise.allSettled([
    o.deps.checkHealth({ host, port, token, timeoutMs: 5000 }),
    walletPromise,
  ])

  let connection: {
    state: string
    agentReady: boolean
    checkedAt: string
    error: { code: string; message: string } | null
  }
  if (healthResult.status === 'fulfilled') {
    const ready = healthResult.value?.agentReady === true
    connection = {
      state: ready ? 'ready' : 'agent-not-ready',
      agentReady: ready,
      checkedAt: new Date(now).toISOString(),
      error: ready ? null : { code: 'MARVIS_AGENT_NOT_READY', message: 'agent_ready=false' },
    }
  } else {
    const err = healthResult.reason
    const state = err instanceof MarvisError && err.code === CODES.AUTH ? 'auth' : err instanceof MarvisError && err.code === CODES.UNREACHABLE ? 'unreachable' : 'unknown'
    warnings.push(warning('HEALTH_FAILED', err))
    connection = {
      state,
      agentReady: false,
      checkedAt: new Date(now).toISOString(),
      error: { code: (err instanceof MarvisError && err.code) || 'MARVIS_UNKNOWN', message: safeMessage(err) },
    }
  }

  let wallet: ReturnType<typeof walletView> | null = null
  let walletRaw: unknown = null
  if (walletResult.status === 'fulfilled') {
    walletRaw = walletResult.value
    wallet = walletView(walletRaw, summary, o.config, now)
  } else {
    const cached = o.deps.peekWalletCache({ host, port, token, home: o.home, ttlMs: 0 })
    if (cached) {
      walletRaw = cached
      wallet = walletView(cached, summary, o.config, now)
    } else warnings.push(warning('WALLET_UNAVAILABLE', walletResult.reason))
  }

  if (wallet) {
    try {
      await o.deps.recordSnapshot({ home: o.home, config: o.config, env: o.env, wallet, now })
    } catch (err) {
      warnings.push(warning('SNAPSHOT_WRITE_FAILED', err))
    }
  }

  // Top-level freshness (T43): a live read is stamped `now`, a cached one keeps its own age.
  const walletAt = Number((walletRaw as { cachedAt?: unknown } | null | undefined)?.cachedAt) || 0
  return { ...base, ...cacheStamp(walletAt || now, now, ttlMs), connection, wallet }
}

async function handleSnapshots(o: Context, { days, now }: { days: number; now: number }) {
  const result = await o.deps.readSnapshotPoints({ home: o.home, config: o.config, env: o.env, days, now })
  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    ...cacheStamp(now, now, 0),
    days,
    source: result.source,
    note: 'daily quota snapshot (not check-in)',
    points: result.points,
  }
}

async function handleUsageDays(o: Context, { days, now }: { days: number; now: number }) {
  let state
  try {
    state = readUsage({ home: o.home, config: o.config, env: o.env })
  } catch {
    state = emptyUsageState()
  }
  const summary = summarizeUsage(state, { days, now, quotaLowPct: o.config.quotaLowPct })
  const items = summary.days.map((row) => ({
    date: row.date,
    input: row.input,
    output: row.output,
    cached: row.cached,
    total: row.total,
    source: row.source,
    byAgentTag: row.byAgentTag,
  }))
  return { ok: true, generatedAt: new Date(now).toISOString(), ...cacheStamp(now, now, 0), days, source: summary.source, total: summary.last7, window: summary.window, items }
}

/**
 * The self-description route (T38). PURELY STATIC: it reads no `deps`, no config, no disk
 * and never opens a socket, so it still answers 200 when Marvis is not installed, the
 * state directory is missing, or every injected dependency is a landmine. That is the whole
 * point — "is this plugin alive at all?" must be answerable from the browser alone.
 */
function routesPayload() {
  const nowMs = Date.now()
  return {
    ok: true,
    prefix: WEB_ROUTE_PREFIX,
    routes: ROUTE_PATHS.map((spec) => ({ path: spec.path, kind: spec.kind, methods: [...spec.methods] })),
    ...cacheStamp(nowMs, nowMs, 0),
  }
}

function activityPayload(o: Context, url: URL, now: number) {
  const raw = Number(url.searchParams.get('limit'))
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 200) : 50
  const log = readActivity(o.home!, { env: o.env, limit })
  return {
    ok: log.ok,
    total: log.total,
    limit,
    items: log.items,
    ...cacheStamp(now, now, 0),
  }
}

function sendFailure(o: Context, res: ServerResponse, err: unknown) {
  if (err instanceof MarvisError) {
    const message = safeMessage(err.localized(o.locale))
    // 400 = the caller's request shape was wrong; 200 = the domain said no (console renders it).
    return sendJson(res, err.code === CODES.CONFIG ? 400 : 200, failure(err.code, message))
  }
  return sendJson(res, 500, failure(CODES.INTERNAL, safeMessage(err)))
}

/**
 * Loopback first, then method: the shared-context iron rule (a remote peer must never learn
 * whether its method was acceptable). Every route, including the 404 catch-all, comes here.
 *
 * @returns {boolean} true when the request may proceed
 */
function guard(req: IncomingMessage, res: ServerResponse, spec: RouteSpec): boolean {
  const allowed = spec.methods.join(', ')
  if (!isLoopback(req)) {
    sendJson(res, 403, failure(TRANSPORT_CODES.FORBIDDEN, 'Requests must come from loopback.'), { Allow: allowed })
    return false
  }
  const method = String(req?.method ?? 'GET').toUpperCase()
  if (!spec.methods.includes(method)) {
    sendJson(res, 405, failure(TRANSPORT_CODES.METHOD_NOT_ALLOWED, `This route only accepts ${allowed}.`), { Allow: allowed })
    return false
  }
  return true
}

/**
 * Legacy action payloads come from `web-routes-actions.js` (owned elsewhere) with
 * `error: '<CODE>'` as a bare string. Until that file switches to `errorObject`, this shim
 * rewrites the emitted body so the envelope promised at the top of this file holds for ALL
 * routes (T32). It only ever touches a failing body that is still string-shaped, and it
 * keeps the top-level `message` for the settings client (`lib/client.js` renders it).
 *
 * @param o @param res @param spec.methods[0]
 */
function withEnvelopeShim(o: Context, res: ServerResponse, spec: RouteSpec) {
  type EndFn = (body?: string) => ServerResponse
  const emit = res.end as EndFn
  if (typeof emit !== 'function') return
  const method = spec.methods[0] as string
  res.end = function readEnvelope(this: ServerResponse, body?: string): ServerResponse {
    let next = body
    try {
      if (typeof body === 'string' && body.includes('"ok":false')) {
        const payload = JSON.parse(body) as { ok?: unknown; error?: unknown; message?: unknown } | null
        if (payload && typeof payload === 'object' && payload.ok === false && !(payload.error && typeof payload.error === 'object')) {
          const legacy = String(payload.error ?? '')
          const code = LEGACY_TRANSPORT[legacy as keyof typeof LEGACY_TRANSPORT] ?? (legacy || CODES.INTERNAL)
          const message = typeof payload.message === 'string' && payload.message ? payload.message : defaultMessage(code, method, o.locale)
          next = `${JSON.stringify({ ...payload, error: errorObject(code, message) })}\n`
        }
      }
    } catch {
      next = body // never break a response we merely failed to understand
    }
    return emit.call(this, next)
  } as ServerResponse['end']
}

const LEGACY_TRANSPORT = Object.freeze({
  forbidden: TRANSPORT_CODES.FORBIDDEN,
  method_not_allowed: TRANSPORT_CODES.METHOD_NOT_ALLOWED,
  unknown_action: TRANSPORT_CODES.UNKNOWN_ACTION,
  internal: CODES.INTERNAL,
})

function defaultMessage(code: string, method: string, locale: Locale) {
  if (code === TRANSPORT_CODES.FORBIDDEN) return 'Requests must come from loopback.'
  if (code === TRANSPORT_CODES.METHOD_NOT_ALLOWED) return `This route only accepts ${method}.`
  if (code === TRANSPORT_CODES.UNKNOWN_ACTION) return 'Unknown action.'
  if (code === TRANSPORT_CODES.NOT_FOUND) return 'Unknown /marvis route.'
  return messageFor(code, locale)
}

function readEndpoint(o: Context, spec: RouteSpec) {
  return async function handleRead(req: IncomingMessage, res: ServerResponse) {
    if (!guard(req, res, spec)) return
    try {
      const url = new URL(String(req?.url ?? spec.path), 'http://127.0.0.1')
      // Validated once for every read route: `?days=abc` must never reach a handler (T34).
      const days = parseDays(url)
      const now = o.now()
      let payload
      if (spec.id === 'summary') payload = await handleSummary(o, url, { days, now })
      else if (spec.id === 'snapshots') payload = await handleSnapshots(o, { days, now })
      else if (spec.id === 'usage-days') payload = await handleUsageDays(o, { days, now })
      else if (spec.id === 'models') payload = { ...modelsPayload(o as unknown as Parameters<typeof modelsPayload>[0]), ...cacheStamp(now, now, 0) }
      else if (spec.id === 'capabilities') payload = { ...capabilitiesPayload(o as unknown as Parameters<typeof capabilitiesPayload>[0]), ...cacheStamp(now, now, 0) }
      else if (spec.id === 'diagnostics') payload = { ...(await diagnosticsPayload(o as unknown as Parameters<typeof diagnosticsPayload>[0])), ...cacheStamp(now, now, 0) }
      else if (spec.id === 'activity') payload = activityPayload(o, url, now)
      else if (spec.id === 'pool') payload = { ...poolPayload(o as unknown as Parameters<typeof poolPayload>[0], now), ...cacheStamp(now, now, 0) }
      else payload = routesPayload()
      return sendJson(res, 200, payload)
    } catch (err) {
      return sendFailure(o, res, err)
    }
  }
}

function actionEndpoint(o: Context, spec: RouteSpec) {
  return async function handleAction(req: IncomingMessage, res: ServerResponse) {
    // Guarded here as well as inside `runAction` so the envelope/status policy is owned by
    // this file even if the actions module changes underneath us.
    if (!guard(req, res, spec)) return
    withEnvelopeShim(o, res, spec)
    return runAction(o as unknown as Parameters<typeof runAction>[0], spec.id, req as unknown as Parameters<typeof runAction>[2], res)
  }
}

/**
 * JSON 404 for the rest of `/marvis`. Registered as a `prefix` route so the namespace owns
 * its own misses; the host's SPA fallback answers every other unknown path (T33).
 */
function notFoundEndpoint() {
  return function handleMissing(req: IncomingMessage, res: ServerResponse) {
    if (!isLoopback(req)) return sendJson(res, 403, failure(TRANSPORT_CODES.FORBIDDEN, 'Requests must come from loopback.'))
    return sendJson(res, 404, failure(TRANSPORT_CODES.NOT_FOUND, 'Unknown /marvis route.'))
  }
}

interface WebRoute {
  kind: string
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => unknown
}

export function createWebRoutes(options: RouteOptions = {}) {
  const o = context(options)
  const routes: WebRoute[] = ROUTE_PATHS.map((spec) => ({
    kind: spec.kind,
    path: spec.path,
    handler: ACTION_IDS.has(spec.id) ? actionEndpoint(o, spec) : readEndpoint(o, spec),
  }))
  routes.push({ kind: 'prefix', path: WEB_ROUTE_PREFIX, handler: notFoundEndpoint() })
  return routes
}

type Disposer = (() => void) | { dispose: () => void }

interface WebServer {
  register(route: WebRoute): Disposer
}

interface WebCtx {
  webServer?: WebServer
}

/**
 * Register the routes on a `webServer` service and return one combined disposer.
 * A duplicate `exact` path makes the server throw; already-registered routes from THIS
 * call are rolled back and the error is rethrown (PLAN `:382`).
 */
export function registerWebRoutes(webCtx: WebCtx, options: RouteOptions = {}) {
  const webServer = webCtx?.webServer
  if (!webServer || typeof webServer.register !== 'function') {
    throw new MarvisError(CODES.CONFIG, { detail: 'webServer service is not available' })
  }
  const disposers: Disposer[] = []
  try {
    for (const route of createWebRoutes(options)) disposers.push(webServer.register(route))
  } catch (err) {
    while (disposers.length) {
      const dispose = disposers.pop()
      try {
        if (typeof dispose === 'function') dispose()
        else if (typeof dispose?.dispose === 'function') dispose.dispose()
      } catch {
        /* best effort */
      }
    }
    throw err
  }
  return () => {
    while (disposers.length) {
      const dispose = disposers.pop()
      try {
        if (typeof dispose === 'function') dispose()
        else if (typeof dispose?.dispose === 'function') dispose.dispose()
      } catch {
        /* best effort */
      }
    }
  }
}
