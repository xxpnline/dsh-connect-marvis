/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Daily balance snapshots (`snapshots.json`).
 *
 * One point per local day, written at most once: the UI polls `/summary` and must not
 * rewrite the same day's row on every refresh. Reads never create the file — the
 * `daily/*.json` migration is read-only (PLAN `:356`).
 *
 * Migrated verbatim from lib/snapshots.js — behavior unchanged, types added.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CODES, MarvisError } from './errors.js'
import { readState, stateDir, withStateLock, writeState } from './state-store.js'
import { dayKey } from './usage.js'
import { isRecord } from './util.js'

export const SNAPSHOTS_FILE = 'snapshots.json'

/** Local guard for the dynamic JSON state this module reads. */
/** The only config field snapshots consumes (real source: ./config.js). */
interface SnapshotConfig {
  stateDir?: string
}

interface SnapshotOptions {
  home?: string
  config?: SnapshotConfig
  env?: Record<string, string | undefined>
}

interface Point {
  date: string
  avail: number
  total: number
  used: number
  frozen: number
  remainingPct: number | null
  createdAt: string | null
}

interface SnapshotState {
  version: number
  updatedAt: number
  days: Record<string, Point>
}

type SnapshotSource = 'snapshots' | 'daily-migration' | 'none'

interface ReadPointsOptions extends SnapshotOptions {
  days?: number
  now?: number
}

interface ReadPointsResult {
  points: Point[]
  source: SnapshotSource
}

interface DailyPointsOptions extends SnapshotOptions {
  start: string
  end: string
}

interface RecordSnapshotOptions extends SnapshotOptions {
  wallet?: unknown
  now?: number
}

interface RecordSnapshotResult {
  created: boolean
  point: Point
  path: string
}

export function snapshotsPath({ home, config, env = process.env }: SnapshotOptions = {}): string {
  return join(config?.stateDir || stateDir({ home, env }), SNAPSHOTS_FILE)
}

export function emptySnapshots(): SnapshotState {
  return { version: 1, updatedAt: 0, days: {} }
}

/**
 * Read `snapshots.json`, refusing a day table that is present and the wrong shape.
 *
 * A missing `days` is an older or empty file and becomes `{}`. A `days` that is present and wrong
 * is not the same thing: `recordSnapshot` writes this file whole, so reading it as "no snapshots"
 * would replace whatever it still holds on the next write. Readers therefore throw, and the write
 * that would have happened does not happen.
 */
export function readSnapshots(file: string): SnapshotState {
  const state = readState(file, emptySnapshots())
  const days: unknown = (state as { days?: unknown }).days
  if (days === undefined) return { ...state, days: {} }
  if (!days || typeof days !== 'object' || Array.isArray(days)) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: SNAPSHOTS_FILE + ': days is not an object' })
  }
  return state
}

function toPoint(point: unknown, date: string): Point {
  const p = isRecord(point) ? point : undefined
  const avail = Number(p?.avail) || 0
  const total = Number(p?.total) || 0
  const used = Number(p?.used) || 0
  const frozen = Number(p?.frozen) || 0
  return {
    date,
    avail,
    total,
    used,
    frozen,
    remainingPct: total > 0 ? Math.round((avail / total) * 100 * 100) / 100 : null,
    createdAt: (p?.createdAt ?? null) as Point['createdAt'],
  }
}

/** Read-only migration from `daily/*.json`; never writes `snapshots.json`. */
function readDailyPoints({ home, config, env, start, end }: DailyPointsOptions): Point[] {
  const dir = join(config?.stateDir || stateDir({ home, env }), 'daily')
  if (!existsSync(dir)) return []
  const points: Point[] = []
  for (const name of readdirSync(dir)) {
    const match = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)
    if (!match) continue
    const date = match[1]!
    if (date < start || date > end) continue
    try {
      const raw: unknown = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      const r = isRecord(raw) ? raw : undefined
      if (r?.date && r.date !== date) continue
      const wallet = r?.wallet
      points.push(toPoint({ ...(isRecord(wallet) ? wallet : {}), createdAt: r?.generatedAt ?? null }, date))
    } catch {
      // A single unreadable daily file must not break the migration.
    }
  }
  return points
}

/**
 * Points inside the window, oldest first. No zero-filled days: the caller decides how
 * to render gaps (PLAN `:356`).
 */
export function readSnapshotPoints({ home, config, env = process.env, days = 7, now = Date.now() }: ReadPointsOptions = {}): ReadPointsResult {
  const span = Math.max(1, Math.min(30, Math.floor(Number(days) || 7)))
  const end = dayKey(now)
  const start = new Date(Date.parse(`${end}T00:00:00.000Z`) - (span - 1) * 86400000).toISOString().slice(0, 10)
  const file = snapshotsPath({ home, config, env })
  if (!existsSync(file)) {
    const points = readDailyPoints({ home, config, env, start, end }).sort((a, b) => (a.date < b.date ? -1 : 1))
    return { points, source: points.length ? 'daily-migration' : 'none' }
  }
  const state = readSnapshots(file)
  const points = Object.entries(state.days)
    .filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= start && date <= end)
    .map(([date, point]) => toPoint(point, date))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
  return { points, source: points.length ? 'snapshots' : 'none' }
}

/**
 * Record today's point exactly once. Same-day calls are a no-op (file mtime unchanged).
 */
export async function recordSnapshot({ home, config, env = process.env, wallet, now = Date.now() }: RecordSnapshotOptions = {}): Promise<RecordSnapshotResult> {
  const file = snapshotsPath({ home, config, env })
  const date = dayKey(now)
  const point = toPoint(wallet, date)
  return withStateLock(`${file}.lock`, async (): Promise<RecordSnapshotResult> => {
    if (existsSync(file)) {
      const state = readSnapshots(file)
      const existing = state.days[date]
      if (existing) return { created: false, point: existing, path: file }
      state.days[date] = { ...point, createdAt: new Date(now).toISOString() }
      state.updatedAt = now
      writeState(file, state)
      return { created: true, point: state.days[date]!, path: file }
    }
    const state = emptySnapshots()
    state.days[date] = { ...point, createdAt: new Date(now).toISOString() }
    state.updatedAt = now
    writeState(file, state)
    return { created: true, point: state.days[date]!, path: file }
  })
}
