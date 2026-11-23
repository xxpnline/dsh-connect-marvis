/**
 * Daily snapshot (`<stateDir>/daily/<YYYY-MM-DD>.json`), PLAN §2.2/§2.9.
 *
 * Idempotent by design: the first `marvis daily` of a date creates the file; every later
 * call that day returns `created:false` and leaves the file (and its mtime) untouched.
 *
 * The snapshot is NOT a sign-in record. Marvis exposes no sign-in/credit-claim API
 * (docs/CHECKIN-REALITY.md), so `checkin.supported` is always false and the reason is
 * spelled out in the payload instead of being silently omitted.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { stateDir, withStateLock, writeState } from './state-store.js'
import { dayKey } from './usage.js'

export const CHECKIN_REASON = 'Marvis has no sign-in API'
export const CHECKIN_EVIDENCE = 'docs/CHECKIN-REALITY.md'

/** @param {{home?: string, config?: any, env?: Record<string,string|undefined>}} options */
export function dailyDir({ home, config, env = process.env } = /** @type {any} */ ({})) {
  const dir = config?.stateDir || stateDir({ home, env })
  return join(dir, 'daily')
}

/**
 * Build the snapshot payload from already-collected data (pure; used by tests).
 *
 * @param {{date?: string, account?: any, wallet?: any, usage?: any, limiter?: any, now?: number}} input
 */
export function buildDailySnapshot({ date, account, wallet, usage, limiter, now = Date.now() } = /** @type {any} */ ({})) {
  const day = date ?? dayKey(now)
  return {
    version: 1,
    date: day,
    generatedAt: new Date(now).toISOString(),
    accountId: account?.id ?? account?.accountId ?? null,
    wallet: {
      avail: Number(wallet?.avail ?? 0),
      total: Number(wallet?.total ?? 0),
      used: Number(wallet?.used ?? 0),
      frozen: Number(wallet?.frozen ?? 0),
    },
    usage: {
      today: usage?.today ?? null,
      last7: usage?.last7 ?? 0,
      byAgentTag: usage?.byAgentTag ?? {},
      source: usage?.source ?? 'none',
    },
    limiter: {
      cooldownUntil: Number(limiter?.cooldownUntil ?? 0),
      consecutiveRateLimits: Number(limiter?.consecutiveRateLimits ?? 0),
    },
    checkin: {
      supported: false,
      reason: CHECKIN_REASON,
      evidence: CHECKIN_EVIDENCE,
    },
  }
}

/**
 * Write today's snapshot exactly once.
 *
 * @param {{home?: string, env?: Record<string,string|undefined>, config?: any, date?: string,
 *   account?: any, wallet?: any, usage?: any, limiter?: any, now?: number}} options
 * @returns {Promise<{created: boolean, path: string, payload?: any}>}
 */
export async function writeDailySnapshot({ home, env = process.env, config, date, account, wallet, usage, limiter, now = Date.now() } = /** @type {any} */ ({})) {
  const day = date ?? dayKey(now)
  const dir = dailyDir({ home, config, env })
  const file = join(dir, `${day}.json`)
  return withStateLock(`${file}.lock`, async () => {
    if (existsSync(file)) return { created: false, path: file }
    mkdirSync(dir, { recursive: true })
    const payload = buildDailySnapshot({ date: day, account, wallet, usage, limiter, now })
    writeState(file, payload)
    return { created: true, path: file, payload }
  })
}
