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
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { CODES } from './errors.js'
import { readState, stateDir, writeState } from './state-store.js'

export const POOL_POLICY_FILE = 'pool-policy.json'

/** 30 min: a rejected login needs a human, not a retry. */
export const DEFAULT_BENCH_AUTH_MS = 30 * 60 * 1000
/** 30 min: an empty wallet refills on a schedule we cannot see. */
export const DEFAULT_BENCH_QUOTA_MS = 30 * 60 * 1000
/** 5 min: a 429 is usually transient, and the limiter already backs off locally. */
export const DEFAULT_BENCH_RATE_LIMIT_MS = 5 * 60 * 1000

export const DEFAULT_POLICY = Object.freeze({
  autoSwitch: true,
  switchOnAuth: true,
  switchOnQuota: true,
  switchOnRateLimit: true,
  maxSwitchesPerCall: 2,
  benchAuthMs: DEFAULT_BENCH_AUTH_MS,
  benchQuotaMs: DEFAULT_BENCH_QUOTA_MS,
  benchRateLimitMs: DEFAULT_BENCH_RATE_LIMIT_MS,
})

const BOOLEAN_KEYS = ['autoSwitch', 'switchOnAuth', 'switchOnQuota', 'switchOnRateLimit']
const NUMBER_KEYS = ['maxSwitchesPerCall', 'benchAuthMs', 'benchQuotaMs', 'benchRateLimitMs']

/** @param {string} home @param {NodeJS.ProcessEnv} [env] */
export function policyPath(home, env = process.env) {
  return join(stateDir({ home, env }), POOL_POLICY_FILE)
}

/**
 * Clamp one raw value. Unknown keys are dropped, so a hand-edited file cannot inject
 * fields the adapter would later trust.
 *
 * @param {Record<string, unknown>} raw
 * @returns {typeof DEFAULT_POLICY}
 */
export function normalizePolicy(raw = {}) {
  const out = { ...DEFAULT_POLICY }
  if (!raw || typeof raw !== 'object') return out
  for (const key of BOOLEAN_KEYS) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  const limit = Number(raw.maxSwitchesPerCall)
  if (Number.isFinite(limit)) out.maxSwitchesPerCall = Math.min(5, Math.max(0, Math.trunc(limit)))
  for (const key of ['benchAuthMs', 'benchQuotaMs', 'benchRateLimitMs']) {
    const value = Number(raw[key])
    if (Number.isFinite(value)) out[key] = Math.min(24 * 60 * 60 * 1000, Math.max(0, Math.trunc(value)))
  }
  return out
}

/**
 * Stored policy merged over the defaults. A corrupt file degrades to defaults instead of
 * failing a turn: the pool must never be the reason a call cannot run.
 *
 * @param {{ home?: string, env?: NodeJS.ProcessEnv }} options
 */
export function readPolicy({ home, env = process.env } = {}) {
  const file = policyPath(home, env)
  let stored = null
  try {
    stored = readState(file, null, { home, env })
  } catch {
    // A corrupt policy file must not block a turn: the pool falls back to the shipped
    // defaults and the console reports the file so a human can delete it.
    stored = null
  }
  return { ...normalizePolicy(stored ?? {}), file }
}

/**
 * Persist a partial policy and return the merged result. Values are clamped first; a key
 * that is not part of the schema is ignored rather than written.
 *
 * @param {{ home?: string, env?: NodeJS.ProcessEnv }} options
 * @param {Record<string, unknown>} patch
 */
export async function writePolicy({ home, env = process.env } = {}, patch = {}) {
  const before = readPolicy({ home, env })
  const merged = normalizePolicy({ ...before, ...patch })
  // The state directory may not exist yet on a fresh profile; writeState assumes its parent.
  mkdirSync(dirname(before.file), { recursive: true })
  await writeState(before.file, { ...merged, updatedAt: new Date().toISOString() }, { home, env })
  return readPolicy({ home, env })
}

/** @param {string} code @param {typeof DEFAULT_POLICY} policy */
export function switchableOn(code, policy) {
  if (!policy.autoSwitch) return false
  if (code === CODES.AUTH) return policy.switchOnAuth === true
  if (code === CODES.QUOTA) return policy.switchOnQuota === true
  if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.switchOnRateLimit === true
  return false
}

/** How long the account that produced `code` sits out. */
export function benchMsFor(code, policy) {
  if (code === CODES.QUOTA) return policy.benchQuotaMs
  if (code === CODES.RATE_LIMITED || code === CODES.COOLDOWN) return policy.benchRateLimitMs
  return policy.benchAuthMs
}

/**
 * Why an account is or is not a candidate, in the order the UI should show it.
 * Kept separate from `AccountStore.pickNext` so the console can explain an empty pool.
 *
 * @param {Array<Record<string, any>>} accounts
 * @param {number} now
 */
export function describeCandidates(accounts, now) {
  return accounts.map((account) => {
    const benchedUntil = Number(account.benchedUntil || 0)
    const benched = benchedUntil > now
    return {
      id: account.id,
      label: account.label,
      active: account.active === true,
      benched,
      benchedUntil: benched ? benchedUntil : null,
      benchedReason: benched ? account.lastError?.code ?? null : null,
      lastOkAt: account.lastOkAt ?? null,
      lastError: account.lastError ?? null,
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
