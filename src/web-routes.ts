/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * `/marvis` HTTP routes for the settings console: 32 exact routes (13 GET, 19 POST) plus one prefix fallback, one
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
import { setConfiguredStateDir } from './state-store.js'
import { CODES, MarvisError, messageFor, type Locale } from './errors.js'
import { checkHealth } from './gateway.js'
import { readIdentity } from './identity.js'

import { readSnapshotPoints, recordSnapshot } from './snapshots.js'
import { resolveToken } from './tokens.js'
import { emptyUsageState, readUsage, summarizeUsage } from './usage.js'
import { getWallet, peekWalletCache } from './wallet.js'
import { ACTION_PATHS, runAction } from './web-routes-actions.js'
import { handleSummary } from './web-routes-summary.js'
import { cloudAccountsPayload, cloudAuthorizePayload, cloudPoolPayload, runCloudAction, type CloudRouteContext } from './web-routes-cloud.js'
import { cloudWalletReport } from './cloud-wallet.js'
import { cloudWalletOnce } from './web-routes-cloud.js'
import { capabilitiesPayload, diagnosticsPayload, modelsPayload, poolPayload } from './web-routes-console.js'
import { TRANSPORT_CODES, cacheStamp, errorObject, failure, isLoopback, parseDays, safeMessage, sanitizeParam, sendJson, warning } from './web-routes-util.js'

export { resetSummaryInflight } from './web-routes-summary.js'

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
  // v0.8 cloud account vault. Append-only, same reason as `routes` above.
  Object.freeze({ id: 'cloud-accounts', path: `${WEB_ROUTE_PREFIX}/cloud-accounts`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'cloud-authorize', path: `${WEB_ROUTE_PREFIX}/cloud-authorize`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'cloud-import', path: `${WEB_ROUTE_PREFIX}/cloud-import`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-select', path: `${WEB_ROUTE_PREFIX}/cloud-select`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-remove', path: `${WEB_ROUTE_PREFIX}/cloud-remove`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-rename', path: `${WEB_ROUTE_PREFIX}/cloud-rename`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-login', path: `${WEB_ROUTE_PREFIX}/cloud-login`, kind: 'exact', methods: Object.freeze(['POST']) }),
  // v0.9: probe (and top up) the lease of every vaulted login. POST so it can carry a single
  // `openid`; without a body it walks the whole vault.
  Object.freeze({ id: 'cloud-check', path: `${WEB_ROUTE_PREFIX}/cloud-check`, kind: 'exact', methods: Object.freeze(['POST']) }),
  // v1.1: the console opens a QR round itself — a headless browser paints the vendor's code and
  // the callback is read back from the address bar, so nobody has to paste a URL.
  Object.freeze({ id: 'cloud-qr-start', path: `${WEB_ROUTE_PREFIX}/cloud-qr-start`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-qr-poll', path: `${WEB_ROUTE_PREFIX}/cloud-qr-poll`, kind: 'exact', methods: Object.freeze(['POST']) }),
  Object.freeze({ id: 'cloud-qr-cancel', path: `${WEB_ROUTE_PREFIX}/cloud-qr-cancel`, kind: 'exact', methods: Object.freeze(['POST']) }),
  // v1.15: per-account credit readings. A read, not an action: it changes nothing on the
  // server, and the panel polls it next to `/cloud-accounts`.
  Object.freeze({ id: 'cloud-wallets', path: `${WEB_ROUTE_PREFIX}/cloud-wallets`, kind: 'exact', methods: Object.freeze(['GET']) }),
  Object.freeze({ id: 'cloud-pool', path: `${WEB_ROUTE_PREFIX}/cloud-pool`, kind: 'exact', methods: Object.freeze(['GET']) }),
  // v1.24.36: the settings console writes the near-window reminder through DSH's settings
  // service. Appended last so every pre-existing route index stays stable.
  Object.freeze({ id: 'context-warn', path: ACTION_PATHS.contextWarn, kind: 'exact', methods: Object.freeze(['POST']) }),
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
  'cloud-import',
  'cloud-select',
  'cloud-remove',
  'cloud-rename',
  'cloud-login',
  'cloud-check',
  'cloud-qr-start',
  'cloud-qr-poll',
  'cloud-qr-cancel',
  'context-warn',
])

export interface RouteDeps {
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
  /** v1.24.36: writes `contextWarnRatio` through DSH's settings service. */
  saveContextWarnRatio?: (value: number) => Promise<void>
  now?: () => number
  /** Injected in tests so the login exchange never touches the network. */
  fetchImpl?: typeof fetch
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
 * Build the per-request context. `deps` lets tests replace the gateway/state calls.
 */
function context({ config, home, env = process.env, locale = 'en', deps = {} }: RouteOptions = {}) {
  const normalized = normalizeConfig(config as WebConfig) as MarvisConfigWithIndex
  // Same reason as in `apply()`: the routes read the vault, the pool policy and the activity
  // log through modules that only speak {home, env}. Re-installing per request also means a
  // config change is picked up without a plugin reload.
  setConfiguredStateDir(normalized.stateDir)
  // v1.15.1: `cloudOnly` and `cloudEnabled` are display switches, not adapter settings, so they
  // sit outside normalizeConfig's frozen field table -- normalising would drop them and leave
  // only the env var working here, while `apply()` reads its switch off the raw input and the
  // docs promise both. Stamp the raw values back on so every reader sees the same answer.
  const raw = config && typeof config === 'object' ? (config as Record<string, unknown>) : {}
  for (const key of ['cloudOnly', 'cloudEnabled']) {
    const value = raw[key]
    if (value !== undefined && value !== null) normalized[key] = value
  }
  return {
    config: normalized,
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
      saveContextWarnRatio: deps.saveContextWarnRatio,
      fetchImpl: deps.fetchImpl,
    },
  }
}

export type MarvisConfigWithIndex = ReturnType<typeof normalizeConfig> & Record<string, unknown>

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

/**
 * `?limit=` (1..200), `?offset=` (skip that many matching rows) and repeated `?kind=`.
 *
 * The filter is applied before the limit, so `?kind=switch&limit=20` is the newest twenty
 * switches rather than "of the newest twenty, the ones that happen to be switches" — the
 * difference is the whole reason the filter exists. Unknown kinds are not an error: a stale
 * bookmark must answer an empty list, not a 400.
 */
function activityPayload(o: Context, url: URL, now: number) {
  const raw = Number(url.searchParams.get('limit'))
  const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 200) : 50
  const rawOffset = Number(url.searchParams.get('offset'))
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0
  const kinds = url.searchParams.getAll('kind')
    .map((value) => sanitizeParam(value))
    .filter((value, index, all) => value && all.indexOf(value) === index)
  const log = readActivity(o.home!, { env: o.env, limit, offset, kinds })
  return {
    ok: log.ok,
    total: log.total,
    matched: log.matched,
    offset: log.offset,
    limit: log.limit,
    next: log.next,
    kinds: log.kinds,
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
      else if (spec.id === 'cloud-accounts') payload = cloudAccountsPayload(cloudContext(o))
      else if (spec.id === 'cloud-wallets') {
        // `?force=1` bypasses the 60s cache: the panel's explicit refresh should not print a
        // minute-old number as if it were new.
        const force = url.searchParams.get('force') === '1'
        // v1.24.16: `force` skips the cache, not the in-flight sweep. Two clicks used to start
        // two full walks of the vault against the same endpoint.
        payload = {
          ...(await cloudWalletOnce('all', () =>
            cloudWalletReport({ ...cloudContext(o), force, ttlMs: Number((o.config as Record<string, unknown>)?.usageRefreshMs) }),
          )),
          ...cacheStamp(now, now, 0),
        }
      }
      else if (spec.id === 'cloud-pool') payload = { ...cloudPoolPayload(cloudContext(o)), ...cacheStamp(now, now, 0) }
      else if (spec.id === 'cloud-authorize') payload = cloudAuthorizePayload(cloudContext(o), url.searchParams.get('type') ?? 'QC')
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
    if (spec.id.startsWith('cloud-')) {
      try {
        const payload = await runCloudAction(spec.id, req as unknown as Parameters<typeof runCloudAction>[1], cloudContext(o))
        return sendJson(res, 200, payload)
      } catch (err) {
        return sendFailure(o, res, err)
      }
    }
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

/**
 * Everything a cloud route needs, and nothing else: no gateway, no account pool. The
 * injected `fetchImpl` lets tests drive the login exchange without the network.
 */
function cloudContext(o: Context): CloudRouteContext {
  return { home: o.home, env: o.env, now: o.now, fetchImpl: o.deps.fetchImpl }
}

export function createWebRoutes(options: RouteOptions = {}) {
  const routes: WebRoute[] = ROUTE_PATHS.map((spec) => ({
    kind: spec.kind,
    path: spec.path,
    // Build the per-request context inside the handler: `context()` used to run once at
    // registration, so a DSH settings write (contextWarnRatio) or any config reload stayed
    // invisible until the plugin restarted. T59 pins this.
    handler: (req: IncomingMessage, res: ServerResponse) => {
      const o = context(options)
      const endpoint = ACTION_IDS.has(spec.id) ? actionEndpoint(o, spec) : readEndpoint(o, spec)
      return endpoint(req, res)
    },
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
