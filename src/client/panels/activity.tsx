/**
 * The activity list (v1.7.0).
 *
 * Pulled out of `accounts-parts.tsx` because it is a different concern: that file renders the
 * pool table and the pool policy, while this one only formats `activity.jsonl` rows. The split
 * matters because a view-setting row (`pool-policy`, `capability-lane`) carries no label — it
 * carries the values that moved — and rendering those is the whole reason this file exists.
 */
import * as React from 'react'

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
