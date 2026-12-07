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

/**
 * A server's `Retry-After` may legitimately be minutes long, but capping it protects two things:
 * `setTimeout` overflows (and turns the wait loop into a state-file spin) past 2^31-1 ms, and a
 * multi-day silent stall is indistinguishable from a dead provider to the user. Beyond a day a
 * fresh 429 simply re-arms the pause.
 */
const MAX_RATE_LIMIT_MS = 24 * 60 * 60 * 1000
/** Slack for minor clock nudges when validating a persisted 429 deadline against its duration. */
const RATE_LIMIT_SKEW_MS = 60_000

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
  /**
   * Server-authoritative 429 deadline (v1.24.41). Kept separate from `nextAllowedAt` because the
   * latter is bounded by `minInterval + jitter` and deliberately distrusted beyond that ceiling to
   * survive clock rollbacks; a `Retry-After` of tens of seconds is legitimate and must not be
   * thrown away by that guard. Set by `noteRateLimit`, cleared once its deadline has passed.
   */
  rateLimitUntil: number
  /** Clock reading when `rateLimitUntil` was written; anchors its clock-rollback validation. */
  rateLimitSetAt: number
  /** Start of the current one-minute bucket. */
  minuteStart: number
  /** Requests admitted inside the current bucket. */
  minuteCount: number
  /**
   * Admission timestamps inside the trailing minute, oldest first (v1.24.27).
   *
   * `minuteStart`/`minuteCount` above form a *fixed* window: it resets on the wall-clock
   * minute, so the tail of one bucket and the head of the next can each carry the full ceiling.
   * Both are minutes, but the requests inside them are `x` seconds apart, and "twelve a minute"
   * is not what the endpoint counted. This array is the one the ceiling is checked against; the
   * fixed window stays only so a file written by an older build still reads as "busy".
   */
  recent: number[]
}

export type PaceReason = 'ok' | 'interval' | 'rpm' | 'disabled' | 'rate-limit'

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
  return { version: 1, lastSentAt: 0, nextAllowedAt: 0, rateLimitUntil: 0, rateLimitSetAt: 0, minuteStart: 0, minuteCount: 0, recent: [] }
}

/** Read a persisted pace state, treating anything unreadable as "never sent". */
export function normalizePaceState(raw: unknown): CloudPaceState {
  const source = isRecord(raw) ? raw : {}
  return {
    version: 1,
    lastSentAt: Math.max(0, Number(source.lastSentAt) || 0),
    nextAllowedAt: Math.max(0, Number(source.nextAllowedAt) || 0),
    rateLimitUntil: Math.max(0, Number(source.rateLimitUntil) || 0),
    rateLimitSetAt: Math.max(0, Number(source.rateLimitSetAt) || 0),
    minuteStart: Math.max(0, Number(source.minuteStart) || 0),
    minuteCount: Math.max(0, Math.trunc(Number(source.minuteCount) || 0)),
    recent: normalizeRecent(source.recent),
  }
}

/**
 * How many admission timestamps are kept.
 *
 * The ceiling is a few requests a minute; the cap exists so a state file cannot grow without
 * bound if the ceiling is ever configured absurdly high, and so a corrupted array with a million
 * entries cannot make every decision walk it.
 */
const PACER_RECENT_MAX = 300

/**
 * Read the trailing-window bookkeeping, dropping anything that is not a past timestamp.
 *
 * Junk here has to be dropped rather than repaired: a `NaN` in the array would make the
 * comparison `at > windowStart` false (so it disappears harmlessly), but a string would compare
 * lexically and a future stamp would stick to the end of the window forever.
 */
function normalizeRecent(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  for (const entry of raw) {
    const at = Number(entry)
    if (!Number.isFinite(at) || at <= 0) continue
    out.push(at)
  }
  out.sort((a, b) => a - b)
  return out.length > PACER_RECENT_MAX ? out.slice(out.length - PACER_RECENT_MAX) : out
}

/**
 * Union two sets of admission times, keeping one copy of anything both sides saw.
 *
 * A restart that re-joined the shared clock mid-window would otherwise double-count its own
 * admissions (they are in the file *and* in the private mirror) and throttle a machine that had
 * nothing to apologise for.
 */
/**
 * Drop one occurrence of `at`, the last one, leaving any duplicate alone.
 *
 * `lastIndexOf` rather than `filter`: two admissions can share a millisecond when the interval
 * is configured to zero, and refunding one must not refund the other.
 */
function removeOnce(list: readonly number[], at: number): number[] {
  const index = list.lastIndexOf(at)
  if (index < 0) return [...list]
  return [...list.slice(0, index), ...list.slice(index + 1)]
}

function mergeRecent(left: readonly number[], right: readonly number[]): number[] {
  if (right.length === 0) return [...left]
  const seen = new Set<number>()
  for (const at of left) seen.add(at)
  for (const at of right) seen.add(at)
  const out = [...seen].sort((a, b) => a - b)
  return out.length > PACER_RECENT_MAX ? out.slice(out.length - PACER_RECENT_MAX) : out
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

  // A 429's `Retry-After` is a server deadline and outranks our own spacing. It is held in its
  // own field so the interval's `honestCeiling` clock-rollback guard cannot discard a legitimate
  // multi-second wait. `#waitTurn` re-admits after sleeping, so returning only this wait is safe:
  // rpm/interval are re-evaluated once the pause is over.
  const rateLimitWait = trustedRateLimitWait(state, input.now)
  if (rateLimitWait > 0) return { ok: false, waitMs: rateLimitWait, reason: 'rate-limit', jitter: 0 }

  // The ceiling is checked against the requests actually admitted in the last sixty seconds,
  // not against a wall-clock bucket (v1.24.27). With a fixed window, twelve in the last second
  // of one minute and twelve in the first second of the next are both "legal" — 24 requests in
  // two seconds from a gate advertising twelve a minute. The wait is measured from the oldest
  // admission still inside the window, which is exactly when a slot frees up.
  const windowStart = input.now - MINUTE_MS
  const recent = state.recent.filter((at) => at > windowStart && at <= input.now)
  const oldest = recent[0]
  if (oldest !== undefined && recent.length >= config.paceMaxPerMinute) {
    return { ok: false, waitMs: Math.max(1, oldest + MINUTE_MS - input.now), reason: 'rpm', jitter: 0 }
  }

  // A bucket stamped in the future cannot be an honest one: either the file predates a
  // wall-clock step backwards (NTP after sleep/hibernate, a restored VM snapshot, a machine
  // dual-booting two timezones) or the file was edited. Treating it as expired costs one
  // early request; trusting it blocks the machine until the clock catches up.
  //
  // This branch only speaks for files that predate the trailing window. Once `recent` has
  // entries the array above is the whole truth, and honouring a stale bucket as well would keep
  // the machine idle after the window it describes has already elapsed.
  const bucketExpired = !state.minuteStart || state.minuteStart > input.now || input.now - state.minuteStart >= MINUTE_MS
  const bucketCount = bucketExpired ? 0 : state.minuteCount
  if (state.recent.length === 0 && bucketCount >= config.paceMaxPerMinute) {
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

/**
 * How long a persisted 429 deadline still requires, or 0 when it is absent/expired/untrustworthy.
 *
 * A `Retry-After` can legitimately be minutes long, so the interval's `honestCeiling` guard cannot
 * be used here. Instead the recorded duration (`rateLimitUntil - rateLimitSetAt`) bounds the wait:
 * if the clock rolled backwards, `until - now` would be far larger than the duration we actually
 * published, and such a value is discarded rather than slept through. The slack absorbs small
 * clock nudges without re-opening a paused gate a second early.
 */
function trustedRateLimitWait(state: CloudPaceState, now: number): number {
  const until = state.rateLimitUntil
  if (!(until > now)) return 0
  const setAt = state.rateLimitSetAt
  if (!(setAt > 0)) return 0
  const duration = until - setAt
  if (!(duration > 0) || duration > MAX_RATE_LIMIT_MS) return 0
  const wait = until - now
  if (wait > duration + RATE_LIMIT_SKEW_MS) return 0
  return Math.min(wait, MAX_RATE_LIMIT_MS)
}

/** Apply one admission to the state. */
export function paceCommit(input: { state: unknown; config: Required<CloudPaceConfig>; now: number; jitter: number }): CloudPaceState {
  const next = normalizePaceState(input.state)
  // Exactly the test `paceDecision` uses, including the future-stamp case. Testing only
  // `now - start >= MINUTE_MS` made a bucket stamped ahead of the clock read as *live* here while
  // the decision side read it as *expired*: the counter then grew by one per request and never
  // reset, and `minuteStart` stayed stranded in the future. Seen on a real machine at 276 and
  // climbing (a test run had written its epoch into the state file). Cost is one early request
  // the first time; the alternative is a file that lies about the last minute forever.
  const bucketExpired = !next.minuteStart || next.minuteStart > input.now || input.now - next.minuteStart >= MINUTE_MS
  next.minuteStart = bucketExpired ? input.now : next.minuteStart
  next.minuteCount = (bucketExpired ? 0 : next.minuteCount) + 1
  next.lastSentAt = input.now
  next.nextAllowedAt = input.now + input.config.paceMinIntervalMs + input.jitter
  // The gate only commits an admission after `paceDecision` cleared the 429 pause, so any
  // deadline still in the file here has expired. Drop it so a later clock rollback cannot revive
  // an old, long-dead pause from a `rateLimitUntil` that is no longer meaningful.
  if (next.rateLimitUntil > 0 && next.rateLimitUntil <= input.now) {
    next.rateLimitUntil = 0
    next.rateLimitSetAt = 0
  }
  // Pruned on write as well as on read: the file is the only place this survives a restart, and
  // an array that only ever grows would turn every decision into a scan of the whole day.
  const windowStart = input.now - MINUTE_MS
  next.recent = [...next.recent.filter((at) => at > windowStart && at <= input.now), input.now]
  if (next.recent.length > PACER_RECENT_MAX) next.recent = next.recent.slice(next.recent.length - PACER_RECENT_MAX)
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
   * The admission timestamp each outstanding slot owns.
   *
   * Needed because a slot can be handed back unused (v1.24.11), and handing it back has to give
   * the minute back too. Without the timestamp the gate can only forget the reservation, not the
   * quota it consumed.
   */
  #slotAt = new Map<number, number>()
  /** Set by `#admit` for the caller in `#waitTurn`; only ever read on the serialized path. */
  #admittedAt = 0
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
  #localRateLimitUntil = 0
  #localRateLimitSetAt = 0
  #localMinuteStart = 0
  #localMinuteCount = 0
  /** The same trailing window, kept privately while the shared file is unreachable. */
  #localRecent: number[] = []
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
        this.#slotAt.set(id, this.#admittedAt)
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
      let admittedAt = 0
      const { result } = await this.store.update((current) => {
        const decision = paceDecision({ state: current, config: this.config, now, random: this.random })
        if (decision.ok) {
          const next = paceCommit({ state: current, config: this.config, now, jitter: decision.jitter })
          admittedAt = next.recent[next.recent.length - 1] ?? now
          return { state: next, result: decision }
        }
        return { state: current, result: decision }
      })
      this.#admittedAt = admittedAt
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
      this.#localRateLimitUntil = 0
      this.#localRateLimitSetAt = 0
      this.#localMinuteStart = 0
      this.#localMinuteCount = 0
      this.#localRecent = []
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
      rateLimitUntil: Math.max(current.rateLimitUntil, this.#localRateLimitUntil),
      rateLimitSetAt: this.#localRateLimitUntil > current.rateLimitUntil ? this.#localRateLimitSetAt : current.rateLimitSetAt,
      minuteStart: current.minuteStart,
      minuteCount: current.minuteCount,
      recent: mergeRecent(current.recent, this.#localRecent),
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
    if (!sent) {
      const at = this.#slotAt.get(id) ?? 0
      this.#slotAt.delete(id)
      await this.#refundAdmission(at)
      return true
    }
    this.#slotAt.delete(id)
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

  /**
   * A 429 arrived: hold the machine-wide gate until the server's deadline.
   *
   * Without this, a rate limit only slowed DSH's own retry of one turn; every other concurrent
   * turn kept receiving slots at the normal cadence and the machine kept hammering the endpoint
   * that had just asked it to stop. Pushing `nextAllowedAt` makes the next `acquire()` on ANY turn
   * wait, and because DSH retries the whole `stream()` call that wait also covers the retry that
   * follows a 429 — including one aimed at a rotated account (the limit is machine-wide).
   *
   * Never throws: a 429 is already being reported to the user, and a bookkeeping failure here
   * must not replace that error. The degraded mirror is armed with the same deadline so a later
   * `#mergeLocal` cannot collapse it when the shared file becomes reachable again.
   */
  async noteRateLimit(retryAfterMs: number, now?: number): Promise<boolean> {
    if (!Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return false
    const at = now ?? this.clock()
    const duration = Math.min(retryAfterMs, MAX_RATE_LIMIT_MS)
    const deadline = at + duration
    // `nextAllowedAt` stays as an additional nudge for the degraded mirror and older readers, but
    // the authoritative pause is `rateLimitUntil` + its set-at anchor, which `paceDecision`
    // trusts past the interval's honest ceiling.
    if (this.#degraded) {
      this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, deadline)
      this.#localRateLimitUntil = Math.max(this.#localRateLimitUntil, deadline)
      this.#localRateLimitSetAt = Math.max(this.#localRateLimitSetAt, at)
      return true
    }
    try {
      await this.store.update((current) => ({
        state: {
          ...current,
          nextAllowedAt: Math.max(current.nextAllowedAt, deadline),
          rateLimitUntil: Math.max(current.rateLimitUntil, deadline),
          rateLimitSetAt: current.rateLimitUntil >= deadline ? current.rateLimitSetAt : at,
        },
        result: null,
      }))
      return true
    } catch (err) {
      if (err instanceof MarvisError) {
        this.#degraded = true
        this.#recoverAt = at + CLOUD_PACE_RECOVER_MS
        this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, deadline)
        this.#localRateLimitUntil = Math.max(this.#localRateLimitUntil, deadline)
        this.#localRateLimitSetAt = Math.max(this.#localRateLimitSetAt, at)
      }
      return false
    }
  }

  /**
   * Give back the minute a slot consumed, because the request it was reserving never went out.
   *
   * Never throws, for the same reason `settle` does not: it runs on the failure path of a request
   * that is already reporting its own error, and a bookkeeping failure here must not replace it.
   */
  async #refundAdmission(at: number): Promise<void> {
    if (!(at > 0)) return
    if (this.#degraded) {
      this.#localRecent = removeOnce(this.#localRecent, at)
      if (this.#localMinuteCount > 0) this.#localMinuteCount -= 1
      return
    }
    try {
      await this.store.update((current) => ({
        state: {
          ...current,
          recent: removeOnce(current.recent, at),
          minuteCount: Math.max(0, current.minuteCount - 1),
        },
        result: null,
      }))
    } catch (err) {
      if (err instanceof MarvisError) this.#degraded = true
    }
  }

  /** Re-arm the in-process mirror; used by both the degraded path and a failed settle. */
  #armLocal(now: number): void {
    this.#localAt = now
    this.#localNextAllowedAt = Math.max(this.#localNextAllowedAt, now + this.config.paceMinIntervalMs)
    if (this.#localRateLimitUntil > 0 && this.#localRateLimitUntil <= now) {
      this.#localRateLimitUntil = 0
      this.#localRateLimitSetAt = 0
    }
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
      rateLimitUntil: this.#localRateLimitUntil,
      rateLimitSetAt: this.#localRateLimitSetAt,
      minuteStart: this.#localMinuteStart,
      minuteCount: this.#localMinuteCount,
      recent: this.#localRecent,
    }
    const decision = paceDecision({ state, config: this.config, now, random: this.random })
    if (!decision.ok) return decision
    const committed = paceCommit({ state, config: this.config, now, jitter: decision.jitter })
    this.#admittedAt = committed.recent[committed.recent.length - 1] ?? now
    this.#localAt = committed.lastSentAt
    this.#localNextAllowedAt = committed.nextAllowedAt
    this.#localRateLimitUntil = committed.rateLimitUntil
    this.#localRateLimitSetAt = committed.rateLimitSetAt
    this.#localMinuteStart = committed.minuteStart
    this.#localMinuteCount = committed.minuteCount
    this.#localRecent = committed.recent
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
