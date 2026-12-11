/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Usage accounting (P3): gateway `token.usage_logs` normalization, per-turn budget
 * bookkeeping and the 7-day summary used by `stats` / `daily` / `doctor`.
 *
 * Money rule: the LEDGER records `input + cacheRead + output` — all three are real
 * traffic and the trend chart must not lose the cached mass. The BUDGET gate counts
 * `input + output` only: cache reads are the same prompt re-sent, they cost a fraction of
 * fresh input upstream, and charging them at 1:1 grew the counter to ~97% cache in a long
 * conversation while the wallet had barely moved (v1.17, measured below). A counter that
 * refuses a turn Marvis would have served for pennies is a false limit, not a guard.
 *
 * The two numbers are computed separately and never derived from one another.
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
  /** Which rule wrote `usedTokens`. Absent means a pre-v1.17 file (cache charged at 1:1). */
  rule?: string
  /** Which calendar `date` is on. Absent means UTC (see `BUDGET_BASIS`). */
  basis?: string
}

/** Mutable usage state; `lastSource` is written by mergeUsageLogs only. */
interface UsageState {
  version: number
  updatedAt: number | string
  days: Record<string, DayEntry>
  /**
   * The same turns, bucketed by the local calendar day (v1.24.29). `days` stays UTC because
   * years of history are already keyed that way and re-labelling it would silently move every
   * past day; this map is the one the person actually lives in, so the 今日 card and the daily
   * budget read it first.
   */
  localDays: Record<string, DayEntry>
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
 * The calendar day as this machine's clock reads it (v1.24.29).
 *
 * `dayKey` is UTC, which is the right key for a file nobody looks at and the wrong key for a
 * number labelled 今日. On a UTC+8 machine the two disagree for eight hours a day: at 07:30 local
 * `dayKey` still says yesterday, so the card shows the previous day's total; at 08:00 it drops to
 * near zero even though the user has been working since nine the night before. The ledger day
 * has to be the day the person is living in.
 *
 * `offsetMinutes` is minutes east of UTC and defaults to this machine's own offset at `now`. It is
 * injectable so a test can ask about a fixed zone without controlling the runner's `TZ`.
 */
export function localDayKey(now: number = Date.now(), offsetMinutes?: number): string {
  const offset = Number.isFinite(offsetMinutes) ? Number(offsetMinutes) : -new Date(now).getTimezoneOffset()
  return new Date(now + offset * 60_000).toISOString().slice(0, 10)
}

/**
 * The budget rule this build writes. A stored counter without this marker was written by
 * the old cache-inclusive rule and must be rebuilt once (see `migrateBudget`).
 */
export const BUDGET_RULE = 'input+output'

/**
 * Which calendar the counter's `date` belongs to (v1.24.29). Absent means the counter was
 * stamped with a UTC date; `migrateBudget` rebuilds it once against the local bucket.
 */
export const BUDGET_BASIS = 'local-day'

export interface MigratedBudget {
  date: string
  usedTokens: number
  rule: string
  /** True when the value differs from what the file held — the caller should persist it. */
  changed: boolean
}

/**
 * The today-counter as the current rule would have counted it.
 *
 * A pre-v1.17 file has no `rule` marker and its number includes cache reads. Rebuilding it
 * from `days[today].input + days[today].output` is exact, not an estimate: every turn that
 * ever advanced the counter also wrote its input/output into that day entry. A file whose
 * counter belongs to a different day is simply reset, exactly as `checkBudget` would.
 */
export function migrateBudget(state: unknown, now: number = Date.now()): MigratedBudget {
  const today = localDayKey(now)
  const file = isPlainRecord(state) ? state : {}
  const rawBudget = isPlainRecord(file.budget) ? file.budget : {}
  const rawDays = isPlainRecord(file.days) ? file.days : {}
  const rawLocal = isPlainRecord(file.localDays) ? file.localDays : undefined
  const sameDay = rawBudget.date === today
  const stored = sameDay ? num(rawBudget.usedTokens) : 0
  if (sameDay && rawBudget.rule === BUDGET_RULE && rawBudget.basis === BUDGET_BASIS) {
    return { date: today, usedTokens: stored, rule: BUDGET_RULE, changed: false }
  }
  // Which bucket is exact? The local one. A file written before the split has no entry there,
  // and its UTC bucket for the same date string is the only number available — that bucket
  // covers 08:00 local onwards, which is exactly the part of the day the local one covers too,
  // so using it is an approximation of the same span, not a different day.
  const local = rawLocal?.[today]
  const legacy = rawDays[today]
  const day = isPlainRecord(local) ? local : isPlainRecord(legacy) ? legacy : undefined
  // Without a day entry there is nothing to rebuild from. Keep the stored number and stamp
  // the rule: resetting to zero would hand back budget the user already spent, and a state
  // file written by an older version is exactly the case this migration exists for.
  const rebuilt = day === undefined ? stored : num(day.input) + num(day.output)
  const kept = day === undefined && sameDay
  return {
    date: today,
    usedTokens: rebuilt,
    rule: BUDGET_RULE,
    changed: !sameDay || (!kept && rebuilt !== stored) || rawBudget.rule !== BUDGET_RULE || rawBudget.basis !== BUDGET_BASIS,
  }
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
    localDays: {},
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
    // A file written before v1.24.29 has no `localDays` at all; that is not corruption, it is
    // history. It stays `undefined`-shaped as `{}` and the readers fall back to `days`.
    localDays: isPlainRecord(state.localDays) ? (state.localDays as Record<string, DayEntry>) : {},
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
   * Who spent the tokens, as `provider/model` (e.g. `marvis-cloud/main-auto`).
   *
   * `byAgentTag` used to be filled ONLY by `mergeUsageLogs`, which reads the LOCAL gateway's
   * `token.usage_logs`. On the cloud path that gateway does not exist, so the field the CLI
   * prints and the daily snapshot stores was permanently `{}` — an attribution feature that
   * could never attribute anything (measured: `daily --json` reported `byAgentTag:{}` and
   * `source:"none"`). Recording the real provider and model here gives the field its meaning
   * for the path users actually run.
   */
  attribution?: string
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
 *
 * `cost = input + output` is what the budget gate is charged. `total = input + cached +
 * output` is what the day entry records, so the trend chart keeps seeing the cached mass
 * and the two numbers can no longer be confused for one another.
 */
export async function recordTurnUsage({
  file,
  tokens = {},
  accountId,
  now = Date.now(),
  attribution,
  timeoutMs,
}: RecordTurnUsageOptions) {
  const input = num(tokens.input ?? tokens.inputTokens)
  const cached = num(tokens.cacheRead ?? tokens.cacheReadTokens)
  const output = num(tokens.output ?? tokens.outputTokens)
  // What the gate is charged, and what the ledger records. Kept as two locals on purpose:
  // reusing one for both is exactly the bug v1.17 removes.
  const cost = input + output
  const total = input + cached + output
  const utcDate = dayKey(now)
  const date = localDayKey(now)
  await updateState(
    file,
    emptyUsageState(),
    (state) => {
      const next = ensureUsageState(state)
      const entry = (next.days[utcDate] ??= dayEntry(utcDate, 'local'))
      // The same turn in both calendars: `days` keeps the UTC history that already exists on
      // disk, `localDays` is what the 今日 card and the budget read (v1.24.29).
      //
      // The one moment the local bucket can be missing while today already has a number is the
      // upgrade itself: an older build wrote only UTC, so the card would drop to "what happened
      // since the upgrade" and a configured daily cap would hand back a fresh allowance
      // mid-day. Seeding from the UTC bucket of the *same date string* copies the part both
      // calendars share (08:00 local onwards) — it can under-count the hours before eight, but
      // it cannot import a different day. Outside the upgrade the two buckets are created
      // together, so this branch never fires.
      const seed = date === utcDate && isPlainRecord(next.days[utcDate]) ? next.days[utcDate] : undefined
      const localEntry = (next.localDays[date] ??=
        seed === undefined
          ? dayEntry(date, 'local')
          : { ...seed, date, byAgentTag: { ...(seed.byAgentTag ?? {}) } })
      for (const target of [entry, localEntry]) {
        target.input += input
        target.cached += cached
        target.output += output
        target.total += total
        if (accountId) target.accountId = accountId
        // Attribute the turn to `provider/model` when the caller knows it. `byAgentTag` already
        // existed on every day entry and was always empty on this path; filling it here is what
        // makes the CLI's `usage.byAgentTag` and the daily snapshot mean something. Absent
        // attribution leaves the field untouched (a caller that truly cannot say who ran).
        if (attribution) target.byAgentTag[attribution] = (target.byAgentTag[attribution] ?? 0) + total
      }
      // A day rollover also re-stamps the rule; a counter carried over from the old rule (or
      // from the UTC calendar) must not be incremented on top of — see `migrateBudget`.
      const carried =
        next.budget.date === date && next.budget.rule === BUDGET_RULE && next.budget.basis === BUDGET_BASIS
          ? next.budget
          : undefined
      // Rebuilt, not carried: the local bucket was just incremented with this turn, so its
      // input+output *is* today's counter under the current rule.
      const usedTokens =
        carried !== undefined ? num(carried.usedTokens) + cost : num(localEntry.input) + num(localEntry.output)
      next.budget = { date, usedTokens, rule: BUDGET_RULE, basis: BUDGET_BASIS }
      next.updatedAt = new Date(now).toISOString()
      return next
    },
    { lockPath: `${file}.lock`, timeoutMs },
  )
  return { date, cost, total, input, cached, output }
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
  if (!isPlainRecord(raw)) return 'days is not an object'
  // `localDays` carries the number the budget gate trusts, so a wrong shape here fails closed
  // for the same reason `days` does: reading it as "nothing spent today" would un-spend the day.
  const local = state.localDays
  if (local === undefined) return null
  return isPlainRecord(local) ? null : 'localDays is not an object'
}

interface BudgetResult {
  ok: boolean
  used: number
  limit: number
  remaining: number
  date?: string
  skipped?: boolean
  over?: boolean
  /** v1.18: limit is 0 — nothing local caps the day, the accounts' credits do. */
  unlimited?: boolean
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
  const budget = migrateBudget(state, now)
  const today = budget.date
  const used = budget.usedTokens
  // v1.18: a limit of 0 is "no local ceiling". The pool's credits are the ceiling, and the
  // wallet guard plus account rotation already stop a turn when they run out; a fixed token
  // number here would refuse work while the user still had credit to spend.
  if (!(limit > 0)) {
    return { ok: true, skipped: true, unlimited: true, used, limit: 0, remaining: 0, date: today }
  }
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
  // The shape check runs before the migration on purpose: a malformed budget is evidence of a
  // corrupted file, and repairing it into a clean counter first would turn a fail-closed gate
  // into a silent "nothing spent today".
  const shape = budgetShapeError(state)
  if (shape !== null && config?.budgetFailClosed !== false) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: shape })
  }
  // v1.24.29: since the counter is rebuilt from a day bucket, the bucket's shape decides money
  // too. A `localDays` we cannot read is the same class of evidence as a malformed counter.
  const daysShape = daysShapeError(state)
  if (daysShape !== null && config?.budgetFailClosed !== false) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: daysShape })
  }
  // v1.17 migration: a counter written by the cache-inclusive rule would keep refusing turns
  // for the rest of the day, and a refused turn never reaches the writer that would fix it.
  // Rebuild it under the lock here, then let the ordinary decision run against the new value.
  if (isPlainRecord(state)) {
    // An operator who explicitly opted out of failing closed gets a repaired file instead of a
    // crash: the bucket we could not read is dropped and the counter is rebuilt from what is
    // still readable. The strict path above already refused before reaching this line.
    if (state.localDays !== undefined && !isPlainRecord(state.localDays)) delete state.localDays
    const migrated = migrateBudget(state, now)
    const storedBudget = isPlainRecord(state.budget) ? state.budget : undefined
    const stale =
      storedBudget === undefined ||
      storedBudget.date !== migrated.date ||
      num(storedBudget.usedTokens) !== migrated.usedTokens ||
      storedBudget.rule !== migrated.rule
    if (stale) {
      try {
        await updateState(
          file,
          emptyUsageState(),
          (current) => {
            const next = ensureUsageState(current)
            const value = migrateBudget(next, now)
            next.budget = { date: value.date, usedTokens: value.usedTokens, rule: value.rule }
            next.updatedAt = new Date(now).toISOString()
            return next
          },
          { lockPath: `${file}.lock` },
        )
      } catch {
        // A read-only state dir must not turn the gate into an error: the rebuilt number is
        // already in `migrated` below, and the next writable turn persists it.
      }
      state = { ...state, budget: { date: migrated.date, usedTokens: migrated.usedTokens, rule: migrated.rule } }
    }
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
  // v1.24.29: anchored on the local day and read from the local buckets where they exist.
  // Older days were only ever written as UTC buckets, and they still show — the merge prefers
  // the local entry per date, so no past day is dropped or recounted.
  const todayKeyValue = localDayKey(now)
  const start = new Date(Date.parse(`${todayKeyValue}T00:00:00.000Z`) - (span - 1) * 86400000)
    .toISOString()
    .slice(0, 10)
  const merged: Record<string, DayEntry> = { ...safe.days, ...safe.localDays }

  const rows: UsageRow[] = []
  const byAgentTag: Record<string, number> = {}
  let last7 = 0
  let observedDays = 0
  for (const [date, entry] of Object.entries(merged)) {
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
