/**
 * Shared plumbing for the `/marvis` HTTP routes: loopback guard, JSON responses,
 * query parsing/validation and the one failure envelope every route must emit.
 * Split out of `web-routes.js` (U1-R6) so the route/views files stay under the
 * PLAN-UI §0.4 line budget.
 */
import { CODES, MarvisError } from './errors.js'

const JSON_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
})

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'])

/**
 * Transport-level failure codes. Domain codes live in `errors.js` (`CODES`); these are the
 * four ways a request can miss the domain entirely, so they are defined next to the router.
 * They are stable strings (chrome-independent) and the console only ever renders `message`.
 */
export const TRANSPORT_CODES = Object.freeze({
  FORBIDDEN: 'MARVIS_FORBIDDEN',
  METHOD_NOT_ALLOWED: 'MARVIS_METHOD_NOT_ALLOWED',
  NOT_FOUND: 'MARVIS_NOT_FOUND',
  UNKNOWN_ACTION: 'MARVIS_UNKNOWN_ACTION',
})

/** `days` window bounds for `/snapshots` + `/usage-days` (T34/T35). */
export const DAYS_MIN = 1
export const DAYS_MAX = 90

/** @param {unknown} value @param {string} fallback */
export function sanitizeParam(value, fallback = '') {
  const text = String(value ?? '')
    .replace(/[^A-Za-z0-9._:-]/g, '')
    .slice(0, 64)
  return text || fallback
}

/**
 * The single failure envelope: `{ok:false, error:{code, message}}` (T32).
 *
 * `toString` is non-enumerable on purpose: `lib/client.js` concatenates `payload.error`
 * into the settings text, and a bare object would render `[object Object]` there. A
 * non-enumerable `toString` keeps `String(error) === code` for that legacy call site while
 * `JSON.stringify` still emits the object shape every test asserts.
 *
 * @param {string} code @param {string} message
 * @returns {{ok: false, error: {code: string, message: string}}}
 */
export function failure(code, message = '') {
  const error = { code: String(code || CODES.INTERNAL), message: String(message ?? '') }
  Object.defineProperty(error, 'toString', { value: () => error.code, enumerable: false })
  Object.defineProperty(error, 'valueOf', { value: () => error.code, enumerable: false })
  return { ok: false, error }
}

/**
 * Bare `{code, message}` object, for call sites that already have an envelope and only need to
 * replace the `error` field (the legacy-action shim in `web-routes.js`).
 * @param {string} code @param {string} message
 */
export function errorObject(code, message = '') {
  return { code: String(code || CODES.INTERNAL), message: String(message ?? '') }
}

/**
 * `cachedAt` / `stale` for every payload (T43): `stale = (now - at) > ttlMs`.
 * Live reads pass `at === now`, so they are never stale.
 *
 * @param {number} atMs  when the underlying data was produced
 * @param {number} nowMs the request timestamp
 * @param {number} ttlMs freshness budget (0 = always fresh data, e.g. a forced refresh)
 */
export function cacheStamp(atMs, nowMs, ttlMs) {
  const at = Number.isFinite(atMs) && atMs > 0 ? atMs : nowMs
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0
  return { cachedAt: new Date(at).toISOString(), stale: nowMs - at > ttl }
}

/**
 * `days` window for `/snapshots` and `/usage-days`.
 *
 * STRICT on purpose: an absent parameter defaults to 7, but a present one must be a plain
 * decimal integer in `DAYS_MIN..DAYS_MAX`; anything else throws `CODES.CONFIG` so `dispatch`
 * answers `400`. v0.3 silently clamped out-of-range input to 7, which hid `?days=abc` typos
 * and showed the console a window nobody asked for — a 400 is the honest answer (T34).
 *
 * `Number()` is deliberately NOT used for the shape check: it accepts `0x10`, `1e2` and
 * `' 3 '`, all of which must stay invalid.
 *
 * @param {URL} url
 */
export function parseDays(url, { fallback = 7, min = DAYS_MIN, max = DAYS_MAX } = {}) {
  const raw = url?.searchParams?.get('days')
  if (raw === null || raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) {
    throw new MarvisError(CODES.CONFIG, { detail: `days must be an integer ${min}..${max}` })
  }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new MarvisError(CODES.CONFIG, { detail: `days must be an integer ${min}..${max}` })
  }
  return n
}

/** @param {any} req */
export function isLoopback(req) {
  const remote = String(req?.socket?.remoteAddress ?? '')
  if (remote && !LOOPBACK.has(remote)) return false
  const host = String(req?.headers?.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  if (host && !LOOPBACK.has(host)) return false
  const origin = String(req?.headers?.origin ?? '')
  if (origin) {
    try {
      const parsed = new URL(origin)
      if (!LOOPBACK.has(parsed.hostname)) return false
    } catch {
      return false
    }
  }
  return true
}

/** @param {any} res @param {number} status @param {any} payload @param {Record<string,string>} [extra] */
export function sendJson(res, status, payload, extra = {}) {
  const body = `${JSON.stringify(payload)}\n`
  const headers = { ...JSON_HEADERS, ...extra }
  res.statusCode = status
  if (typeof res.setHeader === 'function') {
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
  }
  if (typeof res.end === 'function') res.end(body)
  return body
}

/** Never echo credentials/UUIDs back: the client only needs a short reason. */
export function safeMessage(err) {
  let text = String(err?.message ?? err ?? '')
  text = text.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<uuid>')
  text = text.replace(/(token|openid)\s*[=:]\s*[^\s,;]+/gi, '$1=<redacted>')
  return text.slice(0, 200)
}

/** @param {string} code @param {unknown} err */
export function warning(code, err) {
  return { code, message: safeMessage(err) }
}
