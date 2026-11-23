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
 * cooldown ladder and the limiter refuses before any `agent.run` frame is sent.
 */

import { join } from 'node:path'

import { readState, STATE_DEFAULTS, stateDir, updateState } from './state-store.js'
import { CODES, MarvisError } from './errors.js'
import { dayKey } from './usage.js'

const MINUTE_MS = 60000
const ACCOUNT_DEFAULT = 'acc_default'

/** @returns {any} */
function emptyAccount() {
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

/** @param {any} state @returns {any} */
function emptyState(state) {
  if (!state || typeof state !== 'object') return { version: 1, updatedAt: 0, accounts: {} }
  return {
    version: 1,
    updatedAt: Number(state.updatedAt) || 0,
    accounts: state.accounts && typeof state.accounts === 'object' ? { ...state.accounts } : {},
  }
}

/** @param {any} state @param {string} accountId */
export function accountEntry(state, accountId = ACCOUNT_DEFAULT) {
  const accounts = state?.accounts && typeof state.accounts === 'object' ? state.accounts : {}
  const entry = accounts[accountId]
  const merged = { ...emptyAccount(), ...(entry && typeof entry === 'object' ? entry : {}) }
  const daily = merged.daily429 && typeof merged.daily429 === 'object' ? merged.daily429 : {}
  merged.daily429 = { date: typeof daily.date === 'string' ? daily.date : '', count: Number(daily.count) || 0 }
  return merged
}

/** @param {any} state @returns {any} */
function cloneState(state) {
  return JSON.parse(JSON.stringify(emptyState(state)))
}

/** @param {any} config */
function stepsOf(config) {
  const steps = Array.isArray(config.cooldownStepsMs) && config.cooldownStepsMs.length ? config.cooldownStepsMs : [60000, 300000, 900000]
  return steps.slice().sort((a, b) => a - b)
}

/** @param {number} failures @param {any} config */
export function backoffFor(failures, config) {
  if (failures <= 0) return 0
  const base = Number(config.backoffBaseMs) > 0 ? Number(config.backoffBaseMs) : 1000
  const max = Number(config.backoffMaxMs) > 0 ? Number(config.backoffMaxMs) : 60000
  const value = base * 2 ** Math.min(failures - 1, 20)
  // PLAN §4.1 L04: 1s,2s,4s,8s,16s,then the cap. When doubling would land at or past
  // half the cap we jump straight to the cap instead of emitting one more mid-step.
  if (value >= max / 2) return max
  return Math.min(value, max)
}

/**
 * Decide whether one request may start now.
 *
 * @param {{state: any, config: any, accountId?: string, now: number, random?: () => number}} input
 * @returns {{ok: boolean, waitMs: number, code: string|null, retryAfterMs: number, reason: string, jitter: number}}
 */
export function admit({ state, config, accountId = ACCOUNT_DEFAULT, now, random = Math.random }) {
  const account = accountEntry(state, accountId)
  const result = { ok: true, waitMs: 0, code: null, retryAfterMs: 0, reason: 'ok', jitter: 0 }
  if (config.limiterEnabled === false) {
    result.reason = 'disabled'
    return result
  }
  if (account.cooldownUntil > now) {
    return { ...result, ok: false, code: CODES.COOLDOWN, retryAfterMs: account.cooldownUntil - now, reason: 'cooldown' }
  }
  const minuteExpired = !account.minuteStart || now - account.minuteStart >= MINUTE_MS
  const minuteCount = minuteExpired ? 0 : account.minuteCount
  if (minuteCount >= config.maxRequestsPerMinute) {
    const retryAfterMs = Math.max(1, account.minuteStart + MINUTE_MS - now)
    return { ...result, ok: false, code: CODES.RATE_LIMITED, retryAfterMs, reason: 'rpm' }
  }
  // `jitterMs + 1` keeps `Math.floor` inside [0, jitterMs] for any random() in [0, 1);
  // the outer Math.min is a cheap guard for a pathological provider returning exactly 1
  // (Math.random never does, but an injected clock/random may).
  const jitter = config.jitterMs > 0
    ? Math.min(config.jitterMs, Math.floor(random() * (config.jitterMs + 1)))
    : 0
  const earliest = Math.max(account.nextAllowedAt || 0, (account.lastRequestAt || 0) + config.minIntervalMs + jitter)
  if (now < earliest) {
    return { ...result, ok: false, waitMs: earliest - now, code: null, reason: 'interval', jitter }
  }
  return { ...result, jitter }
}

/**
 * Mark a successful acquisition in the state (mutates a caller-owned copy).
 *
 * @param {{state: any, config: any, accountId?: string, now: number, jitter?: number}} input
 */
export function commitAdmission({ state, config, accountId = ACCOUNT_DEFAULT, now, jitter = 0 }) {
  const next = emptyState(state)
  const account = accountEntry(next, accountId)
  const minuteExpired = !account.minuteStart || now - account.minuteStart >= MINUTE_MS
  account.minuteStart = minuteExpired ? now : account.minuteStart
  account.minuteCount = (minuteExpired ? 0 : account.minuteCount) + 1
  account.lastRequestAt = now
  account.nextAllowedAt = now + config.minIntervalMs + jitter
  next.accounts[accountId] = account
  next.updatedAt = now
  return next
}

/**
 * Reset the counters after a successful turn.
 *
 * @param {any} state
 * @param {{accountId?: string, now: number}} input
 */
export function recordSuccess(state, { accountId = ACCOUNT_DEFAULT, now }) {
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

/**
 * Record one failed attempt and compute the next backoff / cooldown.
 *
 * @param {any} state
 * @param {{accountId?: string, now: number, error: any, config: any}} input
 * @returns {{state: any, cooldownMs: number}}
 */
export function recordFailure(state, { accountId = ACCOUNT_DEFAULT, now, error, config }) {
  const next = emptyState(state)
  const account = accountEntry(next, accountId)
  const code = error?.code ?? CODES.GATEWAY_ERROR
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
    if (account.consecutiveRateLimits >= config.rateLimitCircuitThreshold) {
      const steps = stepsOf(config)
      const level = account.cooldownLevel || 0
      cooldownMs = steps[Math.min(level, steps.length - 1)]
      account.cooldownLevel = level + 1
      account.cooldownUntil = now + cooldownMs
    }
  }
  const backoff = backoffFor(account.consecutiveFailures, config)
  const retryAfter = Number(error?.retryAfterMs) > 0 ? Number(error.retryAfterMs) : 0
  const delay = Math.max(backoff, retryAfter)
  account.nextAllowedAt = Math.max(account.nextAllowedAt || 0, now + delay)
  next.accounts[accountId] = account
  next.updatedAt = now
  return { state: next, cooldownMs }
}

/**
 * File-backed store used by the adapter/CLI. `update` runs the mutation under the state
 * lock and returns whatever the mutation closure produced.
 *
 * @param {{file?: string, home?: string, config?: any, env?: Record<string, string|undefined>}} [options]
 */
export function createLimiterStore({ file, home, config = {}, env = process.env } = {}) {
  const path = file ?? join(config.stateDir || stateDir({ home, env }), 'limiter.json')
  return {
    path,
    async read() {
      return readState(path, STATE_DEFAULTS.limiter)
    },
    async update(mutate) {
      let produced
      await updateState(path, STATE_DEFAULTS.limiter, (current) => {
        produced = mutate(current)
        return produced.state
      })
      return produced
    },
  }
}

/** @param {number} ms */
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class Limiter {
  /**
   * @param {{config: any, home?: string, accountId?: string, clock?: () => number, sleep?: (ms: number) => Promise<void>, store?: any, random?: () => number}} input
   */
  constructor({ config, home, accountId = ACCOUNT_DEFAULT, clock = Date.now, sleep = defaultSleep, store, random = Math.random }) {
    this.config = config
    this.accountId = accountId
    this.clock = clock
    this.sleep = sleep
    this.random = random
    this.store = store ?? createLimiterStore({ home, config })
    this.active = 0
    this.waiters = []
  }

  /** @param {number} ms @param {AbortSignal|undefined} signal */
  async #sleepAbortable(ms, signal) {
    if (!signal) return this.sleep(ms)
    if (signal.aborted) throw new MarvisError(CODES.ABORTED)
    await new Promise((resolve, reject) => {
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

  /** @param {AbortSignal|undefined} signal */
  async #acquireSlot(signal) {
    if (this.active < this.config.maxConcurrent) {
      this.active += 1
      return
    }
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, onAbort: null }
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

  #releaseSlot() {
    this.active = Math.max(0, this.active - 1)
    const waiter = this.waiters.shift()
    if (waiter) {
      if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
      waiter.resolve()
    }
  }

  /**
   * Wait until a request may start, then reserve the slot.
   *
   * @param {{signal?: AbortSignal}} [options]
   * @returns {Promise<{release: () => void, waitedMs: number}>}
   */
  async acquire({ signal } = {}) {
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
        if (this.clock() - startedAt > this.config.requestTimeoutMs) {
          throw new MarvisError(CODES.TIMEOUT, { detail: 'limiter wait exceeded requestTimeoutMs' })
        }
        await this.#sleepAbortable(Math.max(0, result.waitMs), signal)
      }
    } catch (err) {
      release()
      throw err
    }
  }

  async recordSuccess() {
    const now = this.clock()
    await this.store.update((current) => ({ state: recordSuccess(current, { accountId: this.accountId, now }), result: null }))
  }

  /** @param {any} error */
  async recordFailure(error) {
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

  async reset() {
    const now = this.clock()
    await this.store.update((current) => {
      const next = cloneState(current)
      next.accounts[this.accountId] = emptyAccount()
      next.updatedAt = now
      return { state: next, result: null }
    })
  }
}
