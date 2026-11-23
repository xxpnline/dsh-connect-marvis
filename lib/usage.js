/**
 * Usage accounting (P3): gateway `token.usage_logs` normalization, per-turn budget
 * bookkeeping and the 7-day summary used by `stats` / `daily` / `doctor`.
 *
 * Money rule (PLAN §2.9): a turn costs `input + cacheRead + output`. Cached input is
 * counted on purpose — it is still prompt the user paid for, and dropping it would make
 * the daily budget under-count long conversations.
 *
 * Locking rule (PLAN §2.9): `recordTurnUsage` and the budget gate both go through the
 * SAME `usage.json.lock`. Two independent locks would let two concurrent turns each read
 * a stale budget and overshoot the daily limit.
 *
 * The state file is `<stateDir>/usage.json` and follows PLAN §2.2:
 * `{version, updatedAt, days:{YYYY-MM-DD:{input,output,cached,total,byAgentTag,source}},
 *   lastWallet, walletBaseline, budget:{date,usedTokens}}`.
 */
import { readState, STATE_DEFAULTS, stateDir, updateState, withStateLock, writeState } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { Gateway } from './gateway.js'
import { summarizeWallet } from './wallet.js'

export const USAGE_FILE = 'usage.json'

/** @param {number} now */
export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Empty usage state. Kept separate from `STATE_DEFAULTS.usage` so callers can build a
 * fixture without importing the store.
 */
export function emptyUsageState() {
  return {
    version: 1,
    updatedAt: 0,
    days: {},
    lastWallet: null,
    walletBaseline: null,
    budget: { date: '', usedTokens: 0 },
  }
}

/** @param {{home?: string, config: any, env?: Record<string, string|undefined>}} options */
export function usagePath({ home, config, env = process.env } = /** @type {any} */ ({})) {
  const dir = config?.stateDir || stateDir({ home, env })
  return `${dir}/${USAGE_FILE}`
}

function num(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function dayEntry(date, source = 'usage_logs') {
  return { input: 0, output: 0, cached: 0, total: 0, byAgentTag: {}, source, date }
}

function extractItems(raw) {
  if (Array.isArray(raw)) return raw
  if (!raw || typeof raw !== 'object') return []
  for (const key of ['items', 'logs', 'list', 'days', 'data']) {
    if (Array.isArray(raw[key])) return raw[key]
  }
  return []
}

/**
 * Normalize the gateway's sparse, string-typed usage items.
 *
 * Real shape (measured 2026-11-23, `scripts/fixtures/usage-logs.json`):
 * 20 items, only 6 dates, every value a string:
 * `{agent_tag,input_tokens,log_date,output_tokens,total_tokens}`.
 * Tolerates the wrapper arrays PLAN §2.9 lists (`items|logs|list|days|data`) and both
 * snake_case and camelCase fields.
 *
 * @param {any} raw
 * @param {{now?: number}} [options]
 */
export function normalizeUsageLogs(raw, { now = Date.now() } = {}) {
  const days = {}
  for (const item of extractItems(raw)) {
    if (!item || typeof item !== 'object') continue
    const date = String(item.log_date ?? item.date ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const input = num(item.input_tokens ?? item.inputTokens ?? item.input)
    const output = num(item.output_tokens ?? item.outputTokens ?? item.output)
    const cached = num(item.cached_tokens ?? item.cachedTokens ?? item.cached)
    const total = num(item.total_tokens ?? item.totalTokens ?? item.total) || input + output
    const tag = String(item.agent_tag ?? item.agentTag ?? 'default') || 'default'
    const entry = (days[date] ??= dayEntry(date))
    entry.input += input
    entry.output += output
    entry.cached += cached
    entry.total += total
    entry.byAgentTag[tag] = (entry.byAgentTag[tag] ?? 0) + total
  }
  return { version: 1, updatedAt: new Date(now).toISOString(), days }
}

/**
 * Ask the gateway for `token.usage_logs`. The request takes `{}` — measured on
 * 2026-11-23: `{}` succeeds, other payloads are rejected.
 *
 * @param {{host?: string, port?: number, token: string, timeoutMs?: number, gatewayFactory?: any}} options
 */
export async function fetchUsageLogs({ host = '127.0.0.1', port = 10123, token, timeoutMs = 10000, gatewayFactory } = /** @type {any} */ ({})) {
  if (!token) throw new MarvisError(CODES.AUTH, { detail: 'no gateway token' })
  const factory = gatewayFactory ?? ((options) => new Gateway(options))
  const gateway = factory({ host, port, token, connectTimeoutMs: timeoutMs })
  try {
    await gateway.connect()
    const response = await gateway.request('token.usage_logs', {}, { timeoutMs })
    // `Gateway.request` resolves `{ack, payload}` where `ack` is the `data` object and
    // `payload` is its inner `data` field (`{items,total}` for this route).
    const payload = response?.payload ?? response?.ack?.data ?? {}
    return { raw: payload, items: extractItems(payload).length, ...normalizeUsageLogs(payload) }
  } finally {
    await gateway.close?.()
  }
}

/** @param {any} state */
function ensureUsageState(state) {
  const base = emptyUsageState()
  if (!state || typeof state !== 'object') return base
  return {
    version: 1,
    updatedAt: state.updatedAt ?? 0,
    days: state.days && typeof state.days === 'object' ? state.days : base.days,
    lastWallet: state.lastWallet ?? null,
    walletBaseline: state.walletBaseline ?? null,
    budget: state.budget && typeof state.budget === 'object' ? state.budget : base.budget,
  }
}

/**
 * Add one finished turn to `usage.json` and to today's budget, under the usage lock.
 *
 * @param {{file: string, tokens?: any, accountId?: string, now?: number}} options
 */
export async function recordTurnUsage({ file, tokens = {}, accountId, now = Date.now() }) {
  const input = num(tokens.input ?? tokens.inputTokens)
  const cached = num(tokens.cacheRead ?? tokens.cacheReadTokens)
  const output = num(tokens.output ?? tokens.outputTokens)
  const cost = input + cached + output
  const date = dayKey(now)
  await updateState(
    file,
    emptyUsageState(),
    (state) => {
      const next = ensureUsageState(state)
      const entry = (next.days[date] ??= dayEntry(date, 'local'))
      entry.input += input
      entry.cached += cached
      entry.output += output
      entry.total += cost
      if (accountId) entry.accountId = accountId
      if (next.budget.date !== date) {
        next.budget = { date, usedTokens: 0 }
      }
      next.budget.usedTokens = num(next.budget.usedTokens) + cost
      next.updatedAt = new Date(now).toISOString()
      return next
    },
    { lockPath: `${file}.lock` },
  )
  return { date, cost, input, cached, output }
}

/**
 * Pure daily-budget decision (PLAN §2.9 signature).
 *
 * `budgetFailClosed === false` turns "limit reached" into a warning instead of a hard
 * failure; that is the optimistic mode an operator can opt into knowingly.
 *
 * @param {{state: any, config: any, now?: number}} options
 */
export function checkBudget({ state, config, now = Date.now() }) {
  const limit = num(config?.budgetDailyTokens)
  if (config?.budgetEnabled === false) {
    return { ok: true, skipped: true, used: 0, limit, remaining: limit }
  }
  const today = dayKey(now)
  const budget = state?.budget && state.budget.date === today ? state.budget : { date: today, usedTokens: 0 }
  const used = num(budget.usedTokens)
  const remaining = Math.max(0, limit - used)
  if (used >= limit) {
    if (config?.budgetFailClosed === false) {
      return { ok: true, over: true, used, limit, remaining: 0, date: today }
    }
    throw new MarvisError(CODES.BUDGET_EXCEEDED, { detail: `${used}/${limit} tokens (${today})` })
  }
  return { ok: true, used, limit, remaining, date: today }
}

/**
 * Read `usage.json` under the same lock and run the budget gate. The lock is held only
 * for the read, which is enough because every writer goes through the same lock file.
 *
 * @param {{home?: string, config: any, env?: Record<string, string|undefined>, now?: number}} options
 */
export async function checkBudgetFile({ home, config, env = process.env, now = Date.now() }) {
  const file = usagePath({ home, config, env })
  let state
  await withStateLock(`${file}.lock`, () => {
    state = readState(file, emptyUsageState())
  })
  return checkBudget({ state: ensureUsageState(state), config, now })
}

/**
 * 7-day (default) summary for `stats`. Sparse dates are expected: the gateway only
 * returns days that have usage, so `days` is a windowed view, not a dense calendar.
 *
 * `estimatedDaysLeft` is `avail / max(1, 7-day average)`; with fewer than 2 observed days
 * in the window it returns `null` instead of extrapolating from one day.
 *
 * @param {any} state
 * @param {{days?: number, now?: number, quotaLowPct?: number}} [options]
 */
export function summarizeUsage(state, { days = 7, now = Date.now(), quotaLowPct } = {}) {
  const safe = ensureUsageState(state)
  const span = Math.max(1, Math.floor(Number(days) || 7))
  const todayKeyValue = dayKey(now)
  const start = new Date(Date.parse(`${todayKeyValue}T00:00:00.000Z`) - (span - 1) * 86400000)
    .toISOString()
    .slice(0, 10)

  const rows = []
  const byAgentTag = {}
  let last7 = 0
  let observedDays = 0
  for (const [date, entry] of Object.entries(safe.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    if (date < start || date > todayKeyValue) continue
    const total = num(entry.total)
    rows.push({
      date,
      input: num(entry.input),
      output: num(entry.output),
      cached: num(entry.cached),
      total,
      source: entry.source ?? 'usage_logs',
      byAgentTag: { ...(entry.byAgentTag ?? {}) },
    })
    last7 += total
    if (total > 0) observedDays += 1
    for (const [tag, value] of Object.entries(entry.byAgentTag ?? {})) {
      byAgentTag[tag] = (byAgentTag[tag] ?? 0) + num(value)
    }
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : -1))

  const todayRow = rows.find((row) => row.date === todayKeyValue)
  const wallet = safe.lastWallet ?? null
  const source = rows.some((row) => row.source === 'usage_logs')
    ? 'usage_logs'
    : wallet
      ? 'wallet_delta'
      : 'none'

  // Wallet-delta fallback: only when no gateway usage row exists today.
  let today = todayRow ? todayRow.total : null
  if (today === null && wallet) {
    const baseline = safe.walletBaseline
    if (baseline && baseline.date === todayKeyValue && Number.isFinite(Number(baseline.used))) {
      const delta = num(wallet.used) - num(baseline.used)
      if (Number.isFinite(delta) && delta >= 0) today = delta
    }
  }

  const avg = last7 / span
  const walletSummary = summarizeWallet(
    wallet ? { avail: num(wallet.avail), total: num(wallet.total), used: num(wallet.used) } : null,
    { avgDaily: avg, observedDays, now, quotaLowPct },
  )

  return {
    days: rows,
    today,
    last7,
    byAgentTag,
    observedDays,
    remainingPct: walletSummary.remainingPct,
    estimatedDaysLeft: walletSummary.estimatedDaysLeft,
    lowQuota: walletSummary.lowQuota,
    source,
    window: { days: span, start, end: todayKeyValue },
  }
}

/**
 * Merge freshly fetched gateway logs into the stored state (fetched days win).
 *
 * @param {{home?: string, config: any, env?: Record<string, string|undefined>, normalized: any, now?: number}} options
 */
export async function mergeUsageLogs({ home, config, env = process.env, normalized, now = Date.now() }) {
  const file = usagePath({ home, config, env })
  await updateState(
    file,
    emptyUsageState(),
    (state) => {
      const next = ensureUsageState(state)
      for (const [date, entry] of Object.entries(normalized?.days ?? {})) {
        next.days[date] = { ...dayEntry(date), ...entry, source: 'usage_logs' }
      }
      next.lastSource = 'usage_logs'
      next.updatedAt = new Date(now).toISOString()
      return next
    },
    { lockPath: `${file}.lock` },
  )
  return file
}

/**
 * Remember the wallet and today's starting `used` so the wallet-delta fallback has a
 * baseline. Called by `stats` / `daily` after a successful wallet read.
 *
 * @param {{home?: string, config: any, env?: Record<string, string|undefined>, wallet: any, now?: number}} options
 */
export async function rememberWallet({ home, config, env = process.env, wallet, now = Date.now() }) {
  const file = usagePath({ home, config, env })
  const date = dayKey(now)
  await updateState(
    file,
    emptyUsageState(),
    (state) => {
      const next = ensureUsageState(state)
      next.lastWallet = {
        avail: num(wallet.avail),
        total: num(wallet.total),
        used: num(wallet.used),
        at: now,
      }
      if (!next.walletBaseline || next.walletBaseline.date !== date) {
        next.walletBaseline = { date, used: num(wallet.used) }
      }
      next.updatedAt = new Date(now).toISOString()
      return next
    },
    { lockPath: `${file}.lock` },
  )
  return file
}

/** Read the stored usage file (missing → empty state). @param {{home?: string, config: any, env?: Record<string, string|undefined>}} options */
export function readUsage({ home, config, env = process.env }) {
  return ensureUsageState(readState(usagePath({ home, config, env }), emptyUsageState()))
}

/** Overwrite usage state (tests / repair tooling). */
export function writeUsageFile({ home, config, env = process.env, state }) {
  return writeState(usagePath({ home, config, env }), ensureUsageState(state))
}

export { STATE_DEFAULTS }
