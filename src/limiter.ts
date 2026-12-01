/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Marvis rate limiter (PLAN §2.2 / §2.3, GATE0 v0.2 G0-2).
 *
 * The pure functions (`admit` / `recordSuccess` / `recordFailure`) own the scheduling
 * math and never touch the filesystem or the clock; `Limiter` wires them to a store and
 * to the `maxConcurrent` queue. Clock, sleep, RNG, and store are injectable so the ten
 * unit tests can assert exact timing without flakiness.
 *
 * Rules: cooldown > per-minute window > minimum interval (+ jitter) > concurrency.
 * A 429 with `retryAfter` wins over exponential backoff; repeated 429s escalate the
 * cooldown ladder and the limiter refuses before a single `agent.run` frame is sent.
 *
 * Migrated verbatim from lib/limiter.js (v0.5.1) — behavior unchanged, types added.
 */

import { renameSync } from 'node:fs'
import { join } from 'node:path'

import { readState, STATE_DEFAULTS, stateDir, updateState } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { dayKey } from './usage.js'
import { isRecord } from './util.js'

const MINUTE_MS = 60000
const ACCOUNT_DEFAULT = 'acc_default'

/** Local guard for the dynamic JSON state this module reads. */
/** Only the config fields consumed by this module (config's real source is `./config.js`). */
interface CooldownStepsConfig {
  cooldownStepsMs?: number[]
}

interface BackoffConfig {
  backoffBaseMs?: number
  backoffMaxMs?: number
}

interface AdmitConfig {
  limiterEnabled?: boolean
  maxRequestsPerMinute?: number
  jitterMs?: number
  minIntervalMs?: number
}

interface CommitConfig {
  minIntervalMs?: number
}

interface RecordFailureConfig extends BackoffConfig, CooldownStepsConfig {
  rateLimitCircuitThreshold?: number
}

interface LimiterConfig extends AdmitConfig, CommitConfig, RecordFailureConfig {
  stateDir?: string
  maxConcurrent?: number
  requestTimeoutMs?: number
}

interface Daily429 {
  date: string
  count: number
}

interface AccountRecord {
  nextAllowedAt: number
  minuteStart: number
  minuteCount: number
  consecutiveRateLimits: number
  cooldownUntil: number
  lastErrorCode: string | null
  lastRequestAt: number
  consecutiveFailures: number
  cooldownLevel: number
  daily429: Daily429
}

interface LimiterState {
  version: number
  updatedAt: number
  accounts: Record<string, AccountRecord>
}

function emptyAccount(): AccountRecord {
  return {
    nextAllowedAt: 0,
    minuteStart: 0,
    minuteCount: 0,
    consecutiveRateLimits: 0,
    cooldownUntil: 0,
    lastErrorCode: null,
    lastRequestAt: 0,
    consecutiveFailures: 0,
    cooldownLevel: 0,
    daily429: { date: '', count: 0 },
  }
}

function emptyState(state: unknown): LimiterState {
  if (!isRecord(state)) return { version: 1, updatedAt: 0, accounts: {} }
  const accounts: Record<string, AccountRecord> = isRecord(state.accounts)
    ? ({ ...state.accounts } as Record<string, AccountRecord>)
    : {}
  return {
    version: 1,
    updatedAt: Number(state.updatedAt) || 0,
    accounts,
  }
}

export function accountEntry(state: unknown, accountId: string = ACCOUNT_DEFAULT): AccountRecord {
  const accounts: Record<string, unknown> = isRecord(state) && isRecord(state.accounts) ? state.accounts : {}
  const entry = accounts[accountId]
  const merged: Record<string, unknown> = { ...emptyAccount(), ...(isRecord(entry) ? entry : {}) }
  const daily: Record<string, unknown> = isRecord(merged.daily429) ? merged.daily429 : {}
  merged.daily429 = { date: typeof daily.date === 'string' ? daily.date : '', count: Number(daily.count) || 0 }
  return merged as unknown as AccountRecord
}

function cloneState(state: unknown): LimiterState {
  const value: unknown = JSON.parse(JSON.stringify(emptyState(state)))
  return value as LimiterState
}

function stepsOf(config: CooldownStepsConfig): number[] {
  const steps = Array.isArray(config.cooldownStepsMs) && config.cooldownStepsMs.length
    ? config.cooldownStepsMs
    : [60000, 300000, 900000]
  return steps.slice().sort((a, b) => a - b)
}

export function backoffFor(failures: number, config: BackoffConfig): number {
  if (failures <= 0) return 0
  const base = Number(config.backoffBaseMs) > 0 ? Number(config.backoffBaseMs) : 1000
  const max = Number(config.backoffMaxMs) > 0 ? Number(config.backoffMaxMs) : 60000
  const value = base * 2 ** Math.min(failures - 1, 20)
  // PLAN §4.1 L04: 1s,2s,4s,8s,16s,then the cap. When doubling would land at or past
  // half the cap we jump straight to the cap instead of emitting one more mid-step.
  if (value >= max / 2) return max
  return Math.min(value, max)
}

interface AdmitInput {
  state: unknown
  config: AdmitConfig
  accountId?: string
  now: number
  random?: () => number
}

interface AdmitResult {
  ok: boolean
  waitMs: number
  code: string | null
  retryAfterMs: number
  reason: string
  jitter: number
}

export function admit({ state, config, accountId = ACCOUNT_DEFAULT, now, random = Math.random }: AdmitInput): AdmitResult {
  const account = accountEntry(state, accountId)
  const result: AdmitResult = { ok: true, waitMs: 0, code: null, retryAfterMs: 0, reason: 'ok', jitter: 0 }
  if (config.limiterEnabled === false) {
    result.reason = 'disabled'
    return result
  }
  if (account.cooldownUntil > now) {
    return { ...result, ok: false, code: CODES.COOLDOWN, retryAfterMs: account.cooldownUntil - now, reason: 'cooldown' }
  }
  const minuteExpired = !account.minuteStart || now - account.minuteStart >= MINUTE_MS
  const minuteCount = minuteExpired ? 0 : account.minuteCount
  if (minuteCount >= config.maxRequestsPerMinute!) {
    const retryAfterMs = Math.max(1, account.minuteStart + MINUTE_MS - now)
    return { ...result, ok: false, code: CODES.RATE_LIMITED, retryAfterMs, reason: 'rpm' }
  }
  // `jitterMs + 1` keeps `Math.floor` inside [0, jitterMs] for every random() in [0, 1);
  // the outer Math.min is a cheap guard for a pathological provider returning exactly 1
  // (Math.random never does, but an injected clock/random may).
  const jitter = config.jitterMs! > 0
    ? Math.min(config.jitterMs!, Math.floor(random() * (config.jitterMs! + 1)))
    : 0
  const earliest = Math.max(account.nextAllowedAt || 0, (account.lastRequestAt || 0) + config.minIntervalMs! + jitter)
  if (now < earliest) {
    return { ...result, ok: false, waitMs: earliest - now, code: null, reason: 'interval', jitter }
  }
  return { ...result, jitter }
}

interface CommitInput {
  state: unknown
  config: CommitConfig
  accountId?: string
  now: number
  jitter?: number
}

export function commitAdmission({ state, config, accountId = ACCOUNT_DEFAULT, now, jitter = 0 }: CommitInput): LimiterState {
  const next = emptyState(state)
  const account = accountEntry(next, accountId)
  const minuteExpired = !account.minuteStart || now - account.minuteStart >= MINUTE_MS
  account.minuteStart = minuteExpired ? now : account.minuteStart
  account.minuteCount = (minuteExpired ? 0 : account.minuteCount) + 1
  account.lastRequestAt = now
  account.nextAllowedAt = now + config.minIntervalMs! + jitter
  next.accounts[accountId] = account
  next.updatedAt = now
  return next
}

interface SuccessInput {
  accountId?: string
  now: number
}

export function recordSuccess(state: unknown, { accountId = ACCOUNT_DEFAULT, now }: SuccessInput): LimiterState {
  const next = emptyState(state)
  const account = accountEntry(next, accountId)
  account.consecutiveRateLimits = 0
  account.consecutiveFailures = 0
  account.cooldownLevel = 0
  account.cooldownUntil = 0
  account.lastErrorCode = null
  account.lastRequestAt = now
  next.accounts[accountId] = account
  next.updatedAt = now
  return next
}

interface RecordFailureInput {
  accountId?: string
  now: number
  error: unknown
  config: RecordFailureConfig
}

interface RecordFailureResult {
  state: LimiterState
  cooldownMs: number
}

export function recordFailure(state: unknown, { accountId = ACCOUNT_DEFAULT, now, error, config }: RecordFailureInput): RecordFailureResult {
  const next = emptyState(state)
  const account = accountEntry(next, accountId)
  const errorRecord = isRecord(error) ? error : undefined
  const code = (errorRecord?.code ?? CODES.GATEWAY_ERROR) as string
  account.consecutiveFailures = (account.consecutiveFailures || 0) + 1
  account.lastErrorCode = code
  account.lastRequestAt = now
  let cooldownMs = 0
  if (code === CODES.RATE_LIMITED) {
    account.consecutiveRateLimits = (account.consecutiveRateLimits || 0) + 1
    // Daily 429 counter for the UI. A new day starts from 1; old state without the
    // field reads as 0 (accountEntry normalizes it).
    const day = dayKey(now)
    const daily = account.daily429?.date === day ? account.daily429 : { date: day, count: 0 }
    account.daily429 = { date: day, count: (Number(daily.count) || 0) + 1 }
    if (account.consecutiveRateLimits >= config.rateLimitCircuitThreshold!) {
      const steps = stepsOf(config)
      const level = account.cooldownLevel || 0
      cooldownMs = steps[Math.min(level, steps.length - 1)]!
      account.cooldownLevel = level + 1
      account.cooldownUntil = now + cooldownMs
    }
  }
  const backoff = backoffFor(account.consecutiveFailures, config)
  const retryAfter = Number(errorRecord?.retryAfterMs) > 0 ? Number(errorRecord!.retryAfterMs) : 0
  const delay = Math.max(backoff, retryAfter)
  account.nextAllowedAt = Math.max(account.nextAllowedAt || 0, now + delay)
  next.accounts[accountId] = account
  next.updatedAt = now
  return { state: next, cooldownMs }
}

interface CreateLimiterStoreOptions {
  file?: string
  home?: string
  config?: Pick<LimiterConfig, 'stateDir'>
  env?: Record<string, string | undefined>
}

interface StoreUpdate<T> {
  state: LimiterState
  result: T
}

interface LimiterStore {
  path?: string
  read(): Promise<LimiterState>
  update<T>(mutate: (current: LimiterState) => StoreUpdate<T>): Promise<StoreUpdate<T>>
}

/**
 * Read the limiter state, rebuilding it when the file on disk is unreadable.
 *
 * v1.22. `limiter.json` is a *local* guard: its whole job is to slow this machine down, and
 * losing it costs one burst. Treating a damaged file as fail-closed therefore bought nothing
 * and cost everything — a 10-byte `undefined\n` left behind by an interrupted write made the
 * diagnostics page report `ok:false` forever, because nothing in the read path could ever
 * replace the file: only a successful write would, and the reader that refuses to start never
 * writes.
 *
 * A corrupt limiter file is now moved aside (`.corrupt-<timestamp>`, kept for a post-mortem)
 * and the defaults are returned, so the next `updateState` writes a clean file. The budget
 * gate deliberately does NOT do this: its number is money, and a silent reset there would
 * hand out a fresh allowance. The distinction is "what does losing this cost".
 */
async function readLimiterState(path: string): Promise<LimiterState> {
  try {
    return readState(path, STATE_DEFAULTS.limiter) as unknown as LimiterState
  } catch {
    try {
      // Keep the evidence: a corrupt file is a bug report, and renaming is the only way the
      // next write is allowed to replace it.
      renameSync(path, `${path}.corrupt-${Date.now()}`)
    } catch {
      /* the move is best effort: a read-only state dir must still answer with defaults */
    }
    return JSON.parse(JSON.stringify(STATE_DEFAULTS.limiter)) as LimiterState
  }
}

export function createLimiterStore({ file, home, config = {}, env = process.env }: CreateLimiterStoreOptions = {}): LimiterStore {
  const path = file ?? join(config.stateDir || stateDir({ home, env }), 'limiter.json')
  return {
    path,
    async read() {
      return readLimiterState(path)
    },
    async update<T>(mutate: (current: LimiterState) => StoreUpdate<T>): Promise<StoreUpdate<T>> {
      // Heal before locking: `updateState` reads inside its own critical section and would throw
      // on the same damaged file, so the quarantine has to happen first. A missing file reads as
      // defaults, which is exactly what the update should merge into.
      await readLimiterState(path)
      let produced: StoreUpdate<T> | undefined
      await updateState<LimiterState>(path, STATE_DEFAULTS.limiter, (current) => {
        produced = mutate(current)
        return produced.state
      })
      return produced as StoreUpdate<T>
    },
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface Waiter {
  resolve: (value: void | PromiseLike<void>) => void
  reject: (reason?: unknown) => void
  signal: AbortSignal | undefined
  onAbort: (() => void) | null
}

interface LimiterInput {
  config: LimiterConfig
  home?: string
  accountId?: string
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  store?: LimiterStore
  random?: () => number
}

export class Limiter {
  config: LimiterConfig
  accountId: string
  clock: () => number
  sleep: (ms: number) => Promise<void>
  random: () => number
  store: LimiterStore
  active: number
  waiters: Waiter[]

  constructor({ config, home, accountId = ACCOUNT_DEFAULT, clock = Date.now, sleep = defaultSleep, store, random = Math.random }: LimiterInput) {
    this.config = config
    this.accountId = accountId
    this.clock = clock
    this.sleep = sleep
    this.random = random
    this.store = store ?? createLimiterStore({ home, config })
    this.active = 0
    this.waiters = []
  }

  async #sleepAbortable(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) return this.sleep(ms)
    if (signal.aborted) throw new MarvisError(CODES.ABORTED)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }, Math.max(0, ms))
      const onAbort = () => {
        clearTimeout(timer)
        reject(new MarvisError(CODES.ABORTED))
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  async #acquireSlot(signal: AbortSignal | undefined): Promise<void> {
    if (this.active < this.config.maxConcurrent!) {
      this.active += 1
      return
    }
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal, onAbort: null }
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter)
          if (index >= 0) this.waiters.splice(index, 1)
          reject(new MarvisError(CODES.ABORTED))
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiters.push(waiter)
    })
    this.active += 1
  }

  #releaseSlot(): void {
    this.active = Math.max(0, this.active - 1)
    const waiter = this.waiters.shift()
    if (waiter) {
      if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
      waiter.resolve()
    }
  }

  /**
   * Wait until a request may start, then reserve the slot.
   */
  async acquire({ signal }: { signal?: AbortSignal } = {}): Promise<{ release: () => void; waitedMs: number }> {
    const startedAt = this.clock()
    await this.#acquireSlot(signal)
    let released = false
    const release = () => {
      if (released) return
      released = true
      this.#releaseSlot()
    }
    try {
      for (;;) {
        if (signal?.aborted) throw new MarvisError(CODES.ABORTED)
        const now = this.clock()
        const { result } = await this.store.update((current) => {
          const draft = cloneState(current)
          const decision = admit({ state: draft, config: this.config, accountId: this.accountId, now, random: this.random })
          if (decision.ok) {
            return { state: commitAdmission({ state: draft, config: this.config, accountId: this.accountId, now, jitter: decision.jitter }), result: decision }
          }
          return { state: draft, result: decision }
        })
        if (result.ok) return { release, waitedMs: this.clock() - startedAt }
        if (result.code === CODES.COOLDOWN) {
          throw new MarvisError(CODES.COOLDOWN, { detail: `cooldown ${result.retryAfterMs}ms`, retryAfterMs: result.retryAfterMs })
        }
        if (result.code === CODES.RATE_LIMITED) {
          throw new MarvisError(CODES.RATE_LIMITED, {
            detail: `rate limit ${result.retryAfterMs}ms`,
            retryAfterMs: result.retryAfterMs,
            retryable: true,
          })
        }
        if (this.clock() - startedAt > this.config.requestTimeoutMs!) {
          throw new MarvisError(CODES.TIMEOUT, { detail: 'limiter wait exceeded requestTimeoutMs' })
        }
        await this.#sleepAbortable(Math.max(0, result.waitMs), signal)
      }
    } catch (err) {
      release()
      throw err
    }
  }

  async recordSuccess(): Promise<void> {
    const now = this.clock()
    await this.store.update((current) => ({ state: recordSuccess(current, { accountId: this.accountId, now }), result: null }))
  }

  async recordFailure(error: unknown): Promise<RecordFailureResult> {
    const now = this.clock()
    const { result } = await this.store.update((current) => {
      const outcome = recordFailure(current, { accountId: this.accountId, now, error, config: this.config })
      return { state: outcome.state, result: outcome }
    })
    return result
  }

  async snapshot() {
    const state = await this.store.read()
    const account = accountEntry(state, this.accountId)
    const today = dayKey(this.clock())
    const daily = account.daily429?.date === today ? account.daily429 : { date: today, count: 0 }
    return {
      accountId: this.accountId,
      active: this.active,
      config: {
        limiterEnabled: this.config.limiterEnabled,
        maxConcurrent: this.config.maxConcurrent,
        minIntervalMs: this.config.minIntervalMs,
        jitterMs: this.config.jitterMs,
        maxRequestsPerMinute: this.config.maxRequestsPerMinute,
        backoffBaseMs: this.config.backoffBaseMs,
        backoffMaxMs: this.config.backoffMaxMs,
        rateLimitCircuitThreshold: this.config.rateLimitCircuitThreshold,
        cooldownStepsMs: this.config.cooldownStepsMs,
      },
      account,
      today429: Number(daily.count) || 0,
      today429Date: today,
      storePath: this.store.path ?? null,
    }
  }

  async reset(): Promise<void> {
    const now = this.clock()
    await this.store.update((current) => {
      const next = cloneState(current)
      next.accounts[this.accountId] = emptyAccount()
      next.updatedAt = now
      return { state: next, result: null }
    })
  }
}
