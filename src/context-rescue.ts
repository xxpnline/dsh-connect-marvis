/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Context-overflow rescue: fold history through the HOST's own compaction service.
 *
 * WHY THIS EXISTS (v1.25.0). Once a session's history is larger than the routed model's
 * window, every retry re-sends the same oversized prompt. The host's own overflow recovery
 * cannot always break the cycle: it replays the whole compactable range inside one
 * summarization request on the SAME small-window route, so the rescue request overflows
 * exactly like the request it is trying to rescue. And on a profile where the automatic
 * compaction bundle is disabled (billion-context sets `compaction-basic.auto: false`),
 * the host registers no overflow recovery at all — a provider that only reports the error
 * leaves the session permanently stuck.
 *
 * This module is a structural port of dsh-connect-workbuddy's `context-rescue.ts` (MIT,
 * LaoDing), the measured design that keeps a long session alive on such profiles. It sits
 * on the only seam that observes the overflow while it still holds the session id, and
 * folds history in chunks that each fit. It does not implement summarization itself: it
 * drives the host's `compaction/start … compaction/end` transaction through
 * `compaction.compactRegion`, with a range chosen to fit instead of "everything".
 *
 * Two invariants keep this from becoming a second, competing compaction policy:
 *
 * - It only runs on a CONFIRMED overflow (the adapter's local pre-flight refusal or the
 *   endpoint's 3000100/3000101), never on a size estimate, so a session the host can still
 *   recover on its own is never touched.
 * - It stops as soon as one more fold is unnecessary, leaving the remainder to the host's
 *   own recovery when that exists.
 *
 * The host services are reached through duck-typed views (Gate 0: zero host imports).
 * `tokenMeter`, `compaction` and `agents` are not dependencies of this plugin, and the
 * rescue must be inert — return false, never throw — on a host that has none of them.
 */

/** One token-priced surface node, as `tokenMeter.measure()` reports it. */
export interface RescueSurfaceNode {
  /** Durable sequence number of the surface event. */
  readonly seq: number
  /** Request-pressure tokens for this node's projected message. */
  readonly tokens: number
}

/** The slice of `TokenMeasurement` the rescue reads. */
export interface RescueMeasurement {
  readonly totalTokens: number
  readonly nodes: readonly RescueSurfaceNode[]
}

/** The slice of `Session` the rescue reads. */
export interface RescueSession {
  readonly id?: unknown
  /** Re-derive the LLM history after a fold; absent on a bare test double. */
  deriveMessages?: () => unknown[]
}

/** The slice of `Agent` the rescue hands back to the compaction service. */
export interface RescueAgent {
  readonly session: RescueSession
}

/** The slice of the `tokenMeter` service the rescue reads. */
export interface RescueTokenMeter {
  measure(session: RescueSession): RescueMeasurement
}

/** The slice of the `compaction` service the rescue drives. */
export interface RescueCompaction {
  compactRegion(
    start: number,
    end: number,
    agent: RescueAgent,
    signal?: AbortSignal,
  ): Promise<unknown>
}

/** The slice of the `agents` registry the rescue reads. */
export interface RescueAgents {
  get(id: string): RescueAgent | undefined
}

/** Host services, resolved per attempt because any of them may be absent. */
export interface ContextRescueDeps {
  readonly meter: RescueTokenMeter | undefined
  readonly compaction: RescueCompaction | undefined
  readonly agents: RescueAgents | undefined
  readonly log?: (message: string, error?: unknown) => void
}

export interface ContextRescue {
  /**
   * Fold history until the next request fits the given window.
   *
   * @param sessionId - session whose history should be folded.
   * @param window - context window of the route that just overflowed.
   * @param pressureTokens - the adapter's OWN estimate of the current prompt, when it has
   *   one. The host meter divides every string by 4, so a Chinese-heavy session is
   *   under-counted by ~2x: a fold target derived from the raw window in METER units could
   *   already be satisfied while the real prompt is over the window. When the estimate is
   *   larger than the measurement, the window is scaled into meter units by their ratio,
   *   so "fits the window" means fits in the unit that will actually be billed.
   * @returns whether any history was folded.
   */
  rescue(sessionId: string, window: number, pressureTokens?: number): Promise<boolean>
}

/** Share of the window one fold chunk may consume, leaving room for the prompt. */
export const RESCUE_CHUNK_FRACTION = 0.35

/** Post-fold measurement target: comfortably below the window the route allows. */
export const RESCUE_TARGET_FRACTION = 0.6

/**
 * How many times the adapter may re-enter its rescue loop for one request.
 *
 * v1.27.2: raised from 8 to match {@link FOLD_MAX_ROUNDS}. The two ceilings bound the same work
 * from different sides — the fold loop counts summary chunks, this one counts re-sends — and an
 * outer ceiling BELOW the inner one silently truncates the fold. Measured: a 4.36M-token session
 * folded correctly for 11 rounds and was cut off by this constant while still over the window.
 */
export const RESCUE_MAX_ROUNDS = 24

/** How many times one chunk may shrink its tail edge before giving up. */
export const RESCUE_MAX_SHRINK = 24

/** A single fold is abandoned after this long. */
export const RESCUE_FOLD_TIMEOUT_MS = 180_000

/**
 * The fold target for one rescue, in the measurement's own unit (tokens).
 * Pure so the arithmetic is testable without a host.
 */
export function rescueTargetOf(window: number): number {
  return Math.max(1, Math.floor(window * RESCUE_TARGET_FRACTION))
}

/**
 * Create the rescue bound to a live host.
 *
 * @param resolve - resolves host services at call time (plugin load order decides when
 *   each service exists, so nothing may be captured at construction).
 * @returns the rescue handle the adapter calls on a confirmed overflow.
 */
export function createContextRescue(resolve: () => ContextRescueDeps): ContextRescue {
  // Sessions with a fold in flight. The summarization request issued by the host's
  // compaction transaction re-enters the same adapter, so without this guard an overflow
  // inside that request would start a nested rescue.
  const inflight = new Set<string>()

  return {
    async rescue(sessionId: string, window: number, pressureTokens?: number): Promise<boolean> {
      if (typeof sessionId !== 'string' || sessionId === '') return false
      if (!Number.isFinite(window) || window <= 0) return false
      if (inflight.has(sessionId)) return false
      inflight.add(sessionId)
      try {
        return await foldUntilFits(resolve(), sessionId, window, pressureTokens)
      } catch (error: unknown) {
        resolve().log?.('dsh-connect-marvis: context rescue failed', error)
        return false
      } finally {
        inflight.delete(sessionId)
      }
    },
  }
}

async function foldUntilFits(
  deps: ContextRescueDeps,
  sessionId: string,
  window: number,
  pressureTokens?: number,
): Promise<boolean> {
  const { meter, compaction, agents } = deps
  if (meter === undefined || compaction === undefined || agents === undefined) return false
  const agent = agents.get(sessionId)
  if (agent === undefined) return false

  // Scale the window into METER units when the caller's own estimate is denser than the
  // meter's (Chinese text: ~0.64 token/char real vs 0.25 metered). Derived once from the
  // first measurement; the ratio only ever SHRINKS the effective window, never grows it.
  let effectiveWindow = window
  if (typeof pressureTokens === 'number' && Number.isFinite(pressureTokens) && pressureTokens > 0) {
    const first = meter.measure(agent.session)
    if (first.totalTokens > 0 && pressureTokens > first.totalTokens) {
      effectiveWindow = Math.max(1, Math.floor(window * (first.totalTokens / pressureTokens)))
    }
  }

  const target = rescueTargetOf(effectiveWindow)
  let foldedAny = false
  let previous = Number.POSITIVE_INFINITY
  for (let round = 0; round < RESCUE_MAX_ROUNDS; round += 1) {
    const measurement = meter.measure(agent.session)
    if (measurement.totalTokens <= target) return foldedAny
    // A fold whose summary costs as much as the span it replaced is accepted by the host
    // but shrinks nothing. Once that happens the remaining excess is structural — a single
    // message larger than the window — and repeating the attempt would only burn budget.
    if (measurement.totalTokens >= previous) return foldedAny
    previous = measurement.totalTokens
    if (!await foldOnce(deps, agent, measurement, effectiveWindow, target)) return foldedAny
    foldedAny = true
  }
  return foldedAny
}

/**
 * Fold the oldest chunk that fits, shrinking its tail edge when the host refuses the range.
 *
 * The host rejects a range whose edges split a tool call from its result, and it rejects an
 * active or missing range before appending anything — so a refused attempt costs no durable
 * state and the edge can simply move inward.
 *
 * @returns whether one chunk was folded.
 */
async function foldOnce(
  deps: ContextRescueDeps,
  agent: RescueAgent,
  measurement: RescueMeasurement,
  window: number,
  target: number,
): Promise<boolean> {
  const nodes = measurement.nodes
  // The final node is the message this very request carries; it must survive.
  if (nodes.length < 2) return false

  const budget = Math.floor(window * RESCUE_CHUNK_FRACTION)
  const excess = measurement.totalTokens - target
  const chunk = Math.max(1, Math.min(budget, excess))

  const head = nodes[0]
  const compaction = deps.compaction
  if (head === undefined || compaction === undefined) return false

  let end = -1
  let accumulated = 0
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const node = nodes[index]
    if (node === undefined) break
    accumulated += node.tokens
    end = index
    if (accumulated >= chunk) break
  }
  if (end < 0) return false

  const signal = AbortSignal.timeout(RESCUE_FOLD_TIMEOUT_MS)
  const floor = Math.max(0, end - RESCUE_MAX_SHRINK)
  for (; end >= floor; end -= 1) {
    const tail = nodes[end]
    if (tail === undefined) break
    try {
      await compaction.compactRegion(head.seq, tail.seq, agent, signal)
      return true
    } catch (error: unknown) {
      if (signal.aborted) {
        deps.log?.('dsh-connect-marvis: context rescue timed out', error)
        return false
      }
      // Expected refusal (unbalanced pairing, active compaction, changed span):
      // move the tail edge inward and try again.
    }
  }
  deps.log?.('dsh-connect-marvis: context rescue found no foldable range')
  return false
}
