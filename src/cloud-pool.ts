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
import { readState, stateDir, withStateLockSync, writeState } from './state-store.js'
import { readCloudAccounts } from './cloud-accounts.js'
import { readPolicy, switchableOn } from './pool.js'

/**
 * The shape `switchableOn` accepts, derived from its own signature so this file never has to
 * widen `pool.ts`'s export surface just to name the type.
 */
type CloudSwitchPolicy = Parameters<typeof switchableOn>[1]
import type { CloudAccountRecord, CloudAccountsOptions } from './cloud-accounts.js'

export const CLOUD_POOL_FILE = 'cloud-pool.json'

/**
 * How long a bench write waits for another writer. Short on purpose: this sits inside a turn
 * that is about to retry a request, and a bench that cannot be recorded is a lost optimisation,
 * not a lost turn.
 */
const CLOUD_POOL_LOCK_TIMEOUT_MS = 2_000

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

/**
 * Rewrite the table, merging whatever is on disk at write time (v1.24.2 R9).
 *
 * The bench file has three independent writers — a turn rotating accounts, the console, and the
 * renewal loop — and they are separate processes as soon as a second `dsh` window is open. The
 * old read → mutate → write had nothing in between, so the later writer replaced the whole map
 * and the other account's bench vanished. An account that had just been refused then got retried
 * immediately: on a density-driven risk control that is the worst possible outcome, and it is
 * the exact case a bench exists to prevent.
 *
 * So the merge happens *inside* the lock, against a fresh read, and the caller's intent is
 * expressed as a delta rather than as a complete state object.
 */
export function writeCloudPool(state: CloudPoolState, options: CloudPoolOptions = {}): string {
  const file = cloudPoolPath(options)
  const rows = normaliseRows(state.benched)
  // A caller that hands us a complete table means "make the file look like this" — that is what
  // the console's explicit set does, and what the unit tests assert. Merging is for the two
  // delta writers below; here the delta is the whole table, so rows the caller dropped stay
  // dropped. Expired rows are still filtered out on the way in and on the way out.
  mergeCloudPool(file, () => rows, options)
  return file
}

/**
 * Take one account out of rotation for `ms` milliseconds.
 *
 * Delta write: only this account's row is touched, so a concurrent bench of a different account
 * survives. Returns the table as it stands after the write.
 */
export function benchCloudAccount(openid: string, ms: number, reason: string, options: CloudPoolOptions = {}): CloudPoolState {
  if (!openid) return readCloudPool(options)
  const now = Number((options.now ?? Date.now)())
  const clamped = Number.isFinite(ms) ? Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.trunc(ms))) : 0
  if (clamped === 0) return readCloudPool(options)
  mergeCloudPool(cloudPoolPath(options), (current) => ({ ...current, [openid]: { until: now + clamped, reason: reason || '' } }), options)
  return readCloudPool(options)
}

/** Put an account back in rotation — used after a call succeeds. */
export function clearCloudBench(openid: string, options: CloudPoolOptions = {}): CloudPoolState {
  if (!openid) return readCloudPool(options)
  mergeCloudPool(
    cloudPoolPath(options),
    (current) => {
      // Plain indexing instead of a presence primitive: the environment gate bans those outright
      // (they can read a Proxy target without tripping a get trap), and a bench row is always a
      // truthy object, so the lookup and the check are the same expression.
      if (!current[openid]) return current
      const next: Record<string, CloudBench> = {}
      for (const [key, row] of Object.entries(current)) {
        if (key !== openid) next[key] = row
      }
      return next
    },
    options,
  )
  return readCloudPool(options)
}

/** Drop anything the file format cannot represent, before it reaches the disk. */
function normaliseRows(input: Record<string, CloudBench> | undefined): Record<string, CloudBench> {
  const rows: Record<string, CloudBench> = {}
  for (const [openid, bench] of Object.entries(input ?? {})) {
    if (!openid || !bench || !Number.isFinite(bench.until)) continue
    rows[openid] = { until: Math.floor(bench.until), reason: bench.reason ?? '' }
  }
  return rows
}

/**
 * Apply one delta to the file under the cross-process lock.
 *
 * A read-only state directory must not fail a turn — the bench is an optimisation and the caller
 * already knows which accounts it exhausted — so every filesystem failure here is swallowed.
 * Lock contention is *not* swallowed the same way: `withStateLockSync` bounds it with a
 * timeout and it surfaces as STATE_LOCK_TIMEOUT, which the router already knows how to phrase.
 * In practice the lock is held for one small JSON write, so that timeout means something is
 * genuinely wrong rather than merely busy.
 */
function mergeCloudPool(file: string, mutate: (current: Record<string, CloudBench>) => Record<string, CloudBench>, options: CloudPoolOptions): void {
  try {
    withStateLockSync(`${file}.lock`, () => {
      const now = Number((options.now ?? Date.now)())
      const current = liveRows(file, now)
      writeState(file, { version: 1, benched: normaliseRows(mutate(current)) })
    }, { timeoutMs: CLOUD_POOL_LOCK_TIMEOUT_MS })
  } catch (err) {
    if (err instanceof MarvisError && err.code === CODES.STATE_LOCK_TIMEOUT) throw err
    // Anything else is a filesystem problem (read-only dir, no permission): keep the turn alive.
  }
}

/** Rows still in the future, read straight off the file so a merge cannot resurrect an expired one. */
function liveRows(file: string, now: number): Record<string, CloudBench> {
  let raw: unknown = null
  try {
    raw = readState(file, null)
  } catch {
    return {}
  }
  if (!raw || typeof raw !== 'object') return {}
  const benchedRaw = (raw as { benched?: unknown }).benched
  if (!benchedRaw || typeof benchedRaw !== 'object') return {}
  const rows: Record<string, CloudBench> = {}
  for (const [openid, value] of Object.entries(benchedRaw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue
    const until = Number((value as { until?: unknown }).until)
    if (!Number.isFinite(until) || until <= now) continue
    const reason = typeof (value as { reason?: unknown }).reason === 'string' ? String((value as { reason: unknown }).reason) : ''
    rows[openid] = { until: Math.floor(until), reason }
  }
  return rows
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
    if (!account.accessToken) return false
    return canStillAnswer(account, now)
  })
  // Prefer a different login type when several are available: a rate limit is usually per
  // account, but a provider-wide outage (one login type's endpoint) is not.
  const active = state.active
  const activeType = state.accounts.find((account) => account.openid === active)?.loginType
  const preferred = candidates.find((account) => account.loginType !== activeType)
  return preferred ?? candidates[0] ?? null
}

/**
 * Whether this record has any path to a working token (v1.24.8).
 *
 * An account is unusable when its lease has run out AND there is no refresh token to renew it
 * with: the call would be a guaranteed 401, which the adapter turns into a second request, a
 * 30-minute auth bench, and one more count on the machine whose density is what gets it blocked.
 *
 * Two deliberate non-rules:
 *
 *   - Expiry alone is not disqualifying. The lease is advisory, the upstream honours a token for
 *     a while past it, and `ensureFreshCredentials` renews before the call — an expired account
 *     WITH a refresh token is exactly the case rotation exists for.
 *   - `expiresAt: 0` (lease never learned, as in the earliest captures) is uncertainty, not
 *     death. Treating it as dead would silently truncate every old record out of the pool.
 */
function canStillAnswer(account: CloudAccountRecord, nowMs: number): boolean {
  const expiresAt = Number(account.expiresAt)
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return true
  if (expiresAt * 1000 > nowMs) return true
  return Boolean(account.refreshToken)
}

/**
 * v1.24.40: the account a NEW turn should start on.
 *
 * Rotation only overrides the current call (`CallContext.override`) and deliberately leaves the
 * vault's `active` alone (R20). That rule is right — a 429 must not silently rewrite the user's
 * chosen account — but it had a cost nobody measured: every subsequent turn still started on the
 * very account that had just been benched, burned one QUOTA/AUTH request, and only then rotated.
 * With a 30-minute QUOTA bench that is a guaranteed failed first request on EVERY turn until the
 * bench expires, which is what users reported as "用一会就不能用".
 *
 * This function closes that gap without breaking R20: the vault selection is still untouched,
 * but when the active account is resting we START the turn on a healthy alternate. The preference
 * chain deliberately ends at the active account (and at the cookie-jar path via `null`), so a
 * benched active with no healthy alternate still produces a real provider error on the wire —
 * never a local "no account" failure that would be harder to diagnose.
 *
 * `autoSwitch === false` is a hard off: the user asked for the active account, so that is what
 * they get, benched or not.
 */
export function pickStartingAccount(options: CloudPoolOptions & { enabled?: boolean } = {}): CloudAccountRecord | null {
  const state = readCloudAccounts(options)
  const active = state.active
    ? state.accounts.find((item) => item.openid === state.active) ?? null
    : null
  if (!active) return null
  // Mirror planRotation's two independent gates: a hard config off and the stored policy.
  // If rotation was disabled, changing the starting account would be a silent switch the user
  // explicitly forbade.
  if (options.enabled === false) return active
  // A read-only or missing policy must not block the turn: degrade to "start on active".
  let autoSwitch = true
  try {
    autoSwitch = readPolicy(options).autoSwitch !== false
  } catch {
    /* operational loss only, never a failed turn */
  }
  if (!autoSwitch) return active
  if (!benchOf(active.openid, options)) return active
  return pickCloudAccount({ ...options, exclude: [active.openid] }) ?? active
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
