/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The activity list (v1.7.0, filtering + paging in v1.9.0).
 *
 * Pulled out of `accounts-parts.tsx` because it is a different concern: that file renders the
 * pool table and the pool policy, while this one owns `activity.jsonl` rows end to end — the
 * kind filter chips, the row formatting, and the "load more" page.
 *
 * Two rules kept this simple:
 *   1. The dashboard poll is still the default view. Until the operator touches a chip this
 *      renders exactly what `data.activity` returned, so a console from before v1.9 (no
 *      `kinds`, no `next`) renders the same list it always did.
 *   2. Filtering and paging are *server* work. The chips carry whole-log counts and asking for
 *      a kind returns the newest rows of that kind — filtering the newest twenty locally would
 *      say "no switches" whenever the last twenty rows happen to be something else.
 */
import * as React from 'react'
import { ACTIVITY_PATH } from '../types.js'

/** One row of `activity.jsonl`. Kind-specific scalars ride along on the same object. */
export interface ActivityItem {
  at?: unknown
  kind?: string
  label?: string
  tested?: number
  passed?: number | string
  added?: number
  code?: string
  reason?: string
  [field: string]: unknown
}

/** What the server said a filtered page is. `null` means "the polled page, untouched". */
export interface ActivityPage {
  kind: string | null
  rows: ActivityItem[]
  next: number | null
  error?: string
}

interface ActivityRowsParams {
  activity: ActivityItem[]
}

/**
 * Fields worth showing next to a row, in reading order. A pool-policy row logs `autoSwitch`
 * and friends; a lane row logs `lane`/`hidden` or `lanes`. Anything not listed here is either
 * already rendered as its own span (`label`, `tested`, `added`, `code`, `reason`) or is not
 * meant for the reader.
 */
const ACTIVITY_FIELDS: readonly string[] = [
  'autoSwitch',
  'switchOnQuota',
  'switchOnRateLimit',
  'maxSwitchesPerCall',
  'lane',
  'hidden',
  'lanes',
  'mode',
  'count',
  'scope',
  'skipped',
  'failed',
]

/**
 * The route for one filtered page.
 *
 * `limit` matches the poll so paging does not change the row height, and `kind` repeats only
 * when a chip is on — the unfiltered page is the poll itself and needs no query at all.
 */
export function activityQuery(kind: string | null, offset: number, limit = 20): string {
  const parts: string[] = ['limit=' + String(Math.max(1, Math.min(Math.floor(limit) || 20, 200)))]
  if (kind) parts.push('kind=' + encodeURIComponent(kind))
  if (offset > 0) parts.push('offset=' + String(Math.floor(offset)))
  return ACTIVITY_PATH + '?' + parts.join('&')
}

function activityFields(item: ActivityItem): string[] {
  const out: string[] = []
  for (const field of ACTIVITY_FIELDS) {
    const value = item[field]
    if (value === undefined || value === null || value === '') continue
    if (typeof value === 'object') continue
    out.push(field + '=' + String(value))
  }
  return out
}

/**
 * Kinds with their whole-log counts, newest-heavy first.
 *
 * Prefers the counts the server sends (`kinds`), and falls back to counting the rows in hand
 * so an older server still gets chips — with the caveat that those counts then describe only
 * the visible window. A kind with no count is dropped rather than shown as "0".
 */
export function activityKindCounts(activity: unknown): Array<{ kind: string; count: number }> {
  const record = activity && typeof activity === 'object' ? (activity as Record<string, unknown>) : null
  if (!record) return []
  const stated = Array.isArray(record.kinds) ? record.kinds : []
  const out: Array<{ kind: string; count: number }> = []
  for (const entry of stated) {
    const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null
    if (!item || typeof item.kind !== 'string' || !item.kind) continue
    const count = Number(item.count)
    if (!Number.isFinite(count) || count <= 0) continue
    out.push({ kind: item.kind, count: Math.floor(count) })
  }
  if (out.length) return out
  const rows = Array.isArray(record.items) ? record.items : []
  const counts = new Map<string, number>()
  for (const row of rows) {
    const item = row && typeof row === 'object' ? (row as ActivityItem) : null
    const kind = item && typeof item.kind === 'string' ? item.kind : ''
    if (!kind) continue
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
}

/** The offset to ask for after this page, or `null` when this is the last one. */
export function activityNextOffset(activity: unknown): number | null {
  const record = activity && typeof activity === 'object' ? (activity as Record<string, unknown>) : null
  const next = record ? record.next : null
  return typeof next === 'number' && Number.isFinite(next) && next > 0 ? Math.floor(next) : null
}

export function ActivityRows(p: ActivityRowsParams): React.ReactElement[] {
  return p.activity.map(function (item, index) {
    const detail: string[] = []
    if (item.label) detail.push(item.label)
    if (typeof item.tested === 'number') detail.push(item.passed + '/' + item.tested)
    if (typeof item.added === 'number') detail.push('+' + item.added)
    if (item.code) detail.push(item.code)
    if (item.reason) detail.push(item.reason)
    const fields = activityFields(item)
    return React.createElement(
      'li',
      { key: 'act-' + index, className: 'dcm-item dcm-activity', 'data-dsh-ui': 'marvis-activity-' + index },
      React.createElement('span', { className: 'dcm-badge' }, item.kind),
      React.createElement('span', { className: 'dcm-muted' }, String(item.at || '').replace('T', ' ').slice(0, 19)),
      React.createElement('span', null, detail.join(' · ')),
      fields.length
        ? React.createElement(
          'span',
          { className: 'dcm-muted dcm-activity-fields', 'data-dsh-ui': 'marvis-activity-fields-' + index },
          fields.join(' '),
        )
        : null,
    )
  })
}

/**
 * Hand the current rows to the browser as a JSON file.
 *
 * Exported and kept free of React so the test can call it with a stub instead of a browser.
 * Failures are swallowed on purpose: a download that the browser refuses is not a reason to
 * break the panel, and the button is a convenience, not a write path.
 */
export function downloadActivity(rows: readonly ActivityItem[], now?: Date): string {
  // Duck-typed, not `instanceof Date`: a Date built in another realm (the test bundle runs
  // the client in a vm context) fails instanceof and the name would silently become "today".
  const at = now && typeof (now as Date).getTime === 'function' ? new Date((now as Date).getTime()) : new Date()
  const stamp = at.toISOString().slice(0, 10)
  const name = 'marvis-activity-' + stamp + '.json'
  try {
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    setTimeout(function () { URL.revokeObjectURL(url) }, 1000)
  } catch (_error) {
    /* the panel stays usable even when the browser blocks the download */
  }
  return name
}

interface ActivitySectionParams {
  text: Record<string, string>
  /** The polled payload, untouched. */
  activity: unknown
  /** A filtered or paged page; `null` while the operator has not asked for one. */
  page: ActivityPage | null
  onPick: (kind: string | null) => void
  onMore: () => void
}

/**
 * Filter chips, rows and the next-page button.
 *
 * Chips are the raw log kinds, not copy keys: a new kind must not require a translation to
 * become filterable, exactly like the badge on each row.
 */
export function ActivitySection(p: ActivitySectionParams): React.ReactElement {
  const record = p.activity && typeof p.activity === 'object' ? (p.activity as Record<string, unknown>) : null
  const polledRows = record && Array.isArray(record.items) ? (record.items as ActivityItem[]) : []
  const counts = activityKindCounts(p.activity)
  const rows = p.page ? p.page.rows : polledRows
  const active = p.page ? p.page.kind : null
  const next = p.page ? p.page.next : activityNextOffset(p.activity)
  // The 'all' chip counts the whole log, not the page in hand: a filtered page would otherwise
  // make 'All' look smaller than the kind that was just picked.
  const stated = record && typeof record.total === 'number' ? record.total : rows.length
  const total = Number.isFinite(stated) && stated > 0 ? Math.floor(stated) : rows.length

  const chips = counts.length
    ? React.createElement(
      'div',
      { className: 'dcm-chips dcm-activity-filter', 'data-dsh-ui': 'marvis-actfilter' },
      [
        React.createElement(
          'button',
          {
            key: 'all',
            type: 'button',
            className: 'dcm-chip' + (active === null ? ' dcm-chip-on' : ''),
            'aria-pressed': active === null,
            'data-dsh-ui': 'marvis-actfilter-all',
            onClick: function () { p.onPick(null) },
          },
          (p.text.activityAll || 'All') + ' ' + String(total),
        ),
      ].concat(counts.map(function (entry) {
        return React.createElement(
          'button',
          {
            key: entry.kind,
            type: 'button',
            className: 'dcm-chip' + (active === entry.kind ? ' dcm-chip-on' : ''),
            'aria-pressed': active === entry.kind,
            'data-dsh-ui': 'marvis-actfilter-' + entry.kind,
            onClick: function () { p.onPick(active === entry.kind ? null : entry.kind) },
          },
          entry.kind + ' ' + String(entry.count),
        )
      })),
    )
    : null

  return React.createElement(
    'section',
    // Not `marvis-activity-section`: C26 counts every marker that starts with `marvis-activity-`
    // to check the row count, so the container needs a name outside that prefix.
    { className: 'dcm-section', 'data-dsh-ui': 'marvis-actsection' },
    React.createElement(
      'div',
      { className: 'dcm-section-head' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.activityTitle),
      rows.length
        ? React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button dcm-small',
            onClick: function () { downloadActivity(rows) },
            'data-dsh-ui': 'marvis-actexport',
          },
          p.text.activityExport || 'Export',
        )
        : null,
    ),
    chips,
    p.page && p.page.error
      ? React.createElement('p', { className: 'dcm-muted dcm-need-space', 'data-dsh-ui': 'marvis-acterror' }, p.page.error)
      : null,
    rows.length
      ? React.createElement('ul', { className: 'dcm-list', 'data-dsh-ui': 'marvis-activity' }, ActivityRows({ activity: rows }))
      : React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-activity-empty' }, p.text.activityEmpty),
    next !== null
      ? React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button dcm-small',
            'data-dsh-ui': 'marvis-actmore',
            onClick: p.onMore,
          },
          p.text.activityMore || 'Load more',
        ),
      )
      : null,
  )
}
