/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Cloud account health, kept apart from the vault.
 *
 * The vault (`cloud-accounts.json`) is the list of identities and their tokens; this file is
 * the short-lived operational state — "this account just refused a call, leave it alone for a
 * while". They are separate on purpose:
 *
 *  - the vault is written by the console (login, rename, select) and must stay a pure identity
 *    list, because `normalizeRecord` rebuilds every record from a fixed field set and would
 *    drop a field it does not know;
 *  - a bench expires on its own. Its whole life is a few minutes, so a corrupt or stale file
 *    must degrade to "nothing is benched" rather than fail a turn.
 *
 * Times are unix MILLIseconds here. The vault uses seconds for token expiry; mixing the two is
 * how the "renewed account still looks expired" bug happened once already.
 */
import { join } from 'node:path'
import { CODES, MarvisError } from './errors.js'
import { readState, stateDir, writeState } from './state-store.js'
import { readCloudAccounts } from './cloud-accounts.js'
import { switchableOn } from './pool.js'

/**
 * The shape `switchableOn` accepts, derived from its own signature so this file never has to
 * widen `pool.ts`'s export surface just to name the type.
 */
type CloudSwitchPolicy = Parameters<typeof switchableOn>[1]
import type { CloudAccountRecord, CloudAccountsOptions } from './cloud-accounts.js'

export const CLOUD_POOL_FILE = 'cloud-pool.json'

export interface CloudBench {
  /** Unix ms after which the account may be tried again. */
  until: number
  /** The provider code that caused the bench, for the console's sentence. */
  reason: string
}

export interface CloudPoolState {
  version: 1
  benched: Record<string, CloudBench>
}

export interface CloudPoolOptions extends CloudAccountsOptions {
  now?: () => number
}

export function cloudPoolPath(options: CloudPoolOptions = {}): string {
  return join(stateDir({ home: options.home, env: options.env }), CLOUD_POOL_FILE)
}

function emptyState(): CloudPoolState {
  return { version: 1, benched: {} }
}

/**
 * The stored bench table, with entries that have already expired removed.
 *
 * A missing file is an empty table (first run). A damaged one is also an empty table: the cost
 * of being wrong here is one extra failed call, while the cost of throwing is a dead turn.
 */
export function readCloudPool(options: CloudPoolOptions = {}): CloudPoolState {
  const now = Number((options.now ?? Date.now)())
  let raw: unknown = null
  try {
    raw = readState(cloudPoolPath(options), null)
  } catch {
    return emptyState()
  }
  if (!raw || typeof raw !== 'object') return emptyState()
  const benchedRaw = (raw as { benched?: unknown }).benched
  if (!benchedRaw || typeof benchedRaw !== 'object') return emptyState()
  const benched: Record<string, CloudBench> = {}
  for (const [openid, value] of Object.entries(benchedRaw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const until = Number((value as { until?: unknown }).until)
    if (!Number.isFinite(until) || until <= now) continue
    const reason = typeof (value as { reason?: unknown }).reason === 'string' ? String((value as { reason: unknown }).reason) : ''
    benched[openid] = { until: Math.floor(until), reason }
  }
  return { version: 1, benched }
}

/** Persist the table. Returns the file path so callers can report it. */
export function writeCloudPool(state: CloudPoolState, options: CloudPoolOptions = {}): string {
  const file = cloudPoolPath(options)
  const benched: Record<string, CloudBench> = {}
  for (const [openid, bench] of Object.entries(state.benched ?? {})) {
    if (!openid || !bench || !Number.isFinite(bench.until)) continue
    benched[openid] = { until: Math.floor(bench.until), reason: bench.reason ?? '' }
  }
  try {
    writeState(file, { version: 1, benched })
  } catch {
    // A read-only state directory must not fail a turn: the bench is an optimisation, and the
    // in-memory caller already knows which accounts it exhausted.
  }
  return file
}

/** Take one account out of rotation for `ms` milliseconds. */
export function benchCloudAccount(openid: string, ms: number, reason: string, options: CloudPoolOptions = {}): CloudPoolState {
  if (!openid) return readCloudPool(options)
  const now = Number((options.now ?? Date.now)())
  const clamped = Number.isFinite(ms) ? Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.trunc(ms))) : 0
  if (clamped === 0) return readCloudPool(options)
  const state = readCloudPool(options)
  state.benched[openid] = { until: now + clamped, reason: reason || '' }
  writeCloudPool(state, options)
  return state
}

/** Put an account back in rotation — used after a call succeeds. */
export function clearCloudBench(openid: string, options: CloudPoolOptions = {}): CloudPoolState {
  const state = readCloudPool(options)
  // Plain indexing instead of a presence primitive: the environment gate bans those outright
  // (they can read a Proxy target without tripping a get trap), and a bench row is always a
  // truthy object, so the lookup and the check are the same expression.
  if (openid && state.benched[openid]) {
    delete state.benched[openid]
    writeCloudPool(state, options)
  }
  return state
}

/**
 * Pick the next account that can answer, skipping the ones this call already tried and the ones
 * currently benched. Expired-but-renewable accounts stay in: the lease is advisory (a token the
 * server still honours is not dead), and `ensureFreshCredentials` renews before the call.
 */
export function pickCloudAccount(
  options: CloudPoolOptions & { exclude?: readonly string[] } = {},
): CloudAccountRecord | null {
  const now = Number((options.now ?? Date.now)())
  const exclude = new Set(options.exclude ?? [])
  const state = readCloudAccounts(options)
  const pool = readCloudPool(options)
  const candidates = state.accounts.filter((account) => {
    if (exclude.has(account.openid)) return false
    const bench = pool.benched[account.openid]
    if (bench && bench.until > now) return false
    return Boolean(account.accessToken)
  })
  // Prefer a different login type when several are available: a rate limit is usually per
  // account, but a provider-wide outage (one login type's endpoint) is not.
  const active = state.active
  const activeType = state.accounts.find((account) => account.openid === active)?.loginType
  const preferred = candidates.find((account) => account.loginType !== activeType)
  return preferred ?? candidates[0] ?? null
}

/** Whether an account is currently benched; null when it is free. */
export function benchOf(openid: string, options: CloudPoolOptions = {}): CloudBench | null {
  const now = Number((options.now ?? Date.now)())
  const bench = readCloudPool(options).benched[openid]
  return bench && bench.until > now ? bench : null
}

/**
 * Provider codes that mean "this account cannot answer right now" rather than "the request is bad".
 *
 * When a policy is supplied the per-code switches decide, exactly as they do on the local gateway
 * path: v1.19 and earlier read the policy only to size the bench window, so turning automatic
 * switching off still switched accounts.
 */
export function cloudSwitchableOn(code: string, policy?: CloudSwitchPolicy | null): boolean {
  if (policy) return switchableOn(code, policy)
  // v1.21: no policy means "the caller cannot tell us"; default to the conservative answer for
  // a provider-wide risk block (do not rotate) while keeping the three account-specific kinds.
  return code === CODES.AUTH || code === CODES.QUOTA || code === CODES.RATE_LIMITED || code === CODES.COOLDOWN
}

/** How long the account that produced `code` sits out (milliseconds). */
export function cloudBenchMsFor(code: string, policy: { benchQuotaMs: number; benchRateLimitMs: number; benchAuthMs: number }): number {
  if (code === CODES.QUOTA) return policy.benchQuotaMs
  if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.benchRateLimitMs
  // v1.21: a risk block is provider-wide, so the account is not at fault and must not sit out
  // the 30-minute auth window. Bench it for the short rate-limit window instead, which also
  // means a risk block never writes a "暂停 30 分钟" badge over a perfectly good account.
  if (code === CODES.RISK_BLOCKED) return policy.benchRateLimitMs
  return policy.benchAuthMs
}

/** Guard used by tests and by the console: the file must never be silently unreadable. */
export function assertCloudPoolReadable(options: CloudPoolOptions = {}): void {
  const file = cloudPoolPath(options)
  try {
    readState(file, null)
  } catch (err) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${CLOUD_POOL_FILE} is not readable`, cause: err })
  }
}
