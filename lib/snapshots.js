/**
 * Daily balance snapshots (`snapshots.json`).
 *
 * One point per local day, written at most once: the UI polls `/summary` and must not
 * rewrite the same day's row on every refresh. Reads never create the file — the
 * `daily/*.json` migration is read-only (PLAN `:356`).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readState, stateDir, withStateLock, writeState } from './state-store.js'
import { dayKey } from './usage.js'

export const SNAPSHOTS_FILE = 'snapshots.json'

/** @param {{home?: string, config?: any, env?: Record<string,string|undefined>}} [options] */
export function snapshotsPath({ home, config, env = process.env } = /** @type {any} */ ({})) {
  return join(config?.stateDir || stateDir({ home, env }), SNAPSHOTS_FILE)
}

export function emptySnapshots() {
  return { version: 1, updatedAt: 0, days: {} }
}

/**
 * @param {string} file
 * @returns {{version: number, updatedAt: number, days: Record<string, any>}}
 */
export function readSnapshots(file) {
  const state = readState(file, emptySnapshots())
  if (!state.days || typeof state.days !== 'object' || Array.isArray(state.days)) state.days = {}
  return state
}

/** @param {any} point @param {string} date */
function toPoint(point, date) {
  const avail = Number(point?.avail) || 0
  const total = Number(point?.total) || 0
  const used = Number(point?.used) || 0
  const frozen = Number(point?.frozen) || 0
  return {
    date,
    avail,
    total,
    used,
    frozen,
    remainingPct: total > 0 ? Math.round((avail / total) * 100 * 100) / 100 : null,
    createdAt: point?.createdAt ?? null,
  }
}

/** Read-only migration from `daily/*.json`; never writes `snapshots.json`. */
function readDailyPoints({ home, config, env, start, end }) {
  const dir = join(config?.stateDir || stateDir({ home, env }), 'daily')
  if (!existsSync(dir)) return []
  const points = []
  for (const name of readdirSync(dir)) {
    const match = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)
    if (!match) continue
    const date = match[1]
    if (date < start || date > end) continue
    try {
      const raw = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (raw?.date && raw.date !== date) continue
      points.push(toPoint({ ...(raw?.wallet ?? {}), createdAt: raw?.generatedAt ?? null }, date))
    } catch {
      // A single unreadable daily file must not break the migration.
    }
  }
  return points
}

/**
 * Points inside the window, oldest first. No zero-filled days: the caller decides how
 * to render gaps (PLAN `:356`).
 *
 * @param {{home?: string, config?: any, env?: Record<string,string|undefined>, days?: number, now?: number}} [options]
 * @returns {{points: any[], source: 'snapshots'|'daily-migration'|'none'}}
 */
export function readSnapshotPoints({ home, config, env = process.env, days = 7, now = Date.now() } = /** @type {any} */ ({})) {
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
 *
 * @param {{home?: string, config?: any, env?: Record<string,string|undefined>, wallet?: any, now?: number}} [options]
 * @returns {Promise<{created: boolean, point: any, path: string}>}
 */
export async function recordSnapshot({ home, config, env = process.env, wallet, now = Date.now() } = /** @type {any} */ ({})) {
  const file = snapshotsPath({ home, config, env })
  const date = dayKey(now)
  const point = toPoint(wallet, date)
  return withStateLock(`${file}.lock`, async () => {
    if (existsSync(file)) {
      const state = readSnapshots(file)
      if (state.days[date]) return { created: false, point: state.days[date], path: file }
      state.days[date] = { ...point, createdAt: new Date(now).toISOString() }
      state.updatedAt = now
      writeState(file, state)
      return { created: true, point: state.days[date], path: file }
    }
    const state = emptySnapshots()
    state.days[date] = { ...point, createdAt: new Date(now).toISOString() }
    state.updatedAt = now
    writeState(file, state)
    return { created: true, point: state.days[date], path: file }
  })
}
