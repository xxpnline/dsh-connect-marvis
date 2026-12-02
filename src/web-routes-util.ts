/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Shared plumbing for the `/marvis` HTTP routes: loopback guard, JSON responses,
 * query parsing/validation and the one failure envelope every route must emit.
 * Split out of `web-routes.js` (U1-R6) so the route/views files stay under the
 * PLAN-UI §0.4 line budget.
 */
import { CODES, MarvisError } from './errors.js'
import { isRecord } from './util.js'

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

export function sanitizeParam(value: unknown, fallback = ''): string {
  const text = String(value ?? '')
    .replace(/[^A-Za-z0-9._:-]/g, '')
    .slice(0, 64)
  return text || fallback
}

/** A coded error whose `toString`/`valueOf` are non-enumerable: `String(err) === code`. */
interface CodedFailure {
  code: string
  message: string
  toString(): string
  valueOf(): string
}

interface FailureResult {
  ok: false
  error: CodedFailure
}

/**
 * The single failure envelope: `{ok:false, error:{code, message}}` (T32).
 *
 * `toString` is non-enumerable on purpose: `lib/client.js` concatenates `payload.error`
 * into the settings text, and a bare object would render `[object Object]` there. A
 * non-enumerable `toString` keeps `String(error) === code` for that legacy call site while
 * `JSON.stringify` still emits the object shape every test asserts.
 */
export function failure(code: string, message = ''): FailureResult {
  const error = { code: String(code || CODES.INTERNAL), message: String(message ?? '') }
  Object.defineProperty(error, 'toString', { value: () => error.code, enumerable: false })
  Object.defineProperty(error, 'valueOf', { value: () => error.code, enumerable: false })
  return { ok: false, error: error as CodedFailure }
}

interface ErrorObject {
  code: string
  message: string
}

/**
 * Ceiling for a JSON body on the cloud routes.
 *
 * The legacy action reader keeps its own, larger limit (see `web-routes-actions.js`): an account
 * login or a callback URL is small, and capping it here means a malformed client cannot make the
 * plugin buffer megabytes before it rejects the request.
 */
export const CLOUD_BODY_MAX_BYTES = 16 * 1024

/** The slice of `IncomingMessage` a body reader needs; structural so tests can pass a stub. */
export interface JsonBodyRequest {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: unknown) => void): unknown
}

/**
 * Read a request body as a JSON object.
 *
 * Three separate answers, because they mean three different things to the caller: too large is a
 * refused request, not-an-object is a client that sent the wrong shape, and unparseable is a
 * client that sent something broken. Folding them into one message ("bad request") is how a
 * support thread spends a week on a typo.
 */
export function readJsonBody(req: JsonBodyRequest, maxBody = CLOUD_BODY_MAX_BYTES): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (error: MarvisError | null, value?: Record<string, unknown>): void => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value ?? {})
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBody) {
        finish(new MarvisError(CODES.CONFIG, { detail: 'request body is too large' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('error', (error) => finish(new MarvisError(CODES.CONFIG, { detail: safeMessage(error) })))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        finish(null, {})
        return
      }
      try {
        const parsed: unknown = JSON.parse(raw)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          finish(new MarvisError(CODES.CONFIG, { detail: 'the body must be a JSON object' }))
          return
        }
        finish(null, parsed as Record<string, unknown>)
      } catch {
        finish(new MarvisError(CODES.CONFIG, { detail: 'the body is not valid JSON' }))
      }
    })
  })
}

/**
 * A required, non-blank string field.
 *
 * `trim()` before the emptiness check, so a field holding one space is missing rather than present
 * — that is the case a UI produces when a user deletes text and leaves the cursor behind.
 */
export function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw new MarvisError(CODES.CONFIG, { detail: `\`${key}\` is required` })
  }
  return value.trim()
}

/**
 * Bare `{code, message}` object, for call sites that already have an envelope and only need to
 * replace the `error` field (the legacy-action shim in `web-routes.js`).
 */
export function errorObject(code: string, message = ''): ErrorObject {
  return { code: String(code || CODES.INTERNAL), message: String(message ?? '') }
}

interface CacheStamp {
  cachedAt: string
  stale: boolean
}

/**
 * `cachedAt` / `stale` for every payload (T43): `stale = (now - at) > ttlMs`.
 * Live reads pass `at === now`, so they are never stale.
 */
export function cacheStamp(atMs: number, nowMs: number, ttlMs: number): CacheStamp {
  const at = Number.isFinite(atMs) && atMs > 0 ? atMs : nowMs
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0
  return { cachedAt: new Date(at).toISOString(), stale: nowMs - at > ttl }
}

interface ParseDaysOptions {
  fallback?: number
  min?: number
  max?: number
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
 */
export function parseDays(url: URL, { fallback = 7, min = DAYS_MIN, max = DAYS_MAX }: ParseDaysOptions = {}): number {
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

/**
 * Minimal structural request shape: covers remoteAddress / host / origin checks while
 * staying permissive enough for every HTTP caller.
 */
interface LoopbackRequest {
  socket?: { remoteAddress?: string | null }
  headers?: Record<string, string | string[] | undefined>
  [key: string]: unknown
}

export function isLoopback(req: unknown): boolean {
  const request = req as LoopbackRequest | null | undefined
  const remote = String(request?.socket?.remoteAddress ?? '')
  if (remote && !LOOPBACK.has(remote)) return false
  const host = String(request?.headers?.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  if (host && !LOOPBACK.has(host)) return false
  const origin = String(request?.headers?.origin ?? '')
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

/** Minimal structural response shape for `sendJson`. */
interface JsonResponse {
  statusCode?: number
  setHeader?(name: string, value: string): unknown
  end?(body?: string): unknown
  [key: string]: unknown
}

export function sendJson(res: unknown, status: number, payload: unknown, extra: Record<string, string> = {}): string {
  const response = res as JsonResponse
  const body = `${JSON.stringify(payload)}\n`
  const headers = { ...JSON_HEADERS, ...extra }
  response.statusCode = status
  if (typeof response.setHeader === 'function') {
    for (const [key, value] of Object.entries(headers)) response.setHeader(key, value)
  }
  if (typeof response.end === 'function') response.end(body)
  return body
}

/** Never echo credentials/UUIDs back: the client only needs a short reason. */
export function safeMessage(err: unknown): string {
  let text = String(isRecord(err) ? err.message ?? err : err ?? '')
  text = text.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, '<uuid>')
  text = text.replace(/(token|openid)\s*[=:]\s*[^\s,;]+/gi, '$1=<redacted>')
  return text.slice(0, 200)
}

interface WarningResult {
  code: string
  message: string
}

export function warning(code: string, err: unknown): WarningResult {
  return { code, message: safeMessage(err) }
}
