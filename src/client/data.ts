/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/** Fetch layer + shared poller from lib/client.js:409-456,630-703. */
import * as React from 'react'
import { REFRESH_MS } from './types.js'
import {
  SUMMARY_PATH, SNAPSHOTS_PATH, USAGE_PATH, MODELS_PATH, CAPABILITIES_PATH,
  DIAGNOSTICS_PATH, ACTIVITY_PATH, CLOUD_ACCOUNTS_PATH, CLOUD_WALLETS_PATH,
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

/**
 * A failed request, carrying the words the server used.
 *
 * The routes already answer `{ ok: false, error, message }` for every failure they can name
 * (400 for a bad body, 403 off loopback, 500 for an unexpected throw). Reporting only
 * "HTTP 400" threw that away and left the panel saying nothing actionable, so the body is
 * parsed first and the status is the fallback.
 */
export class MarvisClientError extends Error {
  /** Short machine code from the route payload, e.g. `unknown_action` or `MARVIS_CONFIG`. */
  code: string
  status: number

  constructor(message: string, code: string, status: number) {
    super(message)
    this.name = 'MarvisClientError'
    this.code = code
    this.status = status
  }
}

function readFailure(status: number, body: unknown): MarvisClientError {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  const code = record && typeof record.error === 'string' && record.error ? record.error : 'HTTP_' + String(status)
  const message = record && typeof record.message === 'string' && record.message
    ? record.message
    : 'HTTP ' + String(status)
  return new MarvisClientError(message, code, status)
}

/**
 * Turns a response into a body or a sentence.
 *
 * `response.json()` itself throws on an empty or non-JSON body (a 405 from a proxy, a 502 page),
 * which would surface as "Unexpected token <" — so the text is read once and JSON attempted
 * separately, keeping the raw text as the last resort.
 */
function settle(response: Response | null | undefined): Promise<unknown> {
  const status = response ? response.status : 0
  if (response && response.ok) {
    if (typeof response.json !== 'function') return Promise.resolve({})
    return Promise.resolve()
      .then(() => response.json())
      .catch(() => ({}))
  }
  if (!response || typeof response.text !== 'function') return Promise.reject(readFailure(status, null))
  return Promise.resolve()
    .then(() => response.text())
    .then((text) => {
      let parsed: unknown = null
      try {
        parsed = text ? JSON.parse(text) : null
      } catch {
        parsed = null
      }
      if (parsed) throw readFailure(status, parsed)
      const trimmed = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160)
      throw new MarvisClientError(trimmed || 'HTTP ' + String(status), 'HTTP_' + String(status), status)
    })
}

export function fetchJson(path: string): Promise<unknown> {
  return fetch(path, { cache: 'no-store', credentials: 'omit', headers: { accept: 'application/json' } })
    .then((response) => settle(response))
}

/** POST a JSON body; the routes answer 400/403 for shape/permission errors. */
export function postJson(path: string, body: unknown): Promise<Record<string, unknown>> {
  return fetch(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then((response) => settle(response) as Promise<Record<string, unknown>>)
}

/** The sentence to show for any thrown value, preferring the server's own wording. */
export function describeError(error: unknown): string {
  if (error instanceof MarvisClientError) {
    return error.code && error.code !== 'HTTP_' + String(error.status) && error.message !== 'HTTP ' + String(error.status)
      ? error.code + ': ' + error.message
      : error.message
  }
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return String(error)
}

/** One route that did not answer, named the way the console names it. */
export interface DataFailure {
  key: string
  message: string
}

export interface AllData {
  summary: unknown
  snapshots: unknown
  usage: unknown
  models: unknown
  capabilities: unknown
  diagnostics: unknown
  activity: unknown
  /** v1.15: the cloud vault replaced the local pool as the account surface. */
  cloudAccounts: unknown
  cloudWallets: unknown
  /** Keys of the reads that failed this round; empty when everything answered. */
  failed: DataFailure[]
}

/**
 * The nine reads the console makes on every poll.
 *
 * One table instead of eight positional indexes: the order and the key have to agree, and
 * keeping them in two places is how a route ends up reported under the wrong name when one is
 * inserted in the middle.
 */
const DASHBOARD_READS: ReadonlyArray<{ key: Exclude<keyof AllData, 'failed'>; path: string }> = [
  { key: 'summary', path: SUMMARY_PATH + '?fresh=0' },
  { key: 'snapshots', path: SNAPSHOTS_PATH + '?days=7' },
  { key: 'usage', path: USAGE_PATH + '?days=7' },
  { key: 'models', path: MODELS_PATH },
  { key: 'capabilities', path: CAPABILITIES_PATH },
  { key: 'diagnostics', path: DIAGNOSTICS_PATH },
  { key: 'activity', path: ACTIVITY_PATH + '?limit=20' },
  { key: 'cloudAccounts', path: CLOUD_ACCOUNTS_PATH },
  { key: 'cloudWallets', path: CLOUD_WALLETS_PATH },
]

export function readAll(): Promise<AllData> {
  return Promise.allSettled(DASHBOARD_READS.map((read) => fetchJson(read.path))).then((settled) => {
    const data: AllData = {
      summary: null,
      snapshots: null,
      usage: null,
      models: null,
      capabilities: null,
      diagnostics: null,
      activity: null,
      cloudAccounts: null,
      cloudWallets: null,
      failed: [],
    }
    DASHBOARD_READS.forEach((read, index) => {
      const entry = settled[index]
      if (entry && entry.status === 'fulfilled') {
        data[read.key] = entry.value
      } else {
        // The sentence, not the key: a 404 and a 500 read differently and both are actionable.
        data.failed.push({ key: read.key, message: describeError(entry ? entry.reason : 'no response') })
      }
    })
    return data
  })
}

/** Read the failure list off an untyped payload; a console from before v1.6 has none. */
export function readFailures(data: unknown): DataFailure[] {
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  const list = record && Array.isArray(record.failed) ? record.failed : []
  return list.filter((item): item is DataFailure => {
    return Boolean(item && typeof item === 'object' && typeof (item as DataFailure).key === 'string')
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
