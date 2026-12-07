/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Durable "this conversation has already been reminded" marks (v1.26.6).
 *
 * WHY. The near-window reminder must fire ONCE per conversation. It was deduped by an
 * in-memory Set on the adapter, which is correct for the process and wrong across one: every
 * DSH restart forgot which conversations had been reminded, and a long session was nudged
 * again on its next message. Measured: same session id, fresh adapter → reminded again.
 *
 * Scope note, stated rather than hidden: this stores a HASH of the conversation key, never the
 * key itself and never any message text. The key is already either the host's session id or a
 * fingerprint of the first message, so nothing new is disclosed — but a hash means the file
 * cannot be read back into a transcript either.
 *
 * Failure policy: best effort. A reminder is a courtesy, so an unreadable or unwritable state
 * file must never fail a turn; the in-memory Set still bounds repeats within the process.
 *
 * @module dsh-connect-marvis/reminder-store
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'

import { readState, stateDir, writeState } from './state-store.js'

/** How many conversations are remembered. Old marks fall off oldest-first. */
export const REMINDER_MARKS_MAX = 500

interface ReminderState {
  version: 1
  /** Hash → the unix ms when the reminder fired. Insertion order is the eviction order. */
  marks: Record<string, number>
}

function emptyState(): ReminderState {
  return { version: 1, marks: {} }
}

/** The file this module owns under the configured state directory. */
export function reminderMarksPath(options: { home?: string; env?: NodeJS.ProcessEnv; config?: { stateDir?: string } } = {}): string {
  const dir = options.config?.stateDir || stateDir({ home: options.home, env: options.env })
  return join(dir, 'context-reminders.json')
}

/** One-way mark for a conversation key; the key itself never touches the disk. */
export function reminderMarkOf(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 32)
}

/**
 * Create the durable reminder ledger.
 *
 * @param options - state location; resolved per call so a settings change is picked up.
 * @returns a handle with `has` and `mark`, both of which never throw.
 */
export function createReminderStore(options: () => { home?: string; env?: NodeJS.ProcessEnv; config?: { stateDir?: string } }): {
  has: (key: string) => boolean
  mark: (key: string) => void
} {
  return {
    has(key: string): boolean {
      try {
        const mark = reminderMarkOf(key)
        const state = readState(reminderMarksPath(options()), emptyState()) as ReminderState
        return typeof state?.marks?.[mark] === 'number'
      } catch {
        // An unreadable ledger means "we do not know", and reminding twice is better than
        // never reminding at all — but only in this process; the caller still has its Set.
        return false
      }
    },
    mark(key: string): void {
      try {
        const path = reminderMarksPath(options())
        // A corrupt ledger is recoverable: the marks only prevent REPEATS, so starting over
        // costs at most one extra reminder. Reading it unguarded made `mark` throw into the
        // outer catch and write nothing at all — so a damaged file meant the reminder repeated
        // forever, the exact failure this module exists to stop (caught by R-M03).
        let state: ReminderState
        try {
          state = readState(path, emptyState()) as ReminderState
        } catch {
          state = emptyState()
        }
        const marks = { ...(state?.marks ?? {}) }
        marks[reminderMarkOf(key)] = Date.now()
        // Evict oldest-first so a long-lived process cannot grow the file forever.
        const keys = Object.keys(marks)
        if (keys.length > REMINDER_MARKS_MAX) {
          for (const stale of keys.slice(0, keys.length - REMINDER_MARKS_MAX)) delete marks[stale]
        }
        writeState(path, { version: 1, marks })
      } catch {
        // Best effort: see the module comment.
      }
    },
  }
}
