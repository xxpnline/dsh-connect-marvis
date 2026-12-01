/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Sliding token renewal for the cloud path.
 *
 * `POST /marvis_client_login/marvis_refresh_token` returns `expires_in: 7200` even when the
 * stored refreshToken is empty — renewal only needs the current accessToken, the guid and a
 * valid signature (CLOUD-FACTS §5). The token string itself does not rotate.
 *
 * Signature: `md5(body + timestampMs + ACCESS_KEY + nonce)`. The nonce must be a short run
 * of digits: a UUID produces an empty response body (CLOUD-FACTS §4.3).
 */
import { createHash } from 'node:crypto'
import { CODES, MarvisError } from './errors.js'
import type { CloudCredentials } from './cloud-credentials.js'

export const REFRESH_PATH = '/marvis_client_login/marvis_refresh_token'

/**
 * The read-only sibling of renewal: it answers "is this login still alive right now?" without
 * touching the lease. Same body, same signature headers, same (openid, accessToken, guid) key —
 * measured against the live endpoint: `code:0` plus `expires_in`, or `-101 redis: nil` when the
 * server has no such session, or `-107` when the credential pair itself is rejected.
 */
export const CHECK_LOGIN_PATH = '/marvis_client_login/marvis_check_login'
/**
 * The protocol signing constant, NOT a credential.
 *
 * Provenance: this exact string ships in the public MIT implementation
 * <https://github.com/yy158358/Marvis-proxy-public>, verified at commit
 * `219056ee4372a983613437707e95dd141d32219a` — `cap/login.py:23` and `cap/wallet.py:15`,
 * next to the QQ/WX app ids and the refresh path. It is a client-identity constant, and it
 * is why the cloud provider works with no configuration at all.
 *
 * Re-verify with:
 *   git clone https://github.com/yy158358/Marvis-proxy-public
 *   cd Marvis-proxy-public && git checkout 219056ee && grep -rn fpzkeTlcGLVP37qiOWd29MyaOqaJYxMi
 *
 * It is not sufficient on its own: a successful call also needs the accessToken, openid and
 * guid from the client cookie database plus a uskey minted by the client's beacon addon.
 *
 * It can rotate upstream without notice. `refreshAccessKey()` lets a user recover from that
 * by setting `MARVIS_REFRESH_ACCESS_KEY`, instead of waiting for a new release.
 */
export const REFRESH_ACCESS_KEY = 'fpzkeTlcGLVP37qiOWd29MyaOqaJYxMi'

/** The signing constant in force: `MARVIS_REFRESH_ACCESS_KEY` when set, else the default. */
export function refreshAccessKey(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.MARVIS_REFRESH_ACCESS_KEY
  return override !== undefined && override !== '' ? override : REFRESH_ACCESS_KEY
}

export const REFRESH_BUSINESS_ID = 'marvis_client'
const LOGIN_TYPE_NUM: Record<string, string> = { QC: '1', WX: '2' }

/** A 4-digit numeric nonce; UUIDs are rejected by this endpoint (CLOUD-FACTS §4.3). */
export function refreshNonce(random: () => number = Math.random): string {
  return String(1000 + Math.floor(random() * 9000))
}

/** `md5(body + timestampMs + accessKey + nonce)` — lowercase hex. */
export function refreshSignature(body: string, timestampMs: number, nonce: string, accessKey: string = REFRESH_ACCESS_KEY): string {
  return createHash('md5').update(`${body}${timestampMs}${accessKey}${nonce}`).digest('hex')
}

/** The request body the endpoint expects. */
export function refreshBody(credentials: CloudCredentials): string {
  return JSON.stringify({
    userInfo: {
      openId: credentials.openid,
      refreshToken: credentials.refreshToken,
      accessToken: credentials.accessToken,
      loginType: 'Marvis',
    },
  })
}

export function refreshHeaders(credentials: CloudCredentials, timestampMs: number, nonce: string): Record<string, string> {
  const body = refreshBody(credentials)
  return {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: '*/*',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Ual-Access-Businessid': REFRESH_BUSINESS_ID,
    'Ual-Access-Timestamp': String(timestampMs),
    'Ual-Access-Nonce': nonce,
    'Ual-Access-Signature': refreshSignature(body, timestampMs, nonce, refreshAccessKey()),
    'Ual-Access-Openid': credentials.openid,
    'Ual-Access-Access-Token': credentials.accessToken,
    'Ual-Access-Login-Type': LOGIN_TYPE_NUM[credentials.loginType] ?? '2',
    'Ual-Access-Guid': credentials.guid,
  }
}

export interface RefreshResponse {
  code?: number
  msg?: string
  user_info?: { access_token?: string; expires_in?: string | number; login_type?: string; guid?: string; refresh_token?: string }
  ext_info?: unknown
}

export interface RefreshResult {
  ok: boolean
  /** Seconds the token stays valid, from `user_info.expires_in` (a STRING in the payload). */
  expiresInSeconds: number
  /** The token to keep using — renewal does not rotate it. */
  accessToken: string
  /** True when the endpoint handed back a different token than the one sent. */
  tokenChanged: boolean
}

/** Parse the refresh payload; tolerant of the string-typed `expires_in`. */
export function parseRefreshResponse(payload: RefreshResponse | null, previousToken: string): RefreshResult {
  const code = Number(payload?.code ?? -1)
  if (!Number.isFinite(code) || code !== 0) {
    throw new MarvisError(CODES.AUTH, {
      detail: `refresh rejected: code=${payload?.code ?? 'none'} msg=${payload?.msg ?? 'none'}`,
      raw: payload,
    })
  }
  const info = payload?.user_info ?? {}
  const accessToken = typeof info.access_token === 'string' && info.access_token.length > 0 ? info.access_token : previousToken
  const rawExpiry = info.expires_in
  const expiresInSeconds = typeof rawExpiry === 'number' ? rawExpiry : Number.parseInt(String(rawExpiry ?? ''), 10)
  return {
    ok: true,
    expiresInSeconds: Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 0,
    accessToken,
    tokenChanged: accessToken !== previousToken,
  }
}

export interface RefreshDeps {
  fetchImpl?: typeof fetch
  baseUrl?: string
  now?: () => number
  random?: () => number
}

/** Renew the access token. Returns the (usually unchanged) token and its new lifetime. */
export async function refreshToken(credentials: CloudCredentials, deps: RefreshDeps = {}): Promise<RefreshResult> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const baseUrl = deps.baseUrl ?? 'https://yybadaccess.3g.qq.com'
  const now = deps.now ?? Date.now
  const nonce = refreshNonce(deps.random)
  const timestampMs = now()
  const headers = refreshHeaders(credentials, timestampMs, nonce)
  const body = refreshBody(credentials)

  let response: Response
  try {
    // A hung exchange used to leave `renewDueAccounts` pending forever: the sweep is awaited by
    // nobody, but its promise never settles, so `onRenewed`/reporting never ran either.
    response = await fetchImpl(`${baseUrl}${REFRESH_PATH}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new MarvisError(CODES.TRANSPORT, { detail: `refresh transport: ${reason}`, cause: err, retryable: true })
  }
  if (!response.ok) {
    throw new MarvisError(CODES.AUTH, { detail: `refresh http ${response.status}`, status: response.status })
  }
  let payload: RefreshResponse | null = null
  try {
    payload = (await response.json()) as RefreshResponse
  } catch {
    // The endpoint answers with an empty body when the signature/nonce shape is wrong.
    throw new MarvisError(CODES.AUTH, { detail: 'refresh returned an empty body (check nonce format)' })
  }
  return parseRefreshResponse(payload, credentials.accessToken)
}

/**
 * Decide whether to renew before a call. The cookie's `access_token_expire_time` is only a
 * hint: an expired timestamp does not mean the token is rejected (CLOUD-FACTS §17), so this
 * returns a recommendation and never blocks.
 *
 * The window is a fraction of the lease, not a fixed two hours: the endpoint hands back 30 days
 * (2592000s) on this machine, measured 2026-11-27, so a fixed 3600s trigger would leave a token
 * unrenewed for 29 days and let it die with the vault still saying "not expired". `ratio` of the
 * *remaining* lease keeps the old behaviour for short leases and stays correct if the server
 * changes its mind again.
 */
export const REFRESH_TIMEOUT_MS = 30000

export function shouldRefresh(credentials: CloudCredentials, nowSeconds: number = Math.floor(Date.now() / 1000), ratio = 0.5, windowSeconds = 7200): boolean {
  if (credentials.expiresAt <= 0) return false
  // The lease we were granted is `expiresAt - savedAt`. When the record predates this field (or
  // carries `savedAt: 0`, as the earliest captures did) the lease is unknown and the historic
  // two-hour window stays in force — the change is additive, never a silent loosening.
  const issuedAt = typeof credentials.savedAt === 'number' && credentials.savedAt > 0 ? Math.floor(credentials.savedAt / 1000) : 0
  const lifetime = issuedAt > 0 ? Math.max(credentials.expiresAt - issuedAt, 0) : 0
  const window = lifetime > windowSeconds ? lifetime : windowSeconds
  const remaining = credentials.expiresAt - nowSeconds
  return remaining <= Math.floor(window * ratio)
}

/**
 * Where a renewal should put the lease.
 *
 * The endpoint always answers `expires_in: 7200`, whatever lease it originally granted — QQ
 * logins arrive with **60 days** (measured 2026-11-29) and the refresh reply still says two
 * hours. Writing `now + 7200` unconditionally therefore *shortens* a healthy 60-day account to
 * a two-hour one, and the console then reports it as expiring today: the exact symptom reported
 * as "QQ lasts a year, WeChat dies the same day".
 *
 * So the rule is: a renewal may extend the lease but never truncate it. When the current expiry
 * is already further away, keep it — the server did not revoke anything, and the token it just
 * echoed back is valid for at least as long as the lease we already hold.
 *
 * @param currentExpiresAt - the expiry on the credential we sent, unix seconds.
 * @param expiresInSeconds - `user_info.expires_in` from the reply (0 when absent).
 * @param nowMs - the instant the reply arrived.
 * @returns the expiry to persist, unix seconds.
 */
export function renewedExpiry(currentExpiresAt: number, expiresInSeconds: number, nowMs: number = Date.now()): number {
  const granted = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? Math.floor(nowMs / 1000) + Math.floor(expiresInSeconds) : 0
  const current = Number.isFinite(currentExpiresAt) && currentExpiresAt > 0 ? Math.floor(currentExpiresAt) : 0
  return Math.max(granted, current)
}

export interface CheckLoginResult {
  ok: boolean
  /** Seconds the session stays valid, from `user_info.expires_in` (a STRING in the payload). */
  expiresInSeconds: number
  /** The token the server echoed back; normally identical to the one we sent. */
  accessToken: string
  /** The server's own reason when `ok` is false (`redis: nil`, `RC_NO_AUTH_ERR`, ...). */
  reason: string
}

/**
 * Ask the server whether this login is still alive. Read-only: it does not extend the lease, so
 * it is safe to call once per account when the console refreshes, and safe to call on accounts
 * that are not the active one (measured 2026-11-27: probing a dead account never disturbs a live
 * one — the session key is the (openid, accessToken, guid) triple).
 */
export async function checkLogin(credentials: CloudCredentials, deps: RefreshDeps = {}): Promise<CheckLoginResult> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const baseUrl = deps.baseUrl ?? 'https://yybadaccess.3g.qq.com'
  const now = deps.now ?? Date.now
  const nonce = refreshNonce(deps.random)
  const timestampMs = now()
  const headers = refreshHeaders(credentials, timestampMs, nonce)
  const body = refreshBody(credentials)

  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${CHECK_LOGIN_PATH}`, {
      method: 'POST',
      headers,
      body,
      // The console's "check now" button awaits this; a hung endpoint must become an error, not
      // a spinner that never stops.
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new MarvisError(CODES.TRANSPORT, { detail: `check login transport: ${reason}`, cause: err, retryable: true })
  }
  let payload: RefreshResponse | null = null
  try {
    payload = (await response.json()) as RefreshResponse
  } catch {
    return { ok: false, expiresInSeconds: 0, accessToken: credentials.accessToken, reason: `http ${response.status}` }
  }
  const code = Number(payload?.code ?? -1)
  if (code !== 0) {
    const reason = typeof payload?.msg === 'string' && payload.msg ? payload.msg : `code=${payload?.code ?? 'none'}`
    return { ok: false, expiresInSeconds: 0, accessToken: credentials.accessToken, reason }
  }
  const info = payload?.user_info ?? {}
  const rawExpiry = info.expires_in
  const expiresInSeconds = typeof rawExpiry === 'number' ? rawExpiry : Number.parseInt(String(rawExpiry ?? ''), 10)
  return {
    ok: true,
    expiresInSeconds: Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 0,
    accessToken: typeof info.access_token === 'string' && info.access_token ? info.access_token : credentials.accessToken,
    reason: '',
  }
}
