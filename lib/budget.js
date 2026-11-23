/**
 * Local daily token budget gate (P1 slice of PLAN §2.9).
 *
 * P1 only needs the *read* side: the adapter must refuse a turn before contacting
 * Marvis once `budgetDailyTokens` is spent. Usage accounting (turn/7-day aggregates)
 * lands in P3, which will own `usage.json` writes; keeping the gate here now means the
 * adapter never imports a half-built usage module.
 */

import { join } from 'node:path'

import { readState, STATE_DEFAULTS, stateDir } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { checkBudget as checkUsageBudget } from './usage.js'

/** @param {{home?: string, config: any, env?: Record<string, string|undefined>}} options */
export function usagePath({ home, config, env = process.env }) {
  return join(config.stateDir || stateDir({ home, env }), 'usage.json')
}

/** @param {number} now */
export function todayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Read today's budget consumption without throwing on a missing file.
 *
 * @param {{home?: string, config: any, env?: Record<string, string|undefined>, now?: number}} options
 */
export function readBudget({ home, config, env = process.env, now = Date.now() }) {
  const file = usagePath({ home, config, env })
  let state
  try {
    state = readState(file, STATE_DEFAULTS.usage)
  } catch (err) {
    if (err instanceof MarvisError && err.code === CODES.STATE_CORRUPT && config.budgetFailClosed !== true) {
      state = STATE_DEFAULTS.usage
    } else {
      throw err
    }
  }
  const date = todayKey(now)
  const budget = state && typeof state.budget === 'object' && state.budget ? state.budget : {}
  const usedTokens = budget.date === date ? Math.max(0, Math.floor(Number(budget.usedTokens) || 0)) : 0
  const limit = Math.max(1, Math.floor(Number(config.budgetDailyTokens) || 1))
  return { path: file, date, usedTokens, limit, remaining: Math.max(0, limit - usedTokens) }
}

/**
 * Fail-closed budget gate. Throws `MARVIS_BUDGET_EXCEEDED` (mapped to DSH `QUOTA`) when
 * today's usage already reached the configured limit.
 *
 * @param {{home?: string, config: any, env?: Record<string, string|undefined>, now?: number}} options
 */
export function checkBudget(options) {
  if (options.config.budgetEnabled === false) {
    return { ok: true, skipped: true, date: todayKey(options.now), usedTokens: 0, limit: options.config.budgetDailyTokens, remaining: options.config.budgetDailyTokens }
  }
  const info = readBudget(options)
  // Delegate the decision to the P3 usage module: one place owns the fail-closed logic,
  // so `budgetFailClosed: false` behaves identically for the adapter and for the CLI.
  const decision = checkUsageBudget({
    state: { budget: { date: info.date, usedTokens: info.usedTokens } },
    config: { ...options.config, budgetDailyTokens: info.limit },
    now: options.now ?? Date.now(),
  })
  return { ...decision, path: info.path, usedTokens: info.usedTokens, limit: info.limit }
}
