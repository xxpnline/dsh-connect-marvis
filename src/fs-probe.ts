/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Filesystem probes the diagnostics tab asks about (v1.9.0).
 *
 * These three used to live inside `web-routes-console.ts`, which is the largest module the
 * structure gate watches (465 of 500 lines). They are the only part of that file that touches
 * the disk directly, and they are the part a reader has to reason about most carefully: each
 * one answers "can we trust this path" rather than "what does this path say". Moving them out
 * keeps the route module about payloads.
 *
 * Behaviour is unchanged from v1.8.0 — the same walk, the same reasons, the same fallbacks.
 * Nothing here throws: a probe that cannot answer reports the reason instead.
 */
import { accessSync, constants as fsConstants, existsSync, statSync } from 'node:fs'

import { readSnapshots } from './snapshots.js'

export interface WriteProbe {
  ok: boolean
  probed: string
  pending: boolean
  reason?: 'missing' | 'not-a-directory' | 'not-writable'
}

/**
 * Can the plugin write into `dir`?
 *
 * A state directory that does not exist yet is not a failure: `writeState` creates it with
 * `mkdirSync(recursive)`. What matters is the nearest existing ancestor: it must be a
 * directory and it must be writable. Walking up means a fresh profile passes while a path
 * routed through a regular file (`<file>/state`) still fails, which is exactly the case a
 * user hits after a bad `stateDir`.
 */
export function canWrite(dir: string): WriteProbe {
  const target = String(dir ?? '').trim()
  if (!target) return { ok: false, probed: '', pending: false, reason: 'missing' }
  let probe = target
  let pending = false
  for (let hops = 0; hops < 16; hops += 1) {
    if (existsSync(probe)) break
    const parent = dirnameOf(probe)
    if (!parent || parent === probe) return { ok: false, probed: probe, pending, reason: 'missing' }
    probe = parent
    pending = true
  }
  try {
    if (!statSync(probe).isDirectory()) return { ok: false, probed: probe, pending, reason: 'not-a-directory' }
  } catch {
    return { ok: false, probed: probe, pending, reason: 'missing' }
  }
  try {
    accessSync(probe, fsConstants.W_OK)
    return { ok: true, probed: probe, pending }
  } catch {
    return { ok: false, probed: probe, pending, reason: 'not-writable' }
  }
}

/** POSIX or Windows separators; `node:path` would also work but this keeps one import. */
function dirnameOf(file: string): string {
  const text = String(file).replace(/[\\/]+$/, '')
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
  if (cut <= 0) return cut === 0 ? text.slice(0, 1) : ''
  return text.slice(0, cut)
}

/** Newest snapshot day as epoch ms, or `null` when nothing was ever recorded. */
export function newestSnapshotAt(file: string): number | null {
  try {
    if (!existsSync(file)) return null
    const state = readSnapshots(file)
    const dates = Object.keys(state.days ?? {}).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    if (!dates.length) return null
    const newest = dates.sort().at(-1)
    const at = Date.parse(`${newest}T00:00:00.000Z`)
    return Number.isFinite(at) ? at : null
  } catch {
    return null
  }
}
