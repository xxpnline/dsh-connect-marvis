/** Fetch layer + shared poller from lib/client.js:409-456,630-703. */
import * as React from 'react'
import { REFRESH_MS } from './types.js'
import {
  SUMMARY_PATH, SNAPSHOTS_PATH, USAGE_PATH, MODELS_PATH, CAPABILITIES_PATH,
  DIAGNOSTICS_PATH, ACTIVITY_PATH, POOL_PATH,
} from './types.js'

export interface PollOptions<T> {
  intervalMs?: number
  fetchAll(): Promise<T>
  schedule(fn: () => Promise<void>, ms: number): unknown
  clear(handle: unknown): void
  onData(data: T): void
  onError(error: unknown, latest: T | null): void
}

export interface Poller<T> {
  tick: () => Promise<void>
  latest: () => T | null
  stop: () => void
}

export function fetchJson(path: string): Promise<unknown> {
  return fetch(path, { cache: 'no-store', credentials: 'omit', headers: { accept: 'application/json' } }).then((response) => {
    if (!response || !response.ok) throw new Error('HTTP ' + (response ? response.status : '?'))
    return response.json()
  })
}

/** POST a JSON body; the routes answer 400/403 for shape/permission errors. */
export function postJson(path: string, body: unknown): Promise<Record<string, unknown>> {
  return fetch(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then((response) => {
    const status = response ? response.status : 0
    if (!response || !response.ok) throw new Error('HTTP ' + status)
    return response.json() as Promise<Record<string, unknown>>
  })
}

export interface AllData {
  summary: unknown
  snapshots: unknown
  usage: unknown
  models: unknown
  capabilities: unknown
  diagnostics: unknown
  activity: unknown
  pool: unknown
}

export function readAll(): Promise<AllData> {
  return Promise.allSettled([
    fetchJson(SUMMARY_PATH + '?fresh=0'),
    fetchJson(SNAPSHOTS_PATH + '?days=7'),
    fetchJson(USAGE_PATH + '?days=7'),
    fetchJson(MODELS_PATH),
    fetchJson(CAPABILITIES_PATH),
    fetchJson(DIAGNOSTICS_PATH),
    fetchJson(ACTIVITY_PATH + '?limit=20'),
    fetchJson(POOL_PATH),
  ]).then((settled) => {
    const pick = (i: number): unknown => {
      const entry = settled[i]
      return entry && entry.status === 'fulfilled' ? entry.value : null
    }
    return {
      summary: pick(0),
      snapshots: pick(1),
      usage: pick(2),
      models: pick(3),
      capabilities: pick(4),
      diagnostics: pick(5),
      activity: pick(6),
      pool: pick(7),
    }
  })
}

/**
 * Shared five-minute poller. Pure (timer + fetch injected) so the refresh
 * cadence and "keep last good value on failure" behaviour are unit-testable.
 */
export function createPoller<T>(options: PollOptions<T>): Poller<T> {
  let stopped = false
  let latest: T | null = null
  function tick(): Promise<void> {
    return options.fetchAll().then(
      (data) => {
        if (stopped) return
        latest = data
        options.onData(data)
      },
      (error) => {
        if (stopped) return
        options.onError(error, latest)
      },
    )
  }
  const handle = options.schedule(tick, options.intervalMs || REFRESH_MS)
  return {
    tick,
    latest: () => latest,
    stop: () => {
      if (stopped) return
      stopped = true
      options.clear(handle)
    },
  }
}

export interface ViewState {
  loading: boolean
  data: AllData | null
  error: string | null
}

export function useMarvisData(): { loading: boolean; data: Record<string, unknown> | null; error: string | null; refresh: () => void } {
  const pair = React.useState<ViewState>({ loading: true, data: null, error: null })
  const view = pair[0]
  const setView = pair[1]
  // Bumping this re-runs the effect, which is the only way to force an immediate refetch.
  const bumpPair = React.useState(0)
  const bump = bumpPair[0]
  const setBump = bumpPair[1]
  React.useEffect(() => {
    let stopped = false
    const poller = createPoller<AllData>({
      intervalMs: REFRESH_MS,
      fetchAll: readAll,
      schedule: (fn, ms) => setInterval(fn, ms),
      clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
      onData: (data) => {
        const hasAny = data && (data.summary || data.snapshots || data.usage || data.models || data.capabilities || data.diagnostics || data.activity)
        setView((previous) => {
          return { loading: false, data: hasAny ? data : previous.data, error: null }
        })
      },
      onError: (error) => {
        setView((previous) => {
          return { loading: false, data: previous.data, error: String(error) }
        })
      },
    })
    poller.tick()
    return () => {
      stopped = true
      poller.stop()
    }
  }, [bump])
  const refresh = React.useCallback(() => {
    setBump((n) => n + 1)
  }, [])
  return { loading: view.loading, data: view.data as Record<string, unknown> | null, error: view.error, refresh }
}
