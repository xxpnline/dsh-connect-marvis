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
    response = await fetchImpl(`${baseUrl}${REFRESH_PATH}`, { method: 'POST', headers, body })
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
 */
export function shouldRefresh(credentials: CloudCredentials, nowSeconds: number = Math.floor(Date.now() / 1000), ratio = 0.5, windowSeconds = 7200): boolean {
  if (credentials.expiresAt <= 0) return false
  const remaining = credentials.expiresAt - nowSeconds
  return remaining <= Math.floor(windowSeconds * ratio)
}
