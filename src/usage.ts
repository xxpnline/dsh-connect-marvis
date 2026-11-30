/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Usage accounting (P3): gateway `token.usage_logs` normalization, per-turn budget
 * bookkeeping and the 7-day summary used by `stats` / `daily` / `doctor`.
 *
 * Money rule (PLAN §2.9): a turn costs `input + cacheRead + output`. Cached input is
 * counted on purpose — it is still prompt the user paid for, and dropping it would make
 * the daily budget under-count long conversations. (This accounting rule is deliberately
 * distinct from the stream-map subtraction used to normalize raw gateway readings.)
 *
 * Locking rule (PLAN §2.9): `recordTurnUsage` and the budget gate both go through the
 * SAME `usage.json.lock`. Two independent locks would let two concurrent turns each read
 * a stale budget and overshoot the daily limit.
 *
 * The state file is `<stateDir>/usage.json` and follows PLAN §2.2:
 * `{version, updatedAt, days:{YYYY-MM-DD:{input,output,cached,total,byAgentTag,source}},
 *   lastWallet, walletBaseline, budget:{date,usedTokens}}`.
 *
 * Migrated verbatim from lib/usage.js (v0.5.1) — behavior unchanged, types added.
 */
import { readState, STATE_DEFAULTS, stateDir, updateState, withStateLock, writeState } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { Gateway } from './gateway.js'
import { summarizeWallet } from './wallet.js'
import { isRecord } from './util.js'

export { STATE_DEFAULTS }

export const USAGE_FILE = 'usage.json'

/** Local guard for the dynamic JSON state this module reads and writes. */
/**
 * Stricter guard for the fields this module itself writes.
 *
 * An array passes `isRecord` -- it is an object -- and that is the right answer to "did
 * JSON.parse give me something" but the wrong answer to "is this the field I wrote". Arrays are
 * where the shapes diverge most quietly: `JSON.stringify` drops named keys set on an array, and
 * `Object.entries` turns `[a, b]` into index keys, so a `days` or `budget` that became `[]`
 * survives as a thing that looks present and behaves empty.
 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value)
}

/** The only config fields usage consumes (config's real source is `./config.js`). */
interface UsageConfig {
  stateDir?: string
  budgetDailyTokens?: number
  budgetEnabled?: boolean
  budgetFailClosed?: boolean
}

interface EnvOptions {
  home?: string
  env?: Record<string, string | undefined>
}

interface UsagePathOptions extends EnvOptions {
  config?: UsageConfig
}

/** One per-day aggregate inside `usage.json`. */
interface DayEntry {
  input: number
  output: number
  cached: number
  total: number
  byAgentTag: Record<string, number>
  source: string
  date: string
  accountId?: string
}

interface WalletSnapshot {
  avail: number
  total: number
  used: number
  at: number
}

interface WalletBaseline {
  date: string
  used: number
}

interface BudgetState {
  date: string
  usedTokens: number
}

/** Mutable usage state; `lastSource` is written by mergeUsageLogs only. */
interface UsageState {
  version: number
  updatedAt: number | string
  days: Record<string, DayEntry>
  lastWallet: WalletSnapshot | null
  walletBaseline: WalletBaseline | null
  budget: BudgetState
  lastSource?: string
}

/** Token fields accepted by recordTurnUsage (snake/camel dual spellings). */
interface TokenTriple {
  input?: number
  inputTokens?: number
  cacheRead?: number
  cacheReadTokens?: number
  output?: number
  outputTokens?: number
}

/** Minimal structural surface of a gateway, so injected fakes stay assignable. */
interface UsageGateway {
  connect(): Promise<unknown>
  request(event: string, payload: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<unknown>
  close?: () => void | Promise<void>
}

interface GatewayFactoryOptions {
  host?: string
  port?: number
  token: string
  connectTimeoutMs?: number
}

type GatewayFactory = (options: GatewayFactoryOptions) => UsageGateway

export function dayKey(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * Empty usage state. Kept separate from `STATE_DEFAULTS.usage` so callers can build a
 * fixture without importing the store.
 */
export function emptyUsageState(): UsageState {
  return {
    version: 1,
    updatedAt: 0,
    days: {},
    lastWallet: null,
    walletBaseline: null,
    budget: { date: '', usedTokens: 0 },
  }
}

export function usagePath({ home, config, env = process.env }: UsagePathOptions = {}): string {
  const dir = config?.stateDir || stateDir({ home, env })
  return `${dir}/${USAGE_FILE}`
}

function num(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function dayEntry(date: string, source = 'usage_logs'): DayEntry {
  return { input: 0, output: 0, cached: 0, total: 0, byAgentTag: {}, source, date }
}

function extractItems(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  if (!isRecord(raw)) return []
  for (const key of ['items', 'logs', 'list', 'days', 'data']) {
    if (Array.isArray(raw[key])) return raw[key] as unknown[]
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
 */
export function normalizeUsageLogs(
  raw: unknown,
  { now = Date.now() }: { now?: number } = {},
): { version: number; updatedAt: string; days: Record<string, DayEntry> } {
  const days: Record<string, DayEntry> = {}
  for (const item of extractItems(raw)) {
    if (!isRecord(item)) continue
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

interface FetchUsageLogsOptions {
  host?: string
  port?: number
  token?: string
  timeoutMs?: number
  gatewayFactory?: GatewayFactory
}

/** Narrow `response?.payload ?? response?.ack?.data` without assuming its shape. */
function responsePayload(response: unknown): unknown {
  if (!isRecord(response)) return undefined
  const payload = response.payload
  if (payload !== null && payload !== undefined) return payload
  const ack = response.ack
  if (isRecord(ack)) return ack.data
  return undefined
}

/**
 * Ask the gateway for `token.usage_logs`. The request takes `{}` — measured on
 * 2026-11-23: `{}` succeeds, other payloads are rejected.
 */
export async function fetchUsageLogs({ host = '127.0.0.1', port = 10123, token, timeoutMs = 10000, gatewayFactory }: FetchUsageLogsOptions = {}) {
  if (!token) throw new MarvisError(CODES.AUTH, { detail: 'no gateway token' })
  const factory: GatewayFactory = gatewayFactory ?? ((options) => new Gateway(options))
  const gateway = factory({ host, port, token, connectTimeoutMs: timeoutMs })
  try {
    await gateway.connect()
    const response = await gateway.request('token.usage_logs', {}, { timeoutMs })
    // `Gateway.request` resolves `{ack, payload}` where `ack` is the `data` object and
    // `payload` is its inner `data` field (`{items,total}` for this route).
    const payload = responsePayload(response) ?? {}
    return { raw: payload, items: extractItems(payload).length, ...normalizeUsageLogs(payload) }
  } finally {
    await gateway.close?.()
  }
}

/**
 * Normalise whatever is on disk into the shape this module writes back.
 *
 * A `days` that is present and the wrong shape always refuses here -- writers, reporting readers and
 * the pre-turn gate alike.
 *
 * This started out asymmetric: the gate tolerated a broken day table on the argument that it says
 * nothing about how much of today's budget is spent. That argument was wrong in a way only a
 * combination shows. With `days` tolerated, the gate answered "0 spent"; then `recordTurnUsage`
 * threw on the same file for the same reason, so `budget.usedTokens` never advanced. Three turns in
 * a row reported `used: 0` and the daily cap was silently unenforced -- the one invariant this
 * module exists to keep. Refusing the turn is the only answer that keeps it: a cap that cannot be
 * counted cannot be enforced, so the turn does not run.
 */
function ensureUsageState(state: unknown): UsageState {
  const base = emptyUsageState()
  if (!isPlainRecord(state)) return base
  const badDays = daysShapeError(state)
  if (badDays !== null) throw new MarvisError(CODES.STATE_CORRUPT, { detail: badDays })
  return {
    version: 1,
    updatedAt: (state.updatedAt as number | string | undefined) ?? 0,
    days: isPlainRecord(state.days) ? (state.days as Record<string, DayEntry>) : base.days,
    lastWallet: (state.lastWallet as WalletSnapshot | null | undefined) ?? null,
    walletBaseline: (state.walletBaseline as WalletBaseline | null | undefined) ?? null,
    budget: isPlainRecord(state.budget) ? (state.budget as unknown as BudgetState) : base.budget,
  }
}

interface RecordTurnUsageOptions {
  file: string
  tokens?: TokenTriple
  accountId?: string
  now?: number
  /**
   * Lock deadline. Omitted means the production default (5s), which is the right answer for one
   * finished turn. A caller that batches many concurrent writes into one file — a test proving
   * serialization, for instance — must say so explicitly: otherwise it is asserting either the
   * invariant or the machine's idle-ness, depending on load.
   */
  timeoutMs?: number
}

/**
 * Add one finished turn to `usage.json` and to today's budget, under the usage lock.
 * `cost = input + cached + output` (cached is counted on purpose).
 */
export async function recordTurnUsage({
  file,
  tokens = {},
  accountId,
  now = Date.now(),
  timeoutMs,
}: RecordTurnUsageOptions) {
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
    { lockPath: `${file}.lock`, timeoutMs },
  )
  return { date, cost, input, cached, output }
}

/**
 * Why a usage file cannot be trusted to carry a budget, or null when it can.
 *
 * A missing field is an older file and stays tolerated. A field that is present and the wrong
 * shape is not: reading it as "nothing spent" would un-spend the day, and this is the gate that
 * decides whether a request may run, so that mistake is the expensive one.
 */
function budgetShapeError(state: unknown): string | null {
  if (!isPlainRecord(state)) return null
  const raw = state.budget
  if (raw === undefined) return null
  if (!isPlainRecord(raw)) return 'budget is not an object'
  const badDate = raw.date !== undefined && typeof raw.date !== 'string'
  const badUsed =
    raw.usedTokens !== undefined &&
    (typeof raw.usedTokens !== 'number' || !Number.isFinite(raw.usedTokens))
  if (badDate || badUsed) return 'budget.date/usedTokens have the wrong type'
  return null
}

/**
 * Why a usage file cannot be trusted to carry the day table, or null when it can.
 *
 * Same rule as the budget, different consequence. A broken `days` cannot un-spend anything --
 * the budget is its own field -- so it must not refuse a turn (see `ensureUsageState`). It must
 * not be overwritten either: `recordTurnUsage` writes the whole state back, and an array or a
 * string read as "no days" would be replaced by an empty table on the next finished turn, which
 * is the one thing worse than reporting the damage.
 */
function daysShapeError(state: unknown): string | null {
  if (!isPlainRecord(state)) return null
  const raw = state.days
  if (raw === undefined) return null
  return isPlainRecord(raw) ? null : 'days is not an object'
}

interface BudgetResult {
  ok: boolean
  used: number
  limit: number
  remaining: number
  date?: string
  skipped?: boolean
  over?: boolean
}

interface CheckBudgetOptions {
  state: unknown
  config?: UsageConfig
  now?: number
}

/**
 * Pure daily-budget decision (PLAN §2.9 signature).
 *
 * `budgetFailClosed === false` turns "limit reached" into a warning instead of a hard
 * failure; that is the optimistic mode an operator can opt into knowingly.
 */
export function checkBudget({ state, config, now = Date.now() }: CheckBudgetOptions): BudgetResult {
  const limit = num(config?.budgetDailyTokens)
  if (config?.budgetEnabled === false) {
    return { ok: true, skipped: true, used: 0, limit, remaining: limit }
  }
  const shape = budgetShapeError(state)
  if (shape !== null && config?.budgetFailClosed !== false) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: shape })
  }
  const today = dayKey(now)
  const budget: BudgetState =
    isPlainRecord(state) && isPlainRecord(state.budget) && state.budget.date === today
      ? (state.budget as unknown as BudgetState)
      : { date: today, usedTokens: 0 }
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

interface CheckBudgetFileOptions extends EnvOptions {
  config?: UsageConfig
  now?: number
}

/**
 * Read `usage.json` under the same lock and run the budget gate. The lock is held only
 * for the read, which is enough because every writer goes through the same lock file.
 */
export async function checkBudgetFile({ home, config, env = process.env, now = Date.now() }: CheckBudgetFileOptions): Promise<BudgetResult> {
  const file = usagePath({ home, config, env })
  let state: unknown = undefined
  await withStateLock(`${file}.lock`, () => {
    state = readState(file, emptyUsageState())
  })
  const shape = budgetShapeError(state)
  if (shape !== null && config?.budgetFailClosed !== false) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: shape })
  }
  // A broken `days` refuses here too: the cap cannot be counted when accounting writes fail, and a
  // cap that cannot be counted is not a cap. See `ensureUsageState`.
  return checkBudget({ state: ensureUsageState(state), config, now })
}

interface UsageRow {
  date: string
  input: number
  output: number
  cached: number
  total: number
  source: string
  byAgentTag: Record<string, number>
}

interface SummarizeUsageOptions {
  days?: number
  now?: number
  quotaLowPct?: number
}

interface SummarizeUsageResult {
  days: UsageRow[]
  today: number | null
  last7: number
  byAgentTag: Record<string, number>
  observedDays: number
  remainingPct: number | null
  estimatedDaysLeft: number | null
  lowQuota: boolean
  source: string
  window: { days: number; start: string; end: string }
}

/**
 * 7-day (default) summary for `stats`. Sparse dates are expected: the gateway only
 * returns days that have usage, so `days` is a windowed view, not a dense calendar.
 *
 * `estimatedDaysLeft` is `avail / max(1, 7-day average)`; with fewer than 2 observed days
 * in the window it returns `null` instead of extrapolating from one day.
 */
export function summarizeUsage(state: unknown, { days = 7, now = Date.now(), quotaLowPct }: SummarizeUsageOptions = {}): SummarizeUsageResult {
  const safe = ensureUsageState(state)
  const span = Math.max(1, Math.floor(Number(days) || 7))
  const todayKeyValue = dayKey(now)
  const start = new Date(Date.parse(`${todayKeyValue}T00:00:00.000Z`) - (span - 1) * 86400000)
    .toISOString()
    .slice(0, 10)

  const rows: UsageRow[] = []
  const byAgentTag: Record<string, number> = {}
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

interface MergeUsageLogsOptions extends EnvOptions {
  config?: UsageConfig
  normalized?: { days?: Record<string, DayEntry> }
  now?: number
}

/**
 * Merge freshly fetched gateway logs into the stored state (fetched days win).
 */
export async function mergeUsageLogs({ home, config, env = process.env, normalized, now = Date.now() }: MergeUsageLogsOptions) {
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

interface WalletNumbers {
  avail?: unknown
  total?: unknown
  used?: unknown
}

interface RememberWalletOptions extends EnvOptions {
  config?: UsageConfig
  wallet: WalletNumbers
  now?: number
}

/**
 * Remember the wallet and today's starting `used` so the wallet-delta fallback has a
 * baseline. Called by `stats` / `daily` after a successful wallet read.
 */
export async function rememberWallet({ home, config, env = process.env, wallet, now = Date.now() }: RememberWalletOptions) {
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

interface ReadWriteUsageOptions extends EnvOptions {
  config?: UsageConfig
}

interface UsageWriteResult {
  path: string
  mode: number
  modeBestEffort: boolean
}

/** Read the stored usage file (missing → empty state). */
export function readUsage({ home, config, env = process.env }: ReadWriteUsageOptions) {
  return ensureUsageState(readState(usagePath({ home, config, env }), emptyUsageState()))
}

/** Overwrite usage state (tests / repair tooling). */
export function writeUsageFile({ home, config, env = process.env, state }: ReadWriteUsageOptions & { state: unknown }): UsageWriteResult {
  return writeState(usagePath({ home, config, env }), ensureUsageState(state))
}
