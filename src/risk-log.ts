/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Durable risk-control history (v1.24).
 *
 * v1.21 added a *process-local* cooldown (`cloud-guard.ts`) with no disk state on purpose: a
 * persisted "you are blocked" outlives the block, and the endpoint's window is measured in
 * hours, so a stale flag would keep the plugin quiet long after the endpoint was happy again.
 *
 * That decision left a gap the user hit directly: after a 5-hour-35-minute block the console
 * showed a clean green tick with no trace of the outage, so "it works now" and "it never broke"
 * looked identical. v1.24 keeps the cooldown in memory and persists only the *history* — when
 * the first refusal came, when the last one came, and when a success closed the window.
 *
 * The read side is advisory: a damaged file is treated as "no history", never as a block.
 */
import { join } from 'node:path'

import { readState, stateDir, updateState } from './state-store.js'
import { isRecord } from './util.js'

/** Once a window is this old, it stops being news and the console drops the line. */
export const RISK_HISTORY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface RiskWindow {
  /** First refusal of the window (epoch ms). */
  startedAt: number
  /** Most recent refusal in the window (epoch ms). */
  lastAt: number
  /** When a success closed the window (epoch ms); 0 while it is still open. */
  endedAt: number
  /** Refusals counted in this window. */
  count: number
}

/** The file shape: one current-or-last window per machine. */
export interface RiskLogState {
  version: number
  window: RiskWindow | null
  updatedAt: number
}

export function emptyRiskLog(): RiskLogState {
  return { version: 1, window: null, updatedAt: 0 }
}

function positive(value: unknown): number {
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0
}

/** Read a persisted log, tolerating absent or damaged files. */
export function normalizeRiskLog(raw: unknown): RiskLogState {
  const source = isRecord(raw) ? raw : {}
  const window = isRecord(source.window)
    ? {
        startedAt: positive(source.window.startedAt),
        lastAt: positive(source.window.lastAt),
        endedAt: positive(source.window.endedAt),
        count: positive(source.window.count),
      }
    : null
  // A window without a start is not a window: drop it rather than render "0 分钟前".
  return {
    version: 1,
    window: window !== null && window.startedAt > 0 ? window : null,
    updatedAt: positive(source.updatedAt),
  }
}

/** Record one refusal. Extends an open window; starts a new one after a closed window. */
export function openRiskWindow(state: unknown, now: number): RiskLogState {
  const current = normalizeRiskLog(state)
  const open = current.window !== null && current.window.endedAt === 0
  const window: RiskWindow = open
    ? { ...current.window!, lastAt: now, count: current.window!.count + 1 }
    : { startedAt: now, lastAt: now, endedAt: 0, count: 1 }
  return { version: 1, window, updatedAt: now }
}

/**
 * Record one success.
 *
 * Only closes a window that is still open; a success with no open window writes nothing, so a
 * healthy machine does not churn the file on every turn.
 */
export function closeRiskWindow(state: unknown, now: number): RiskLogState | null {
  const current = normalizeRiskLog(state)
  if (current.window === null || current.window.endedAt !== 0) return null
  return { version: 1, window: { ...current.window, endedAt: now }, updatedAt: now }
}

export interface RiskWindowView {
  /** Whole minutes the window lasted, or minutes so far while it is open. */
  minutes: number
  /** True while no success has closed it yet. */
  open: boolean
  /** Epoch ms the window started / ended (endedAt 0 while open). */
  startedAt: number
  endedAt: number
  count: number
}

/** Reduce a window to the few numbers the console renders. */
export function riskWindowView(state: unknown, now: number): RiskWindowView | null {
  const current = normalizeRiskLog(state)
  if (current.window === null) return null
  const window = current.window
  const open = window.endedAt === 0
  const until = open ? now : window.endedAt
  const minutes = Math.max(1, Math.round((until - window.startedAt) / 60_000))
  return { minutes, open, startedAt: window.startedAt, endedAt: window.endedAt, count: window.count }
}

/** Whether a window is recent enough to be worth showing. */
export function riskWindowFresh(state: unknown, now: number): boolean {
  const current = normalizeRiskLog(state)
  if (current.window === null) return false
  const until = current.window.endedAt === 0 ? now : current.window.endedAt
  return now - until <= RISK_HISTORY_WINDOW_MS
}

/**
 * The view the console should render, or null when the record is too old to be a finding.
 *
 * v1.24.7. `riskWindowFresh` answered the freshness question but nothing asked it, so a window
 * from any date in the past rendered as "上次风控". Splitting the two questions was the mistake:
 * "is this still worth reporting" and "what should be reported" have exactly one right answer
 * between them, and it belongs in one function.
 *
 * An OPEN window is always reported regardless of age — it is happening now, and a machine
 * blocked for weeks is the last thing that should read as "nothing to report".
 */
export function freshRiskWindow(state: unknown, now: number): RiskWindowView | null {
  if (!riskWindowFresh(state, now)) return null
  return riskWindowView(state, now)
}

/** Where the history lives. */
export function riskLogPath(options: { home?: string; env?: NodeJS.ProcessEnv } = {}): string {
  return join(stateDir({ home: options.home, env: options.env }), 'risk-log.json')
}

/** Read the log; a damaged file reads as "no history". */
export function readRiskLog(options: { home?: string; env?: NodeJS.ProcessEnv } = {}): RiskLogState {
  const path = riskLogPath(options)
  try {
    return normalizeRiskLog(readState(path, emptyRiskLog()))
  } catch {
    return emptyRiskLog()
  }
}

/**
 * Append a refusal to the log.
 *
 * Never throws: a read-only state directory must not turn a risk block into a second, unrelated
 * failure on top of it. The caller is already producing an error the user can act on.
 */
export async function noteRiskInLog(options: { home?: string; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<RiskLogState> {
  const now = options.now ?? Date.now()
  const path = riskLogPath(options)
  try {
    let produced = emptyRiskLog()
    await updateState<RiskLogState>(path, emptyRiskLog(), (current) => {
      produced = openRiskWindow(current, now)
      return produced
    })
    return produced
  } catch {
    return emptyRiskLog()
  }
}

/**
 * Close the window on the first success after a block.
 *
 * Returns the closed state, or null when there was nothing to close. Never throws, for the same
 * reason as `noteRiskInLog`.
 *
 * Reads before writing: a healthy machine calls this after every single cloud answer, and
 * `updateState` always writes — a no-op turn must not rewrite the file (the disk is a shared
 * resource, and this route runs several times a minute during an agent loop).
 */
export async function noteRiskRecovered(options: { home?: string; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<RiskLogState | null> {
  const now = options.now ?? Date.now()
  const path = riskLogPath(options)
  const current = readRiskLog(options)
  if (current.window === null || current.window.endedAt !== 0) return null
  try {
    let closed: RiskLogState | null = null
    await updateState<RiskLogState>(path, emptyRiskLog(), (stored) => {
      const next = closeRiskWindow(stored, now)
      if (next === null) return normalizeRiskLog(stored)
      closed = next
      return next
    })
    return closed
  } catch {
    return null
  }
}
