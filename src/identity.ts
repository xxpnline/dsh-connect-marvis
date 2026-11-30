/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Local account identity for the logged-in Marvis desktop app.
 *
 * workbuddy-style behaviour: the plugin notices you are already logged in and shows who you are,
 * without asking for a token. Marvis has no API to "log in", so the only source of truth is the
 * session the desktop app itself holds. We read that session's cookie through the same loopback
 * CDP channel we already use for gateway discovery — no page mutation, no storage, no history.
 *
 * What this module is NOT: it never signs in, never refreshes a token by itself, never writes the
 * cookie anywhere. `readIdentity()` is a pure read that returns a *masked* summary suitable for
 * display, plus the raw fields callers may need (the access token is returned separately and is
 * never included in the summary object).
 */
import { CODES, MarvisError } from './errors.js'
import { evaluate, listTargets, pickPageTarget } from './cdp.js'

const DEFAULT_CDP_PORT = 9222
const DEFAULT_TIMEOUT = 5000

/** `oTES7fKq2…` → `oTES****(28)`; short values keep 2 characters. */
export function maskValue(value: unknown, keep = 4): string {
  const text = String(value ?? '')
  if (!text) return '(none)'
  if (text.length <= keep * 2) return `${text.slice(0, 2)}****(${text.length})`
  return `${text.slice(0, keep)}****(${text.length})`
}

/** Parse a `document.cookie` string into a plain object. */
export function parseCookie(text: unknown): Record<string, string> {
  const jar: Record<string, string> = {}
  for (const part of String(text ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at < 0) continue
    const key = part.slice(0, at).trim()
    if (!key) continue
    jar[key] = part.slice(at + 1).trim()
  }
  return jar
}

/**
 * `logintype` arrives either as a numeric code (`1` QQ, `2` WeChat) or as the literal label the
 * desktop client writes (`WX`, `QQ`). Both are observed in the wild, so accept either.
 */
export function loginTypeName(value: unknown): LoginType {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === '1' || text === 'qq') return 'qq'
  if (text === '2' || text === 'wx' || text === 'wechat') return 'wechat'
  return 'unknown'
}

/** `nickname` is URI-encoded in the cookie. */
export function decodeNickname(value: unknown): string {
  const text = String(value ?? '')
  if (!text) return ''
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export type LoginType = 'qq' | 'wechat' | 'unknown'

/** Cookie jar consumed by the summary: known display fields are strings, the rest opaque. */
interface IdentityJar {
  openid?: unknown
  accesstoken?: unknown
  logintype?: unknown
  nickname?: unknown
  head_img_url?: unknown
  guid?: unknown
  access_token_expire_time?: unknown
  scope?: string
  platform_type?: string
  system_version?: string
  [key: string]: unknown
}

/** The display-safe identity summary. Tokens are never part of it. */
export interface IdentitySummary {
  loggedIn: boolean
  loginType: LoginType
  nickname: string
  openidMasked: string
  guidMasked: string
  hasAvatar: boolean
  tokenExpiresAt: string | null
  tokenExpiresInSec: number | null
  tokenExpired: boolean | null
  scope: string | null
  platformType: string | null
  systemVersion: string | null
}

/**
 * Turn a cookie jar into a display-safe identity summary.
 *
 * The access token and refresh token are deliberately excluded: callers that need the token get it
 * from {@link readIdentity}'s second return field, and nothing logs the summary with a token in it.
 */
export function summarizeIdentity(
  jar: IdentityJar | null | undefined,
  { now = Date.now() }: { now?: number } = {},
): IdentitySummary {
  const expiresAt = Number(jar?.access_token_expire_time || 0)
  const nowSec = Math.floor(now / 1000)
  const expiresInSec = expiresAt > 0 ? expiresAt - nowSec : null
  return {
    loggedIn: Boolean(jar?.openid && jar?.accesstoken),
    loginType: loginTypeName(jar?.logintype),
    nickname: decodeNickname(jar?.nickname),
    openidMasked: maskValue(jar?.openid),
    guidMasked: maskValue(jar?.guid),
    hasAvatar: Boolean(jar?.head_img_url),
    tokenExpiresAt: expiresAt > 0 ? new Date(expiresAt * 1000).toISOString() : null,
    tokenExpiresInSec: expiresInSec,
    tokenExpired: expiresInSec !== null ? expiresInSec <= 0 : null,
    scope: jar?.scope ?? null,
    platformType: jar?.platform_type ?? null,
    systemVersion: jar?.system_version ?? null,
  }
}

/** `readIdentity` failure reasons are a closed set. */
export type IdentityReason = 'cdp_unreachable' | 'no_page' | 'available'

export interface IdentityProbeResult {
  available: boolean
  reason?: IdentityReason
  detail?: string
  identity?: IdentitySummary
  session?: Record<string, string>
}

/**
 * Read the desktop app's cookie through CDP and summarise it.
 *
 * Distinguishes the three failure modes the UI must tell apart:
 *  - CDP unreachable            → `{available:false, reason:'cdp_unreachable'}`  (app not running,
 *                                 or not started with --remote-debugging-port)
 *  - CDP up but no Marvis page  → `{available:false, reason:'no_page'}`
 *  - page up but no session     → `{available:true,  identity:{loggedIn:false, ...}}`
 * Only the first two throw nothing: they are expected states, not errors.
 */
export async function readIdentity(
  { cdpPort = DEFAULT_CDP_PORT, timeoutMs = DEFAULT_TIMEOUT }: { cdpPort?: number; timeoutMs?: number } = {},
): Promise<IdentityProbeResult> {
  let targets
  try {
    targets = await listTargets({ cdpPort, timeoutMs })
  } catch (err) {
    const detail = err instanceof MarvisError ? err.detail : String((err as { message?: unknown } | null)?.message ?? err)
    return { available: false, reason: 'cdp_unreachable', detail }
  }
  const target = pickPageTarget(targets)
  if (!target) return { available: false, reason: 'no_page' }
  let cookie
  try {
    cookie = await evaluate(target.webSocketDebuggerUrl, 'document.cookie', { timeoutMs })
  } catch (err) {
    const detail = err instanceof MarvisError ? err.detail : String((err as { message?: unknown } | null)?.message ?? err)
    return { available: false, reason: 'cdp_unreachable', detail }
  }
  const session = parseCookie(cookie)
  return { available: true, identity: summarizeIdentity(session satisfies IdentityJar), session }
}

/**
 * Same as {@link readIdentity} but throws when the session cannot be read at all, for callers that
 * treat "no session" as a hard failure (e.g. a CLI command that must report something definite).
 */
export async function requireIdentity(options: { cdpPort?: number; timeoutMs?: number } = {}): Promise<IdentityProbeResult> {
  const result = await readIdentity(options)
  if (!result.available) {
    throw new MarvisError(CODES.UNREACHABLE, { detail: `identity unavailable: ${result.reason}` })
  }
  return result
}

/**
 * How long until the session token lapses, in whole seconds; `null` when unknown.
 * Negative values mean it already lapsed.
 */
export function tokenTtlSec(
  jar: Record<string, unknown> | null | undefined,
  { now = Date.now() }: { now?: number } = {},
): number | null {
  const expiresAt = Number(jar?.access_token_expire_time || 0)
  if (!expiresAt) return null
  return expiresAt - Math.floor(now / 1000)
}
