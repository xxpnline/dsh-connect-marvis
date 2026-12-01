/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Local circuit breaker for the cloud endpoint's generic risk-control refusal.
 *
 * v1.21. The endpoint answers HTTP 403 with code 4100404 ("请求被风控拦截") for requests it
 * classifies as machine traffic. Two properties make this the worst possible failure to treat
 * like an ordinary error:
 *
 *   1. It is *provider-wide*, not account-wide. Our own probes (r54) show the same token
 *      answering 200 from the wallet and refresh endpoints while every chat call is refused,
 *      and a request with no `Ual-Access-*` headers at all gets 401/4100403 instead — so the
 *      account and its token are provably fine.
 *   2. It is *caused by density*. Eight accounts rotating through one machine inside one
 *      second is exactly the shape the classifier is looking for, which means the plugin's
 *      own rotation was making the next block more likely.
 *
 * The pool therefore never rotates on it (see `pool.ts`). This module covers the other half:
 * after a block, stop sending for a while and say so, instead of hammering the endpoint with
 * the same request. The delay escalates while blocks keep arriving and resets as soon as one
 * call succeeds.
 *
 * State is process-local and deliberately not persisted. A restart is rare, a stale on-disk
 * cooldown would outlive the block it describes, and the first call after a restart is a
 * single request — nowhere near the density that triggers the classifier.
 */

/** First rest after a block. Long enough for the sampler window to move on. */
export const RISK_COOLDOWN_MS = 30_000
/**
 * Ceiling. Five minutes is short enough that a recovering endpoint is noticed quickly and long
 * enough that a persistent block stops costing a full round trip per host retry.
 */
export const RISK_COOLDOWN_MAX_MS = 5 * 60_000
/** How many consecutive blocks before the delay reaches the ceiling (30s → 60s → 120s → 300s). */
export const RISK_COOLDOWN_STEPS = 4

let blockedUntilMs = 0
let strikes = 0

/** Delay for the Nth consecutive block (1-based). Pure, so tests can pin the ladder. */
export function riskCooldownFor(strike: number): number {
  const n = Number.isFinite(strike) ? Math.max(1, Math.trunc(strike)) : 1
  const doubled = RISK_COOLDOWN_MS * 2 ** Math.min(n - 1, RISK_COOLDOWN_STEPS)
  return Math.min(doubled, RISK_COOLDOWN_MAX_MS)
}

/** Record one risk block; returns how long the guard will now refuse to send. */
export function noteRiskBlock(now: number = Date.now()): number {
  strikes += 1
  const ms = riskCooldownFor(strikes)
  blockedUntilMs = now + ms
  return ms
}

/** Milliseconds left on the current cooldown; 0 when sends are allowed. */
export function riskRemainingMs(now: number = Date.now()): number {
  if (!(blockedUntilMs > now)) return 0
  return Math.ceil(blockedUntilMs - now)
}

/** A call got through: forget the strike count and let the next attempt go immediately. */
export function clearRiskGuard(): void {
  blockedUntilMs = 0
  strikes = 0
}

/** Test seam: forget everything without pretending a call succeeded. */
export function resetRiskGuard(): void {
  blockedUntilMs = 0
  strikes = 0
}

/** How many blocks in a row the guard has seen (for the console and for tests). */
export function riskStrikes(): number {
  return strikes
}

/** When the current cooldown ends, as an epoch millisecond; 0 when there is none. */
export function riskBlockedUntil(): number {
  return blockedUntilMs
}
