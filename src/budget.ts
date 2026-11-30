/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Local daily token budget gate (P1 slice of PLAN §2.9).
 *
 * P1 only needs the *read* side: the adapter must refuse a turn before contacting
 * Marvis once `budgetDailyTokens` is spent. Usage accounting (turn/7-day aggregates)
 * lands in P3, which will own `usage.json` writes; keeping the gate here now means the
 * adapter never imports a half-built usage module.
 *
 * Migrated verbatim from lib/budget.js — behavior unchanged, types added.
 * The `cost = input + cached + output` bookkeeping lives in usage.js and is NOT duplicated here.
 */
import { join } from 'node:path'

import { readState, STATE_DEFAULTS, stateDir } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { checkBudget as checkUsageBudget } from './usage.js'

/** The only config fields this read-only gate consumes (real source: ./config.js). */
interface BudgetConfig {
  stateDir?: string
  budgetDailyTokens?: number
  budgetEnabled?: boolean
  budgetFailClosed?: boolean
}

interface EnvOptions {
  home?: string
  env?: Record<string, string | undefined>
}

interface BudgetPathOptions extends EnvOptions {
  config: BudgetConfig
}

interface BudgetOptions extends BudgetPathOptions {
  now?: number
}

interface BudgetState {
  date: string
  usedTokens: number
}

/** Derived from the real state-store default, so the shape cannot drift. */
type UsageStateShape = typeof STATE_DEFAULTS.usage

interface BudgetDecision {
  ok: boolean
  used?: number
  skipped?: boolean
  over?: boolean
  date?: string
  usedTokens: number
  limit: number | undefined
  remaining: number | undefined
  path?: string
}

export function usagePath({ home, config, env = process.env }: BudgetPathOptions): string {
  return join(config.stateDir || stateDir({ home, env }), 'usage.json')
}

export function todayKey(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Read today's budget consumption without throwing on a missing file.
 */
export function readBudget({ home, config, env = process.env, now = Date.now() }: BudgetOptions): {
  path: string
  date: string
  usedTokens: number
  limit: number
  remaining: number
} {
  const file = usagePath({ home, config, env })
  let state: UsageStateShape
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
  // A missing budget field is a usage file written before the budget existed; a budget field of
  // the wrong shape is a file we cannot trust. The difference matters: reading "no budget" out of
  // a malformed field would silently un-spend the whole day, so shape failures fail closed the
  // same way syntax failures do (honouring budgetFailClosed, which is the documented escape).
  let budget: Partial<BudgetState>
  if (state.budget === undefined) {
    budget = {}
  } else if (state.budget === null || typeof state.budget !== 'object' || Array.isArray(state.budget)) {
    if (config.budgetFailClosed !== false) {
      throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${file}: budget is not an object` })
    }
    budget = {}
  } else {
    const raw = state.budget as Partial<BudgetState>
    const badDate = raw.date !== undefined && typeof raw.date !== 'string'
    const badUsed =
      raw.usedTokens !== undefined &&
      (typeof raw.usedTokens !== 'number' || !Number.isFinite(raw.usedTokens))
    if ((badDate || badUsed) && config.budgetFailClosed !== false) {
      throw new MarvisError(CODES.STATE_CORRUPT, {
        detail: `${file}: budget.date/usedTokens have the wrong type`,
      })
    }
    budget = badDate || badUsed ? {} : raw
  }
  const usedTokens = budget.date === date ? Math.max(0, Math.floor(Number(budget.usedTokens) || 0)) : 0
  const limit = Math.max(1, Math.floor(Number(config.budgetDailyTokens) || 1))
  return { path: file, date, usedTokens, limit, remaining: Math.max(0, limit - usedTokens) }
}

/**
 * Fail-closed budget gate. Throws `MARVIS_BUDGET_EXCEEDED` (mapped to DSH `QUOTA`) when
 * today's usage already reached the configured limit.
 */
export function checkBudget(options: BudgetOptions): BudgetDecision {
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
