/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Account-pool activity log (`<stateDir>/activity.jsonl`).
 *
 * The console has no upstream history to show (Marvis publishes no account audit trail), so
 * the only honest activity record is the one we observed ourselves: account switches, health
 * probes, imports and removals, each with who did it and what came back.
 *
 * Rules:
 *   1. Append-only JSON Lines, one event per line — a partial trailing line is ignored on
 *      read, so a crash mid-write can never corrupt earlier history.
 *   2. Bounded: when the file grows past `MAX_BYTES` the oldest half is dropped. The log is a
 *      convenience, not a ledger.
 *   3. No credentials. Callers pass already-masked labels; `appendActivity` additionally
 *      strips anything that looks like a token or a full UUID, so a careless caller cannot
 *      turn the log into a leak (same lesson as the v0.2 R12 leak-scan incident).
 *
 * Migrated verbatim from lib/activity.js (v0.5.1) — behavior unchanged, types added.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { stateDir } from './state-store.js'

export const ACTIVITY_FILE = 'activity.jsonl'

/** Keep the log small enough that reading it is always cheap. */
export const MAX_BYTES = 256 * 1024

/** Never persisted, even when a caller spreads its whole options object into `fields`. */
export const DENIED_KEYS = Object.freeze(new Set(['env', 'home', 'deps', 'config', 'store', 'token', 'gateway', 'process']))

/**
 * Every kind the log accepts. `appendActivity` silently drops unknown kinds (the guard is what
 * keeps a typo from becoming a new column), so a caller that writes a kind missing here records
 * nothing at all — that is how the two view settings went unlogged for three releases.
 */
export const ACTIVITY_KINDS = Object.freeze([
  'account-add',
  'account-use',
  'account-remove',
  'account-test',
  'switch',
  'account-import',
  'account-export',
  'redetect',
  'pool-policy',
  'snapshot',
])

/** Size of the log, or 0 when it does not exist yet. */
function fstatSyncSafe(file: string): number {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

export function activityPath(home: string, env: NodeJS.ProcessEnv = process.env): string {
  const options = { home, env }
  return join(stateDir(options), ACTIVITY_FILE)
}

/**
 * Strip anything that could be a credential. Shape-only scrubbing is deliberately blunt:
 * a masked label such as `tok-bbbb****(20)` survives, a real 36-char UUID does not.
 */
export function scrubText(text: string): string {
  return String(text ?? '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b(?:tok|mv|sk|ghp)_[A-Za-z0-9_-]{12,}\b/g, '<token>')
    .replace(/(token|openid|accesstoken|access_token)\s*[=:]\s*[^\s,;]+/gi, '$1=<redacted>')
    .replace(OPAQUE_SECRET, '<secret>')
    .slice(0, 400)
}

/**
 * A string whose *shape* says "secret", whatever the field is called (v1.24.13).
 *
 * The three rules above recognise spellings — a `tok_` prefix, a `token=` assignment, a UUID.
 * Secrets in this ecosystem are not always spelled that way: a uskey is 300–1100 characters of
 * unbroken mixed case, a legacy token can be 32 hex characters, a JWT is base64url with dots.
 * The activity log is append-only, lives in the state directory forever, and is the file users
 * paste into bug reports, so "it happened not to be called `token`" is not a property worth
 * relying on.
 *
 * The thresholds are deliberately conservative in both directions: a legitimate short value
 * (`quota`, `main-auto`, a four-character tail, `MARVIS_RISK_BLOCKED`) is untouched, and a
 * path or sentence — which contains a separator neither rule allows — is untouched too.
 */
const OPAQUE_SECRET = new RegExp(
  [
    // Any unbroken run this long is a key, not a label.
    '[^\\s,;]{200,}',
    // 32+ hex characters: legacy tokens and hashes.
    '\\b[0-9a-f]{32,}\\b',
    // 48+ characters of base64url-ish payload that mixes cases and digits, like a JWT segment.
    '\\b(?=[A-Za-z0-9+/=_.-]{48,}\\b)(?=[^\\s]*[0-9])(?=[^\\s]*[A-Z])(?=[^\\s]*[a-z])[A-Za-z0-9+/=_.-]{48,}\\b',
  ].join('|'),
  'g',
)

/** The stateDir-shaped options this module consumes (home + env). */
interface StateDirLikeOptions {
  home?: string
  env?: NodeJS.ProcessEnv
}

interface AppendActivityOptions extends StateDirLikeOptions {
  now?: number
}

type MutableEntry = Record<string, string | number | boolean>

/** Append one event. Never throws: a console that cannot log is still a working console. */
export function appendActivity(home: string, kind: string, fields: Record<string, unknown> = {}, { env = process.env, now = Date.now() }: AppendActivityOptions = {}): boolean {
  try {
    if (!(ACTIVITY_KINDS as readonly string[]).includes(kind)) return false
    const file = activityPath(home, env)
    const entry: MutableEntry = { at: new Date(now).toISOString(), kind }
    // Allow-list primitives only: a caller that accidentally passes its whole options
    // object (env, deps, store) must not turn the log into an environment dump.
    for (const [key, value] of Object.entries(fields ?? {})) {
      if (DENIED_KEYS.has(key)) continue
      if (value === undefined || value === null || value === '') continue
      if (typeof value === 'string') entry[key] = scrubText(value)
      else if (typeof value === 'number' || typeof value === 'boolean') entry[key] = value
      else continue
    }
    const line = `${JSON.stringify(entry)}\n`
    mkdirSync(dirname(file), { recursive: true })
    const fd = openSync(file, 'a', 0o600)
    try {
      writeSync(fd, line)
    } finally {
      closeSync(fd)
    }
    // Trim after the handle is closed: truncating a file that still has an open append handle
    // fails on Windows, which is exactly how the first version of this module silently stopped
    // bounding the log (the append returned false and the size kept growing).
    //
    // v1.24.20: the bound is in BYTES and the trim used to slice the decoded string, so a log of
    // CJK labels kept up to three bytes per character — measured 262,812 B against a documented
    // 256 KB ceiling, on the file the console re-reads in full for every activity page. Slice the
    // buffer, then decode from the first whole line inside it: a newline is one byte in UTF-8, so
    // starting right after one can never split a multi-byte character.
    if (fstatSyncSafe(file) > MAX_BYTES) {
      const keep = Math.floor(MAX_BYTES / 2)
      const raw = readFileSync(file)
      const tail = raw.subarray(Math.max(0, raw.length - keep))
      const at = tail.indexOf(0x0a)
      writeFileSync(file, at >= 0 ? tail.subarray(at + 1) : tail, { mode: 0o600 })
    }
    return true
  } catch {
    return false
  }
}

interface ActivityItem {
  at?: string
  kind?: string
  [k: string]: unknown
}

/** One kind and how many rows the whole log holds of it. */
export interface ActivityKindCount {
  kind: string
  count: number
}

interface ActivityReadResult {
  ok: boolean
  items: ActivityItem[]
  total: number
  /** Rows left after the kind filter, i.e. the pool `offset` walks through. */
  matched: number
  offset: number
  limit: number
  /** Offset to ask for next, or null on the last page. */
  next: number | null
  /** Every kind present in the log with its count, newest-heavy kinds first. */
  kinds: ActivityKindCount[]
  path: string
}

interface ReadActivityOptions extends StateDirLikeOptions {
  limit?: number
  /** Keep only these kinds. Omitted or empty keeps every kind. */
  kinds?: readonly string[]
  /** How many matching rows to skip; used for "show more" without re-reading the prefix. */
  offset?: number
}

/** The newest-first window plus the counts the filter row needs. */
function summarizeKinds(items: readonly ActivityItem[]): ActivityKindCount[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    const kind = String(item.kind ?? '')
    if (!kind) continue
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (b.count - a.count) || a.kind.localeCompare(b.kind))
}

/** Newest-first events, tolerant of a half-written last line. */
export function readActivity(
  home: string,
  { env = process.env, limit = 50, kinds, offset = 0 }: ReadActivityOptions = {},
): ActivityReadResult {
  const file = activityPath(home, env)
  const path = file
  const capped = Math.max(1, Math.min(Number(limit) || 50, 200))
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  const wanted = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null
  if (!existsSync(file)) {
    return { ok: true, items: [], total: 0, matched: 0, offset: start, limit: capped, next: null, kinds: [], path }
  }
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return { ok: false, items: [], total: 0, matched: 0, offset: start, limit: capped, next: null, kinds: [], path }
  }
  const items: ActivityItem[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (parsed && typeof parsed === 'object' && typeof (parsed as { kind?: unknown }).kind === 'string') {
        items.push(parsed as ActivityItem)
      }
    } catch {
      // A torn line means the process died mid-append; earlier events are still valid.
    }
  }
  const total = items.length
  const kindCounts = summarizeKinds(items)
  const newestFirst = items.reverse()
  const filtered = wanted ? newestFirst.filter((item) => wanted.has(String(item.kind ?? ''))) : newestFirst
  const matched = filtered.length
  const page = filtered.slice(start, start + capped)
  const next = start + page.length < matched ? start + page.length : null
  return { ok: true, items: page, total, matched, offset: start, limit: capped, next, kinds: kindCounts, path }
}
