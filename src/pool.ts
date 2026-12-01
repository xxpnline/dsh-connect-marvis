/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Account-pool switching policy (`<stateDir>/pool-policy.json`).
 *
 * v0.2 kept rotation deliberately narrow: only AUTH could rotate, once, and the config flag
 * for rate-limit rotation was clamped to false. That protected the user's budgets, but it
 * also meant a pool of healthy accounts could not take over when the active one was out of
 * credit or throttled — the exact case the user hit, and the one workbuddy handles.
 *
 * v0.5 makes the policy explicit and editable:
 *
 *   - `autoSwitch` is the master switch. Off restores the v0.2 behaviour exactly (AUTH only).
 *   - `switchOnAuth` / `switchOnQuota` / `switchOnRateLimit` choose which **preflight**
 *     failures rotate. Preflight means "before a single `agent.run` frame was consumed":
 *     health check, quota check, connect. A failure after the first frame never rotates,
 *     because the answer may already be half-delivered and the switch would hide it.
 *   - `maxSwitchesPerCall` bounds the walk (default 2) so a pool of five broken accounts
 *     cannot turn one DSH turn into five Marvis turns.
 *   - `bench*Ms` decides how long the failed account sits out, per failure kind.
 *
 * The file is user state, not plugin config: it lives next to `accounts.json`, is written
 * atomically through `writeState` (0600 best effort) and never contains a token.
 *
 * Migrated verbatim from lib/pool.js (v0.5.1) — behavior unchanged, types added.
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { CODES, messageFor } from './errors.js'
import { readState, stateDir, withStateLock, writeState } from './state-store.js'
import { isRecord } from './util.js'

export const POOL_POLICY_FILE = 'pool-policy.json'

/** 30 min: a rejected login needs a human, not a retry. */
export const DEFAULT_BENCH_AUTH_MS = 30 * 60 * 1000
/** 30 min: an empty wallet refills on a schedule we cannot see. */
export const DEFAULT_BENCH_QUOTA_MS = 30 * 60 * 1000
/** 5 min: a 429 is usually transient, and the limiter already backs off locally. */
export const DEFAULT_BENCH_RATE_LIMIT_MS = 5 * 60 * 1000

export const DEFAULT_POLICY = Object.freeze({
  /**
   * v1.22: off by default.
   *
   * Switching accounts on a failure looks like resilience and behaves like amplification. The
   * cloud endpoint's risk control (403 / 4100404) is decided per machine, not per account — our
   * probes in r54 hit all eight accounts from one host inside one minute — so rotation cannot
   * find a clean account, it only multiplies the request rate that got the machine flagged.
   * A block also arrives as a plain failure with no retry hint, which makes "try the next
   * account" the most tempting and the most damaging response.
   *
   * `switchableOn()` already refuses to rotate on RISK_BLOCKED; this changes the default for
   * the remaining reasons (AUTH / QUOTA / rate limit). Users who deliberately want failover
   * still have the switch on the cloud page, and it is one click, not a config edit.
   *
   * Note this is the *stored* default. `config.autoSwitch` in `config.ts` stays true on
   * purpose: `adapter.poolPolicy()` computes `stored.autoSwitch && flags.autoSwitch !== false`,
   * so config can only narrow the switch, never widen it. A false config default would make
   * the UI switch a no-op.
   */
  autoSwitch: false,
  switchOnAuth: true,
  switchOnQuota: true,
  switchOnRateLimit: true,
  maxSwitchesPerCall: 2,
  benchAuthMs: DEFAULT_BENCH_AUTH_MS,
  benchQuotaMs: DEFAULT_BENCH_QUOTA_MS,
  benchRateLimitMs: DEFAULT_BENCH_RATE_LIMIT_MS,
})

/** Mutable structural shape of the frozen defaults (the frozen object keeps literal types). */
interface PoolPolicy {
  autoSwitch: boolean
  switchOnAuth: boolean
  switchOnQuota: boolean
  switchOnRateLimit: boolean
  maxSwitchesPerCall: number
  benchAuthMs: number
  benchQuotaMs: number
  benchRateLimitMs: number
}
type BooleanKey = 'autoSwitch' | 'switchOnAuth' | 'switchOnQuota' | 'switchOnRateLimit'
type BenchKey = 'benchAuthMs' | 'benchQuotaMs' | 'benchRateLimitMs'
type NumberKey = BenchKey | 'maxSwitchesPerCall'

const BOOLEAN_KEYS: readonly BooleanKey[] = ['autoSwitch', 'switchOnAuth', 'switchOnQuota', 'switchOnRateLimit']
const NUMBER_KEYS: readonly NumberKey[] = ['maxSwitchesPerCall', 'benchAuthMs', 'benchQuotaMs', 'benchRateLimitMs']
const BENCH_KEYS: readonly BenchKey[] = ['benchAuthMs', 'benchQuotaMs', 'benchRateLimitMs']

/** The only state-store surface this module needs; mirrors `stateDir`'s real shape. */
interface PolicyOptions {
  home?: string
  env?: NodeJS.ProcessEnv
}

type LoadedPolicy = PoolPolicy & { file: string }

/** Local guard for dynamic JSON state; keeps the truthy-object test of the baseline. */
/** @param home @param env */
export function policyPath(home: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const options = { home, env }
  return join(stateDir(options), POOL_POLICY_FILE)
}

/**
 * Clamp one raw value. Unknown keys are dropped, so a hand-edited file cannot inject
 * fields the adapter would later trust.
 */
export function normalizePolicy(raw: Record<string, unknown> = {}): PoolPolicy {
  const out: PoolPolicy = { ...DEFAULT_POLICY }
  if (!raw || typeof raw !== 'object') return out
  for (const key of BOOLEAN_KEYS) {
    const value = raw[key]
    if (typeof value === 'boolean') out[key] = value
  }
  const limit = Number(raw.maxSwitchesPerCall)
  if (Number.isFinite(limit)) out.maxSwitchesPerCall = Math.min(5, Math.max(0, Math.trunc(limit)))
  for (const key of BENCH_KEYS) {
    const value = Number(raw[key])
    if (Number.isFinite(value)) out[key] = Math.min(24 * 60 * 60 * 1000, Math.max(0, Math.trunc(value)))
  }
  return out
}

/**
 * Stored policy merged over the defaults. A corrupt file degrades to defaults instead of
 * failing a turn: the pool must never be the reason a call cannot run.
 */
export function readPolicy({ home, env = process.env }: PolicyOptions = {}): LoadedPolicy {
  const file = policyPath(home, env)
  let stored: unknown = null
  try {
    stored = readState(file, null)
  } catch {
    // A corrupt policy file must not block a turn: the pool falls back to the shipped
    // defaults and the console reports the file so a human can delete it.
    stored = null
  }
  return { ...normalizePolicy((stored as Record<string, unknown> | null) ?? {}), file }
}

/**
 * Persist a partial policy and return the merged result. Values are clamped first; a key
 * that is not part of the schema is ignored rather than written.
 */
/**
 * How long a policy save waits for another writer.
 *
 * This is a user pressing "save", so it can afford to wait longer than the retry-path files, but
 * not forever: a lock left behind by a killed process must not hang the button.
 */
const POLICY_LOCK_TIMEOUT_MS = 4_000

/**
 * Merge a patch into the stored policy and write it back.
 *
 * v1.24.19: the read-modify-write below is now serialised across processes. Without the lock two
 * DSH windows (or a window and the CLI) each read the old document and each write their own
 * merge, so the second silently reverts the first — and both report success. The window for it is
 * small, which is exactly why it would never be reported as a bug: the panel just shows a switch
 * flipped back.
 *
 * The whole read-merge-write happens inside the lock, not just the write: a merge computed from a
 * document read before the lock is the same lost update with extra steps.
 */
export async function writePolicy({ home, env = process.env }: PolicyOptions = {}, patch: Record<string, unknown> = {}): Promise<LoadedPolicy> {
  const file = policyPath(home, env)
  // The state directory may not exist yet on a fresh profile; the lock and the write both assume it.
  mkdirSync(dirname(file), { recursive: true })
  await withStateLock(
    `${file}.lock`,
    async () => {
      const before = readPolicy({ home, env })
      const merged = normalizePolicy({ ...before, ...patch })
      await writeState(before.file, { ...merged, updatedAt: new Date().toISOString() })
    },
    { timeoutMs: POLICY_LOCK_TIMEOUT_MS },
  )
  return readPolicy({ home, env })
}

export function switchableOn(code: string, policy: PoolPolicy): boolean {
  if (!policy.autoSwitch) return false
  if (code === CODES.AUTH) return policy.switchOnAuth === true
  if (code === CODES.QUOTA) return policy.switchOnQuota === true
  if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.switchOnRateLimit === true
  // v1.21: a risk block is provider-wide and is *caused* by the rotation pattern itself
  // (several accounts from one machine in one second), so this never rotates regardless of the
  // three switches. Retrying on another account makes the next block more certain, and each
  // attempt costs a full round trip. The host's retry backoff handles the delay instead.
  if (code === CODES.RISK_BLOCKED) return false
  return false
}

/** How long the account that produced `code` sits out. */
export function benchMsFor(code: string, policy: PoolPolicy): number {
  if (code === CODES.QUOTA) return policy.benchQuotaMs
  if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.benchRateLimitMs
  // Never the 30-minute auth bench: the account is healthy, the provider is refusing us.
  if (code === CODES.RISK_BLOCKED) return policy.benchRateLimitMs
  return policy.benchAuthMs
}

/** The eight account fields the console is allowed to see; token fields are never emitted. */
interface AccountRow {
  id?: string
  label?: string
  active?: unknown
  benchedUntil?: unknown
  lastError?: unknown
  lastOkAt?: unknown
  wallet?: unknown
  [k: string]: unknown
}

/**
 * Why an account is or is not a candidate, in the order the UI should show it.
 * Kept separate from `AccountStore.pickNext` so the console can explain an empty pool.
 */
export function describeCandidates(accounts: AccountRow[], now: number) {
  return accounts.map((account) => {
    const benchedUntil = Number(account.benchedUntil || 0)
    const benched = benchedUntil > now
    const lastError = isRecord(account.lastError) ? account.lastError : null
    return {
      id: account.id,
      label: account.label,
      active: account.active === true,
      benched,
      benchedUntil: benched ? benchedUntil : null,
      benchedReason: benched ? (lastError?.code ?? null) : null,
      lastOkAt: account.lastOkAt ?? null,
      // The stored message is gateway text. The accounts view rebuilds it from our code table
      // (`web-routes-views.ts`); the pool view used to echo it. Same rule everywhere: send the
      // code, and a message we generated ourselves.
      lastError: lastError
        ? { code: lastError.code ?? 'MARVIS_UNKNOWN', message: messageFor(String(lastError.code ?? 'MARVIS_UNKNOWN')), at: lastError.at ?? null }
        : null,
      wallet: account.wallet ?? null,
    }
  })
}

/** The policy shape the config validator accepts (kept next to the defaults). */
export const POLICY_SCHEMA = Object.freeze({
  autoSwitch: 'boolean',
  switchOnAuth: 'boolean',
  switchOnQuota: 'boolean',
  switchOnRateLimit: 'boolean',
  maxSwitchesPerCall: 'integer 0..5',
  benchAuthMs: 'integer 0..86400000',
  benchQuotaMs: 'integer 0..86400000',
  benchRateLimitMs: 'integer 0..86400000',
})
