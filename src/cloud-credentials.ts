/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Cloud-path credentials: read the Marvis login straight off disk, with no client running.
 *
 * Marvis (Electron) stores its session cookies in a plain Chromium SQLite DB. On this
 * platform `encrypted_value` is empty and `value` holds the literal text, so a read-only
 * `node:sqlite` query is enough — no CDP, no UAC, no client process (CLOUD-FACTS §2).
 *
 * If the DB is locked by a running client we copy it to a temp file and read the copy
 * (CLOUD-FACTS §17 probe16 proved both paths work).
 *
 * Never log or persist any value from this module: `describe()` returns only shapes/lengths.
 */
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { CODES, MarvisError } from './errors.js'

/** The cookie names the cloud path depends on, in the order they appear in the DB. */
export const COOKIE_NAMES = [
  'access_token_expire_time',
  'accesstoken',
  'guid',
  'head_img_url',
  'logintype',
  'nickname',
  'openid',
  'platform_type',
  'qimei36',
  'refreshtoken',
  'scope',
  'system_version',
] as const

export interface CloudCredentials {
  /** `mv_...` bearer token for the UAL headers. */
  accessToken: string
  openid: string
  /** 32-hex device id; also sent as `X-Device-GUID`. */
  guid: string
  /** Qimei device fingerprint; equals `guid` on this platform but read separately. */
  qimei36: string
  /** `WX` or `QC`. */
  loginType: string
  /** May be empty — the refresh endpoint accepts an empty refreshToken (CLOUD-FACTS §5). */
  refreshToken: string
  /** Unix seconds from the cookie; advisory only, never a hard gate (CLOUD-FACTS §17). */
  expiresAt: number
  /**
   * Unix MILLIseconds when this credential was captured, when the source knows it (the vault
   * does; a live cookie read does not). Used only to estimate the lease length for renewal
   * scheduling — never as an auth input.
   */
  savedAt?: number
  nickname: string
  /** Where the values came from, for diagnostics: `direct` or `copy`. */
  source: 'direct' | 'copy'
  /** Absolute path of the cookie DB that was read. */
  cookieDb: string
}

/** Shape-only description, safe to print in logs and CLI output. */
export interface CredentialSummary {
  ok: boolean
  source: 'direct' | 'copy' | 'none'
  cookieDb: string
  openidLen: number
  tokenLen: number
  tokenPrefix: string
  guidLen: number
  loginType: string
  refreshLen: number
  expiresAt: number
  expiresInSeconds: number
  expired: boolean
}

/** Where Marvis keeps its Electron profile on this platform. */
export function defaultCookieDb(env: Record<string, string | undefined> = process.env): string {
  const roaming = env.APPDATA && env.APPDATA.length > 0 ? env.APPDATA : join(homedir(), 'AppData', 'Roaming')
  return join(roaming, 'Tencent', 'Marvis', 'electron_data', 'Network', 'Cookies')
}

interface CookieRow {
  name: string
  value: string | null
}

function queryCookies(dbPath: string): Map<string, string> {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const rows = db.prepare('SELECT name, value FROM cookies').all() as unknown as CookieRow[]
    const out = new Map<string, string>()
    for (const row of rows) {
      if (typeof row?.name === 'string' && typeof row.value === 'string') out.set(row.name, row.value)
    }
    return out
  } finally {
    db.close()
  }
}

/**
 * Copy the cookie DB to a private temp file and return that path.
 *
 * `copyFileSync()` copies content, not permissions: a plain copy would inherit 0666 & ~umask and leave a
 * readable copy of the session database in %TEMP% while a slow query runs, and for good if this process
 * is killed before the finally block. So the destination is created 0600 first and then filled.
 *
 * Exported so a test can pin the mode: this is the kind of guarantee that silently regresses the day
 * someone replaces the two-step write with a single `copyFileSync`.
 */
export function copyCookieDbToTemp(cookieDb: string, dir: string = tmpdir()): string {
  const tmp = join(dir, `marvis-cookies-${process.pid}-${randomBytes(4).toString('hex')}.db`)
  writeFileSync(tmp, '', { mode: 0o600 })
  copyFileSync(cookieDb, tmp)
  return tmp
}

/**
 * Read the cookie jar, falling back to a temp copy when the live DB is locked.
 * Throws `MARVIS_AUTH` when the file is missing or has no usable session.
 */
export function readCredentials(cookieDb: string = defaultCookieDb()): CloudCredentials {
  if (!existsSync(cookieDb)) {
    throw new MarvisError(CODES.AUTH, { detail: `cookie db not found: ${cookieDb}` })
  }

  let jar: Map<string, string>
  let source: 'direct' | 'copy' = 'direct'
  try {
    jar = queryCookies(cookieDb)
  } catch (directErr) {
    // A running client can hold an exclusive lock; a byte copy is still readable.
    let tmp = ''
    try {
      tmp = copyCookieDbToTemp(cookieDb)
      jar = queryCookies(tmp)
      source = 'copy'
    } catch (copyErr) {
      const reason = copyErr instanceof Error ? copyErr.message : String(copyErr)
      const first = directErr instanceof Error ? directErr.message : String(directErr)
      throw new MarvisError(CODES.AUTH, { detail: `cookie db unreadable (${first}); copy fallback failed (${reason})` })
    } finally {
      if (tmp !== '') {
        try {
          rmSync(tmp, { force: true })
        } catch {
          /* temp cleanup is best-effort */
        }
      }
    }
  }

  const get = (name: string): string => jar.get(name) ?? ''
  const accessToken = get('accesstoken')
  const openid = get('openid')
  const guid = get('guid')
  if (!accessToken || !openid || !guid) {
    throw new MarvisError(CODES.AUTH, {
      detail: `cookie jar has no session (token=${accessToken ? 'set' : 'missing'} openid=${openid ? 'set' : 'missing'} guid=${guid ? 'set' : 'missing'}); log in to Marvis once on this machine`,
    })
  }

  const rawExpiry = Number(get('access_token_expire_time'))
  return {
    accessToken,
    openid,
    guid,
    qimei36: get('qimei36') || guid,
    loginType: get('logintype') || 'WX',
    refreshToken: get('refreshtoken'),
    expiresAt: Number.isFinite(rawExpiry) && rawExpiry > 0 ? rawExpiry : 0,
    nickname: get('nickname'),
    source,
    cookieDb,
  }
}

/** Mask a token for logs: first 8 characters plus the real length, never the tail. */
export function maskSecret(value: string): string {
  if (!value) return '(empty)'
  return `${value.slice(0, 8)}****(${value.length})`
}

export function summarizeCredentials(
  credentials: CloudCredentials,
  now: number = Math.floor(Date.now() / 1000),
): CredentialSummary {
  const expiresIn = credentials.expiresAt > 0 ? credentials.expiresAt - now : 0
  return {
    ok: true,
    source: credentials.source,
    cookieDb: credentials.cookieDb,
    openidLen: credentials.openid.length,
    tokenLen: credentials.accessToken.length,
    tokenPrefix: maskSecret(credentials.accessToken),
    guidLen: credentials.guid.length,
    loginType: credentials.loginType,
    refreshLen: credentials.refreshToken.length,
    expiresAt: credentials.expiresAt,
    expiresInSeconds: expiresIn,
    // Advisory only: an expired cookie timestamp does NOT mean the token is rejected
    // (CLOUD-FACTS §17 observed a 15-minute-expired cookie still answering 200).
    expired: credentials.expiresAt > 0 && expiresIn <= 0,
  }
}

// ---- beacon addon discovery ------------------------------------------------

export interface BeaconAddon {
  /** Absolute path of `beacon_napi.node`. */
  file: string
  /** Install directory name, e.g. `1.60.3200.327` — sent as the beacon `appver`. */
  version: string
  /** The `win32-native` directory holding the addon and its sibling DLLs. */
  nativeDir: string
}

const DRIVE_LETTERS = ['C:', 'D:', 'E:', 'F:', 'G:', 'H:']

/**
 * Find `beacon_napi.node`. Only some version directories ship it (CLOUD-FACTS §17 probe8),
 * so probe every version directory newest-first instead of assuming the newest has it.
 */
export function findBeaconAddon(candidates: string[] = defaultAddonRoots()): BeaconAddon | null {
  for (const root of candidates) {
    if (!existsSync(root)) continue
    let versions: string[]
    try {
      versions = readdirSync(root).filter((name) => /^\d+\.\d+/.test(name))
    } catch {
      continue
    }
    versions.sort(compareVersionsDesc)
    for (const version of versions) {
      const nativeDir = join(root, version, 'win32-native')
      const file = join(nativeDir, 'beacon_napi.node')
      try {
        if (statSync(file).isFile()) return { file, version, nativeDir }
      } catch {
        /* missing in this version dir; keep probing */
      }
    }
  }
  return null
}

/** Default install roots to scan: every drive, the standard Tencent path. */
export function defaultAddonRoots(): string[] {
  return DRIVE_LETTERS.map((drive) => join(`${drive}\\`, 'Program Files', 'Tencent', 'Marvis', 'Application'))
}

/** Numeric component-wise descending compare so `1.60.3200.327` sorts above `1.60.2100.152`. */
function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}
