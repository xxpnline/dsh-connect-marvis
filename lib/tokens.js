/**
 * Credential resolution and the user-level token cache.
 *
 * Precedence (SPEC MUST 5): config.gatewayToken → env MARVIS_GATEWAY_TOKEN →
 * cache file → CDP discovery. The cache lives under the DSH home directory
 * (`~/.dsh/marvis-token.json`, mode 0600) and never contains anything but the token,
 * endpoint and timestamps. Tokens are never logged; `maskToken` is the only formatter.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { CODES, MarvisError, messageFor } from './errors.js'
import { discoverServicePorts } from './cdp.js'
import { readIdentity } from './identity.js'

/** `fb18396d…` → `fb18396d****(36)` — 8 characters kept, never less. */
export function maskToken(token) {
  const text = String(token ?? '')
  if (!text) return '(none)'
  if (text.length <= 8) return `${text.slice(0, 2)}****(${text.length})`
  return `${text.slice(0, 8)}****(${text.length})`
}

/** @param {string} [home] DSH home directory. */
export function cachePath(home) {
  return join(home || process.env.DSH_HOME || join(homedir(), '.dsh'), 'marvis-token.json')
}

/**
 * @param {string} [home]
 * @returns {{token: string, host?: string, port?: number, source?: string, savedAt?: string}|undefined}
 */
export function readCache(home) {
  const file = cachePath(home)
  try {
    if (!existsSync(file)) return undefined
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token) return undefined
    return parsed
  } catch {
    return undefined
  }
}

/**
 * Persist the token for later sessions. Best-effort: a read-only home only disables caching.
 * @param {string} [home]
 * @param {{token: string, host?: string, port?: number, source?: string}} entry
 */
export function writeCache(home, { token, host, port, source }) {
  const file = cachePath(home)
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify({ token, host, port, source, savedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
    try {
      chmodSync(file, 0o600)
    } catch {
      /* Windows may ignore POSIX modes */
    }
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the effective gateway credential.
 *
 * Precedence: `config.gatewayToken` → `env.MARVIS_GATEWAY_TOKEN` → cached token → live CDP
 * discovery. On top of that sits the "follow the local login" rule: if the desktop app is signed
 * in as a *different* account than the one the cache was written for, the cache is stale and we
 * adopt the live session instead. That is what makes "log into Marvis, plugin just works" behave
 * like workbuddy's account detection. When CDP cannot be reached we keep using the cache — a
 * plugin must not break because the app is closed.
 *
 * @param {{config: any, home?: string, env?: Record<string,string|undefined>, discover?: typeof discoverServicePorts, identityProbe?: typeof readIdentity, locale?: 'en'|'zh-CN'}} input
 */
export async function resolveToken({
  config,
  home,
  env = process.env,
  discover = discoverServicePorts,
  identityProbe = readIdentity,
  locale = 'en',
}) {
  if (config?.gatewayToken) {
    return { token: config.gatewayToken, host: config.gatewayHost, port: config.gatewayPort, source: 'config' }
  }
  const fromEnv = env?.MARVIS_GATEWAY_TOKEN
  if (fromEnv) {
    return { token: String(fromEnv), host: config?.gatewayHost, port: config?.gatewayPort, source: 'env' }
  }
  const cached = readCache(home)
  if (cached) {
    const switched = config?.autoDiscover === false ? undefined : await detectAccountSwitch({ config, home, identityProbe })
    if (!switched) {
      return {
        token: cached.token,
        host: cached.host ?? config?.gatewayHost,
        port: cached.port ?? config?.gatewayPort,
        source: 'cache',
      }
    }
    // The local login changed under us: refreshing the gateway token costs one CDP call and saves
    // a guaranteed AUTH failure against the old token.
    try {
      const found = await discover({ cdpPort: config?.cdpPort })
      writeCache(home, { token: found.gateway.token, host: found.gateway.host, port: found.gateway.port, source: 'cdp' })
      return {
        token: found.gateway.token,
        host: found.gateway.host,
        port: found.gateway.port,
        source: 'cdp',
      }
    } catch (err) {
      const detail = err instanceof MarvisError ? err.detail : String(err?.message ?? err)
      throw new MarvisError(CODES.AUTH, {
        detail: `local login changed but cdp discovery failed: ${detail}`,
        cause: err,
      })
    }
  }
  if (config?.autoDiscover !== false) {
    try {
      const found = await discover({ cdpPort: config?.cdpPort })
      writeCache(home, { token: found.gateway.token, host: found.gateway.host, port: found.gateway.port, source: 'cdp' })
      return { token: found.gateway.token, host: found.gateway.host, port: found.gateway.port, source: 'cdp' }
    } catch (err) {
      const detail = err instanceof MarvisError ? err.detail : String(err?.message ?? err)
      throw new MarvisError(CODES.AUTH, {
        detail: `no credential; cdp discovery failed: ${detail}`,
        cause: err,
      })
    }
  }
  throw new MarvisError(CODES.AUTH, { detail: messageFor(CODES.AUTH, 'en') })
}

/** Stable, non-reversible account fingerprint; keeps openids out of any file we write. */
export function accountFingerprint(openid) {
  const text = String(openid ?? '')
  if (!text) return null
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
}

/** Where the last observed local-login fingerprint is remembered (separate from the token cache). */
export function identityPath(home) {
  return join(home || process.env.DSH_HOME || join(homedir(), '.dsh'), 'marvis-identity.json')
}

/** @param {string} [home] */
export function readRememberedIdentity(home) {
  try {
    const file = identityPath(home)
    if (!existsSync(file)) return undefined
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Remember the account we just used. Stores only a hash plus display metadata — never openid,
 * never the token.
 * @param {string} [home]
 * @param {{openid?: string, nickname?: string, loginType?: string}} identity
 */
export function rememberIdentity(home, identity) {
  const fingerprint = accountFingerprint(identity?.openid)
  if (!fingerprint) return false
  try {
    const file = identityPath(home)
    mkdirSync(dirname(file), { recursive: true })
    const payload = {
      fingerprint,
      nickname: typeof identity?.nickname === 'string' ? identity.nickname : '',
      loginType: typeof identity?.loginType === 'string' ? identity.loginType : 'unknown',
      seenAt: new Date().toISOString(),
    }
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    try {
      chmodSync(file, 0o600)
    } catch {
      /* Windows may ignore POSIX modes */
    }
    return true
  } catch {
    return false
  }
}

/**
 * Has the desktop app switched accounts since the token was cached?
 * Returns the live identity when it has, `undefined` when nothing changed or we cannot tell.
 */
async function detectAccountSwitch({ config, home, identityProbe }) {
  const remembered = readRememberedIdentity(home)
  if (!remembered?.fingerprint) return undefined
  let live
  try {
    live = await identityProbe({ cdpPort: config?.cdpPort })
  } catch {
    return undefined
  }
  if (!live?.available || !live?.identity?.loggedIn) return undefined
  const liveFingerprint = accountFingerprint(live.session?.openid)
  if (!liveFingerprint || liveFingerprint === remembered.fingerprint) return undefined
  return live
}

/** Synchronous helper for CLI `login`: discover and cache, returning the masked token. */
export async function login({ cdpPort, home, config, locale = 'en', identityProbe = readIdentity } = {}) {
  const found = await discoverServicePorts({ cdpPort })
  writeCache(home, { token: found.gateway.token, host: found.gateway.host, port: found.gateway.port, source: 'cdp' })
  // Remember who this token belongs to, so a later account switch is detectable.
  let identity
  try {
    const live = await identityProbe({ cdpPort })
    if (live?.available && live?.identity?.loggedIn) {
      rememberIdentity(home, { ...live.identity, openid: live.session?.openid })
      identity = live.identity
    }
  } catch {
    /* identity is best-effort; the token itself is already usable */
  }
  return { ...found.gateway, masked: maskToken(found.gateway.token), identity }
}
