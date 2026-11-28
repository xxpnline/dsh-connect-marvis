/** Pure formatting helpers from lib/client.js:383-407,461-485,581-611,705-723,1081-1094. */
import { isRecord } from './types.js'

interface TextLike {
  [key: string]: string | undefined
}

/** `—` for anything we do not know. Never render a fabricated 0. */
/**
 * Fill `{name}` slots in a copy string.
 *
 * Every panel used to chain `.replace('{x}', …)` by hand — 23 sites, each one a chance to drop
 * a slot and ship "已选 3/{total}" to the operator. Unknown slots are left alone on purpose: a
 * missing key should look wrong in a screenshot, not silently read "undefined".
 */
export function formatText(template: unknown, vars: Record<string, unknown> = {}): string {
  if (typeof template !== 'string') return ''
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : whole,
  )
}

export function dash(value: unknown): unknown {
  return value === null || value === undefined || value === '' ? '—' : value
}

export function formatBalance(value: unknown, locale?: unknown): string {
  const number = Number(value)
  if (value === null || value === undefined || !Number.isFinite(number)) return '—'
  try {
    return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US').format(number)
  } catch (error) {
    return String(number)
  }
}

export function formatPercent(value: unknown): string {
  const number = Number(value)
  if (value === null || value === undefined || !Number.isFinite(number)) return '—'
  return number.toFixed(2) + '%'
}

export function formatDays(value: unknown, text: { insufficient: string }): string {
  const number = Number(value)
  if (value === null || value === undefined || !Number.isFinite(number)) return text.insufficient
  return String(number) + ' d'
}

/** Compact token count for the capsule (`9.1M`, `912K`, `42`); unknown stays `—`. */
export function formatCompact(value: unknown, locale?: unknown): string {
  if (typeof value !== 'number' || !isFinite(value)) return '—'
  const abs = Math.abs(value)
  let scaled = value
  let suffix = ''
  if (abs >= 1e9) {
    scaled = value / 1e9
    suffix = 'B'
  } else if (abs >= 1e6) {
    scaled = value / 1e6
    suffix = 'M'
  } else if (abs >= 1e3) {
    scaled = value / 1e3
    suffix = 'K'
  } else {
    return String(Math.round(value))
  }
  const fixed = Math.abs(scaled) >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)
  const normalized = fixed.replace(/\.0$/, '')
  try {
    return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 1 }).format(Number(normalized)) + suffix
  } catch (error) {
    return normalized + suffix
  }
}

/** Full grouped integer (`9,123,456`) for the capsule and panel; unknown stays `—`. */
export function formatFull(value: unknown, locale?: unknown): string {
  const number = Number(value)
  if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return '—'
  try {
    return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: 0 }).format(number)
  } catch (error) {
    // Manual grouping so a missing Intl in a stripped shell cannot print `NaN`.
    const negative = number < 0
    const digits = String(Math.round(Math.abs(number)))
    const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    return (negative ? '-' : '') + grouped
  }
}

/**
 * The text "copy diagnostics" puts on the clipboard.
 *
 * Pretty-printed JSON rather than a prose summary: the person reading it is usually the one
 * who wrote the plugin, and a stable machine shape survives being pasted into a bug report.
 * The `text` line says which build produced it, because a report without a version is the
 * first thing anyone has to ask about.
 */
export function diagnosticsText(payload: unknown, version?: unknown): string {
  const stamp = typeof version === 'string' && version ? version : 'unknown'
  let body: string
  try {
    body = JSON.stringify(payload, null, 2) || '{}'
  } catch (_error) {
    // A payload with a cycle or a BigInt cannot be serialised; a marker beats throwing here.
    body = '{unserialisable}'
  }
  return 'marvis diagnostics · v' + stamp + '\n' + body
}

export function connectionText(summary: unknown, text: TextLike): string | undefined {
  const state = isRecord(summary) && isRecord(summary.connection) ? summary.connection.state : 'unknown'
  if (state === 'ready') return text.ready
  if (state === 'no-token') return text.noToken
  if (state === 'auth') return text.auth
  if (state === 'unreachable') return text.unreachable
  if (state === 'agent-not-ready') return text.agentNotReady
  return text.unknown
}

/** `MM-DD` from an ISO date (`2026-11-23` / `2026-11-23T10:00:00Z`); unknown stays `—`. */
export function shortDate(value: unknown): string {
  if (value === null || value === undefined) return '—'
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value))
  return match ? match[2] + '-' + match[3] : '—'
}

/** Normalise `/marvis/usage-days` into `[{date, total}]`, dropping unusable rows. */
export function usageDays(usage: unknown): { date: string; total: number }[] {
  const source = isRecord(usage) ? usage : null
  const candidate = source && source.byDay ? source.byDay : source && source.items ? source.items : null
  const items = Array.isArray(candidate) ? candidate : null
  if (!items || !items.length) return []
  const out: { date: string; total: number }[] = []
  for (let index = 0; index < items.length; index += 1) {
    const row = items[index]
    if (!row) continue
    const total = Number(isRecord(row) ? row.total : undefined)
    if (!Number.isFinite(total)) continue
    out.push({ date: isRecord(row) && row.date ? String(row.date) : '', total })
  }
  // The gateway hands `/usage-days` back newest-first; a trend has to read oldest-first.
  // Sort here rather than at the source so every caller (chart, tests, future tabs) agrees.
  out.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
  return out
}

/** `3 分钟前` / `2 天前` from an epoch or ISO timestamp; null when unusable. */
export function relativeTime(value: unknown, text: TextLike, now: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const stamp = typeof value === 'number' ? value : Date.parse(String(value))
  if (!Number.isFinite(stamp)) return null
  const at = Number(now) || Date.now()
  let diff = at - stamp
  if (diff < 0) diff = 0
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return text.justNow || null
  if (minutes < 60) return formatText(text.minutesAgo || '{n} min ago', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return formatText(text.hoursAgo || '{n} h ago', { n: hours })
  return formatText(text.daysAgo || '{n} d ago', { n: Math.floor(hours / 24) })
}
