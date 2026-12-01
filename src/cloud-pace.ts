/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Cloud request pacing (v1.24).
 *
 * The gateway path has always gone through `Limiter` (minInterval + jitter + per-minute
 * window + cooldown). The cloud path — the one that actually talks to a third-party endpoint
 * whose risk control is triggered by request density — had none. The audit behind v1.24 found
 * exactly that asymmetry: `grep -rl Limiter src/*.ts` matched `adapter.ts`, `limiter.ts`, and
 * three console modules, but never `cloud-adapter.ts` or `cloud-client.ts`.
 *
 * This module is the cloud path's own gate. It is deliberately *not* `Limiter`:
 *
 *  - `Limiter` is per-account and owns cooldowns/exponential backoff, which is the wrong
 *    hammer here — the endpoint refuses the whole machine, so pacing has to be machine-wide
 *    and shared by every concurrent turn.
 *  - `Limiter` reads and writes `limiter.json` on every admission. This gate sits in front of
 *    a single request and only needs the last send time.
 *
 * One process-wide clock, persisted to `cloud-pace.json` so a restart does not hand the
 * endpoint a fresh burst. Losing the state costs at most one early request, which is why a
 * damaged file is rebuilt rather than fail-closed (same reasoning as `limiter.json` in v1.22).
 *
 * The pure functions own the arithmetic and never touch the filesystem, so tests can assert
 * exact timing with an injected clock.
 */
import { renameSync } from 'node:fs'
import { join } from 'node:path'

import { MarvisError } from './errors.js'
import { readState, stateDir, updateState } from './state-store.js'
import { isRecord } from './util.js'

/** Gap between the start of one cloud request and the start of the next. */
export const CLOUD_MIN_INTERVAL_MS = 2_000

/** Upper bound of the random extra delay added to every gap. */
export const CLOUD_JITTER_MS = 600

/** Rolling one-minute ceiling. Deliberately far below the observed trigger density. */
export const CLOUD_MAX_PER_MINUTE = 12

const MINUTE_MS = 60_000

export interface CloudPaceConfig {
  paceMinIntervalMs?: number
  paceJitterMs?: number
  paceMaxPerMinute?: number
  paceEnabled?: boolean
}

export interface CloudPaceState {
  version: number
  /** When the previous request was admitted. The gap is measured from here. */
  lastSentAt: number
  /** When the next request may start (kept so a restart honours an already-earned wait). */
  nextAllowedAt: number
  /** Start of the current one-minute bucket. */
  minuteStart: number
  /** Requests admitted inside the current bucket. */
  minuteCount: number
}

export type PaceReason = 'ok' | 'interval' | 'rpm' | 'disabled'

export interface PaceDecision {
  ok: boolean
  /** How long the caller must wait before this request may start. */
  waitMs: number
  reason: PaceReason
  /** The jitter drawn for this decision; the caller commits it so the wait matches. */
  jitter: number
}

export const CLOUD_PACE_DEFAULTS: Readonly<Required<CloudPaceConfig>> = Object.freeze({
  paceMinIntervalMs: CLOUD_MIN_INTERVAL_MS,
  paceJitterMs: CLOUD_JITTER_MS,
  paceMaxPerMinute: CLOUD_MAX_PER_MINUTE,
  paceEnabled: true,
})

function numberOr(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(num)))
}

/** Normalise a raw config object into pacing numbers. */
export function normalizePaceConfig(raw: unknown): Required<CloudPaceConfig> {
  const source = isRecord(raw) ? raw : {}
  // `config.ts` spells these `cloudMinIntervalMs` / `cloudJitterMs` / `cloudMaxPerMinute` /
  // `cloudPaceEnabled`; the shorter names exist so a test can build a gate without importing
  // the whole config type. The long name wins when both are present.
  const pick = (short: string, long: string): unknown => (source[long] === undefined ? source[short] : source[long])
  return {
    paceMinIntervalMs: numberOr(pick('paceMinIntervalMs', 'cloudMinIntervalMs'), CLOUD_PACE_DEFAULTS.paceMinIntervalMs, 0, 60_000),
    paceJitterMs: numberOr(pick('paceJitterMs', 'cloudJitterMs'), CLOUD_PACE_DEFAULTS.paceJitterMs, 0, 10_000),
    paceMaxPerMinute: numberOr(pick('paceMaxPerMinute', 'cloudMaxPerMinute'), CLOUD_PACE_DEFAULTS.paceMaxPerMinute, 1, 600),
    // Only an explicit `false` disables pacing; the failure mode of "accidentally off" is a
    // multi-hour block, and the failure mode of "accidentally on" is two seconds of latency.
    paceEnabled: (source.cloudPaceEnabled ?? source.paceEnabled) !== false,
  }
}

/** An empty pace state: never sent, no bucket open. */
export function emptyPaceState(): CloudPaceState {
  return { version: 1, lastSentAt: 0, nextAllowedAt: 0, minuteStart: 0, minuteCount: 0 }
}

/** Read a persisted pace state, treating anything unreadable as "never sent". */
export function normalizePaceState(raw: unknown): CloudPaceState {
  const source = isRecord(raw) ? raw : {}
  return {
    version: 1,
    lastSentAt: Math.max(0, Number(source.lastSentAt) || 0),
    nextAllowedAt: Math.max(0, Number(source.nextAllowedAt) || 0),
    minuteStart: Math.max(0, Number(source.minuteStart) || 0),
    minuteCount: Math.max(0, Math.trunc(Number(source.minuteCount) || 0)),
  }
}

/**
 * Decide whether a cloud request may start now.
 *
 * The window is `nextAllowedAt`, written once per admission by `paceCommit`. Putting the whole
 * wait in one field means the jitter drawn for request N is honoured exactly — recomputing it
 * on every poll would let a caller wait out a big draw and then win a small one.
 *
 * Order matters: the per-minute ceiling is checked before the interval because its wait is
 * derived from the bucket boundary rather than from an estimate.
 */
export function paceDecision(input: {
  state: unknown
  config: Required<CloudPaceConfig>
  now: number
  random?: () => number
}): PaceDecision {
  const state = normalizePaceState(input.state)
  const config = input.config
  if (!config.paceEnabled) return { ok: true, waitMs: 0, reason: 'disabled', jitter: 0 }

  // A bucket stamped in the future cannot be an honest one: either the file predates a
  // wall-clock step backwards (NTP after sleep/hibernate, a restored VM snapshot, a machine
  // dual-booting two timezones) or the file was edited. Treating it as expired costs one
  // early request; trusting it blocks the machine until the clock catches up.
  const bucketExpired = !state.minuteStart || state.minuteStart > input.now || input.now - state.minuteStart >= MINUTE_MS
  const bucketCount = bucketExpired ? 0 : state.minuteCount
  if (bucketCount >= config.paceMaxPerMinute) {
    const waitMs = Math.max(1, state.minuteStart + MINUTE_MS - input.now)
    return { ok: false, waitMs, reason: 'rpm', jitter: 0 }
  }

  // `nextAllowedAt` is 0 only when this machine has never sent (or the file was rebuilt);
  // a gate that refuses the very first request because "0 + interval is in the future" would
  // make a fresh install wait before it could say hello.
  //
  // The wait is also bounded: `paceCommit` can only ever write `now + interval + jitter`, so a
  // deadline beyond that ceiling was written by a clock that has since moved backwards. Sleeping
  // through it would stall the first token of a conversation for hours with no error — and past
  // 2^31-1 ms `setTimeout` fires immediately, turning the wait loop into a state-file spin.
  const honestCeiling = config.paceMinIntervalMs + config.paceJitterMs
  if (state.nextAllowedAt > input.now && state.nextAllowedAt - input.now <= honestCeiling) {
    return { ok: false, waitMs: state.nextAllowedAt - input.now, reason: 'interval', jitter: 0 }
  }

  // `jitterMs + 1` keeps `Math.floor` inside [0, jitterMs] for every random() in [0, 1); the
  // outer min is a guard for an injected random that returns exactly 1.
  const random = input.random ?? Math.random
  const jitter = config.paceJitterMs > 0 ? Math.min(config.paceJitterMs, Math.floor(random() * (config.paceJitterMs + 1))) : 0
  return { ok: true, waitMs: 0, reason: 'ok', jitter }
}

/** Apply one admission to the state. */
export function paceCommit(input: { state: unknown; config: Required<CloudPaceConfig>; now: number; jitter: number }): CloudPaceState {
  const next = normalizePaceState(input.state)
  const bucketExpired = !next.minuteStart || input.now - next.minuteStart >= MINUTE_MS
  next.minuteStart = bucketExpired ? input.now : next.minuteStart
  next.minuteCount = (bucketExpired ? 0 : next.minuteCount) + 1
  next.lastSentAt = input.now
  next.nextAllowedAt = input.now + input.config.paceMinIntervalMs + input.jitter
  return next
}

/** Where the pacing state lives. Mirrors `stateDir` so one setting moves both files. */
export function pacePath(options: { home?: string; env?: NodeJS.ProcessEnv } = {}): string {
  return join(stateDir({ home: options.home, env: options.env }), 'cloud-pace.json')
}

export interface CloudPaceStore {
  path: string
  read(): Promise<CloudPaceState>
  update<T>(mutate: (current: CloudPaceState) => { state: CloudPaceState; result: T }): Promise<{ state: CloudPaceState; result: T }>
}

/**
 * How long the gate stays on its private clock before trying the shared file again.
 *
 * Shorter than a minute so a transient lock (another instance writing) does not cost a whole
 * session of cross-process coordination, long enough that a genuinely read-only state directory
 * costs one retry per half minute rather than one per turn — each retry is a lock attempt with a
 * 750 ms ceiling, and retrying it in front of every request would be slower than the pacing it
 * is trying to enforce.
 */
export const CLOUD_PACE_RECOVER_MS = 30_000

/**
 * Lock budget for the pacing gate's own state file.
 *
 * `withStateLock` defaults to 5 s, which is right for a state file whose contents matter (a
 * lost usage increment is a lost number). Here the contents are a cache of "when did we last
 * speak", and the caller is waiting in front of the first token of a conversation. Waiting 5 s
 * to *maybe* learn that a slot is free is worse than sending one request early, so the gate
 * gives the lock 750 ms and then falls back to process-local pacing.
 */
export const CLOUD_PACE_LOCK_TIMEOUT_MS = 750

/**
 * Read the pace state, rebuilding a damaged file.
 *
 * Same reasoning as `limiter.json` (v1.22): a corrupt pacing file means "we forgot when we
 * last sent", and the safe reading of that is "assume we just sent", not "stay blocked".
 * The unreadable file is moved aside for a post-mortem — `updateState` reads inside its own
 * lock and would throw on the same bytes, so healing has to happen before it.
 */
export async function readPaceState(path: string): Promise<CloudPaceState> {
  try {
    return normalizePaceState(readState(path, emptyPaceState()))
  } catch {
    await quarantine(path)
    return emptyPaceState()
  }
}

/** Move an unreadable state file out of the way, best effort. */
async function quarantine(path: string): Promise<void> {
  try {
    renameSync(path, `${path}.corrupt-${Date.now()}`)
  } catch {
    /* a read-only state dir must still answer with defaults */
  }
}

export function createCloudPaceStore(options: { home?: string; env?: NodeJS.ProcessEnv } = {}): CloudPaceStore {
  const path = pacePath(options)
  return {
    path,
    read: () => readPaceState(path),
    async update<T>(mutate: (current: CloudPaceState) => { state: CloudPaceState; result: T }) {
      // Heal before locking: `updateState` reads inside its own critical section.
      await readPaceState(path)
      let produced: { state: CloudPaceState; result: T } | undefined
      await updateState<CloudPaceState>(
        path,
        emptyPaceState(),
        (current) => {
          produced = mutate(normalizePaceState(current))
          return produced.state
        },
        { timeoutMs: CLOUD_PACE_LOCK_TIMEOUT_MS },
      )
      return produced as { state: CloudPaceState; result: T }
    },
  }
}

export interface CloudPacerOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  config?: CloudPaceConfig
  store?: CloudPaceStore
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
}

/**
 * The gate the adapter awaits before its first byte goes out.
 *
 * One instance per process, created once in `index.ts` and handed to the adapter, so every
 * concurrent turn queues on the same chain: two simultaneous turns cannot both read "the
 * window is free" and fire together.
 */
export class CloudPacer {
  readonly store: CloudPaceStore
  readonly config: Required<CloudPaceConfig>
  readonly clock: () => number
  readonly sleep: (ms: number) => Promise<void>
  readonly random: () => number
  #queue: Promise<void> = Promise.resolve()
  /**
   * Slots handed out but not yet settled.
   *
   * An id is not bookkeeping for its own sake: minting a request takes time (the beacon addon
   * signs it, the client reads a live cookie jar), and until v1.24.2 the gap between requests
   * was measured from the moment a slot was *reserved*, not from the moment bytes actually left.
   * On a slow turn that let two requests reach the endpoint closer together than the interval the
   * gate believed it was enforcing. Settling at send time is what makes our clock agree with the
   * endpoint's.
   */
  #slots = new Set<number>()
  #nextSlotId = 1
  /**
   * In-memory mirror used only when the state file cannot be used.
   *
   * Pacing is an optimisation layered on top of a request that would otherwise succeed, so its
   * own bookkeeping must never be the reason a turn fails. A state directory that is read-only,
   * on a disconnected network drive, or briefly locked by another DSH instance used to surface
   * `MARVIS_STATE_LOCK_TIMEOUT` out of `acquire` and end the conversation. The fallback keeps a
   * process-local clock instead: spacing still holds within this process, and the only thing lost
   * is the cross-restart memory — which costs at most one early request.
   */
  #localAt = 0
  #localNextAllowedAt = 0
  #localMinuteStart = 0
  #localMinuteCount = 0
  #degraded = false
  /** When the gate may try the shared file again. Only meaningful while `#degraded`. */
  #recoverAt = 0

  constructor(options: CloudPacerOptions = {}) {
    this.config = normalizePaceConfig(options.config ?? {})
    this.store = options.store ?? createCloudPaceStore({ home: options.home, env: options.env })
    this.clock = options.clock ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
    this.random = options.random ?? Math.random
  }

  /**
   * Wait until this machine may speak again, then claim the slot.
   *
   * Serialised on `#queue` so N concurrent turns take N evenly spaced slots. A plain promise
   * chain cannot deadlock because every link settles; this caller's rejection is delivered to
   * it while the chain itself is reset to resolved for the next waiter.
   */
  async acquire(signal?: AbortSignal): Promise<number> {
    const run = this.#queue.then(() => this.#waitTurn(signal))
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async #waitTurn(signal?: AbortSignal): Promise<number> {
    for (;;) {
      if (signal?.aborted) throw new PaceAborted()
      const now = this.clock()
      const result = await this.#admit(now)
      if (result.ok) {
        const id = this.#nextSlotId
        this.#nextSlotId += 1
        this.#slots.add(id)
        return id
      }
      await this.#sleepAbortable(result.waitMs, signal)
    }
  }

  /**
   * Claim one slot, preferring the shared file and falling back to this process's own clock.
   *
   * A `MarvisError` here means the state file is unreachable (lock timeout, corrupt directory,
   * read-only drive). Anything else is a programming error and is left to bubble: silently
   * degrading on an unexpected exception would hide a real bug behind "it just got faster".
   */
  async #admit(now: number): Promise<PaceDecision> {
    if (this.#degraded) {
      if (now < this.#recoverAt) return this.#admitLocally(now)
      const recovered = await this.#recover(now)
      if (recovered !== null) return recovered
      this.#recoverAt = now + CLOUD_PACE_RECOVER_MS
      return this.#admitLocally(now)
    }
    try {
      const { result } = await this.store.update((current) => {
        const decision = paceDecision({ state: current, config: this.config, now, random: this.random })
        if (decision.ok) return { state: paceCommit({ state: current, config: this.config, now, jitter: decision.jitter }), result: decision }
        return { state: current, result: decision }
      })
      return result
    } catch (err) {
      if (!(err instanceof MarvisError)) throw err
      this.#degraded = true
      this.#recoverAt = now + CLOUD_PACE_RECOVER_MS
      return this.#admitLocally(now)
    }
  }

  /**
   * Try once to rejoin the shared clock, folding in what this process did while it was alone.
   *
   * Returns null when the file is still unreachable — the caller keeps the private clock and
   * pushes the next attempt out by `CLOUD_PACE_RECOVER_MS`. A non-`MarvisError` is a real bug
   * and is left to bubble, exactly as in `#admit`.
   */
  async #recover(now: number): Promise<PaceDecision | null> {
    try {
      const { result } = await this.store.update((current) => {
        const merged = this.#mergeLocal(current)
        const decision = paceDecision({ state: merged, config: this.config, now, random: this.random })
        if (decision.ok) return { state: paceCommit({ state: merged, config: this.config, now, jitter: decision.jitter }), result: decision }
        return { state: merged, result: decision }
      })
      this.#degraded = false
      this.#localAt = 0
      this.#localNextAllowedAt = 0
      this.#localMinuteStart = 0
      this.#localMinuteCount = 0
      return result
    } catch (err) {
      if (!(err instanceof MarvisError)) throw err
      return null
    }
  }

  /**
   * Fold the private clock into the shared state before rejoining it.
   *
   * Two numbers have to survive the trip. The deadline `nextAllowedAt` keeps the interval this
   * process already promised from collapsing to "free now". The minute bucket matters more: a
   * degraded gate that sent ten requests in the current minute and then re-joined a file that
   * says zero would be allowed twelve more in the same minute — the exact burst the ceiling is
   * there to stop. Over-counting is the safe error here; the bucket rolls over on its own.
   */
  #mergeLocal(current: CloudPaceState): CloudPaceState {
    const merged: CloudPaceState = {
      version: 1,
      lastSentAt: Math.max(current.lastSentAt, this.#localAt),
      nextAllowedAt: Math.max(current.nextAllowedAt, this.#localNextAllowedAt),
      minuteStart: current.minuteStart,
      minuteCount: current.minuteCount,
    }
    if (this.#localMinuteCount > 0) {
      const sameWindow = merged.minuteStart > 0 && Math.abs(this.#localMinuteStart - merged.minuteStart) < MINUTE_MS
      const localIsNewer = merged.minuteStart === 0 || this.#localMinuteStart - merged.minuteStart >= MINUTE_MS
      if (sameWindow) {
        merged.minuteStart = Math.min(merged.minuteStart, this.#localMinuteStart)
        merged.minuteCount += this.#localMinuteCount
      } else if (localIsNewer) {
        merged.minuteStart = this.#localMinuteStart
        merged.minuteCount = this.#localMinuteCount
      }
    }
    return merged
  }

  /**
   * Report that a reserved slot has been used (or abandoned), and push the interval to now.
   *
   * `sent: false` means the request never went out — the reservation is simply dropped and the
   * deadline it already published lapses on its own. `sent: true` re-arms the interval from the
   * moment the bytes left, which is the whole reason this method exists.
   *
   * Never throws. It runs after the request has been minted but before it is sent; failing the
   * turn because a timing nudge could not be persisted would trade a millisecond of precision for
   * a lost answer. A `MarvisError` therefore degrades to the in-process mirror, and anything else
   * is swallowed for the same reason.
   */
  async settle(id: number, sent = true): Promise<boolean> {
    if (!this.#slots.has(id)) return false
    this.#slots.delete(id)
    if (!sent) return true
    try {
      if (this.#degraded) {
        this.#armLocal(this.clock())
        return true
      }
      await this.store.update((current) => {
        const now = this.clock()
        const jitter = Math.trunc(Math.max(0, Math.min(1, this.random())) * this.config.paceJitterMs)
        const nextAllowedAt = Math.max(current.nextAllowedAt, now + this.config.paceMinIntervalMs + jitter)
        return { state: { ...current, lastSentAt: now, nextAllowedAt }, result: null }
      })
    } catch (err) {
      if (err instanceof MarvisError) {
        this.#degraded = true
        this.#armLocal(this.clock())
      }
    }
    return true
  }

  /** Re-arm the in-process mirror; used by both the degraded path and a failed settle. */
  #armLocal(now: number): void {
    this.#localAt = now
    this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, now + this.config.paceMinIntervalMs)
  }

  /** The degraded path: identical arithmetic, private state, never touches the disk. */
  #admitLocally(_ignored: number): PaceDecision {
    // The degraded path re-reads the clock instead of trusting the caller's `now`: the decision
    // that got us here may have spent up to `CLOUD_PACE_LOCK_TIMEOUT_MS` waiting for a lock, and
    // committing a deadline computed from a timestamp that old would let the next caller through
    // immediately — exactly the burst the gate exists to prevent.
    const now = this.clock()
    const state: CloudPaceState = {
      version: 1,
      lastSentAt: this.#localAt,
      nextAllowedAt: this.#localNextAllowedAt,
      minuteStart: this.#localMinuteStart,
      minuteCount: this.#localMinuteCount,
    }
    const decision = paceDecision({ state, config: this.config, now, random: this.random })
    if (!decision.ok) return decision
    const committed = paceCommit({ state, config: this.config, now, jitter: decision.jitter })
    this.#localAt = committed.lastSentAt
    this.#localNextAllowedAt = committed.nextAllowedAt
    this.#localMinuteStart = committed.minuteStart
    this.#localMinuteCount = committed.minuteCount
    return decision
  }

  async #sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return this.sleep(Math.max(0, ms))
    if (signal.aborted) throw new PaceAborted()
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }, Math.max(0, ms))
      const onAbort = () => {
        clearTimeout(timer)
        reject(new PaceAborted())
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** Read the current pacing picture for the console. Never throws. */
  async snapshot(): Promise<{ state: CloudPaceState; config: Required<CloudPaceConfig>; waitMs: number }> {
    let state: CloudPaceState
    try {
      state = await this.store.read()
    } catch {
      // The console asks for this on every diagnostics render; an unreadable state dir must
      // show "we cannot see it" rather than break the whole diagnostics page.
      state = emptyPaceState()
    }
    const now = this.clock()
    const decision = paceDecision({ state, config: this.config, now, random: () => 0 })
    return { state, config: this.config, waitMs: decision.ok ? 0 : decision.waitMs }
  }
}

/** Thrown when the caller cancels while waiting for a slot; mapped to ABORTED by the adapter. */
export class PaceAborted extends Error {
  constructor() {
    super('cloud pacing wait aborted')
    this.name = 'PaceAborted'
  }
}
