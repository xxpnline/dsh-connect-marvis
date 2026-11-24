// Shared floor logic for the migration map.
//
// History: v0.7 added a cloud provider, growing the runtime set 31 -> 38. The old
// `RUNTIME_FLOOR = 31` was a static number, so once the set grew past it, deleting one of the
// new modules still satisfied every gate. The floor therefore became an explicit high-water
// mark (`approvedRuntimeTotal`) stored in the map.
//
// Review round 2 showed the first version of that idea was still too permissive: deleting the
// field, setting it to null, to 31, or to a non-number all made `runtimeFloor()` silently fall
// back to the historical floor, and the gates passed again. A missing or malformed approval is
// not "no opinion" — it is an unsigned map, and an unsigned map must not build. Only a real
// integer >= HISTORICAL_FLOOR counts as an approval; anything else is a problem.
//
// The reverse direction matters just as much: adding `src/cloud-orphan.ts` without a map entry
// used to pass all four gates. Every runtime source module must be accounted for, and every map
// entry must have a source file. Both directions are checked here so every gate agrees.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { APPROVED_RUNTIME_MODULES, APPROVED_RUNTIME_TOTAL, INDIRECTLY_TESTED_MODULES } from './approved-modules.mjs'

/** Lowest runtime set ever approved: v0.6.0's 30 node modules + 1 client bundle. */
export const HISTORICAL_FLOOR = 31

/**
 * Resolve the approved floor. There is no fallback: an unsigned map returns NaN so callers
 * report a problem instead of silently trusting the historical minimum.
 * @param {{approvedRuntimeTotal?: unknown}} map
 * @returns {number} the approved count, or NaN when the map carries no valid approval
 */
export function runtimeFloor(map) {
  const approved = map?.approvedRuntimeTotal
  if (typeof approved !== 'number' || !Number.isSafeInteger(approved) || approved < HISTORICAL_FLOOR) {
    return Number.NaN
  }
  return approved
}

/**
 * Map entries that describe a runtime module (as opposed to the client bundle glob).
 * @param {{entries?: unknown}} map
 * @returns {Array<{from: string, to: string, status: string}>}
 */
function runtimeEntries(map) {
  const entries = Array.isArray(map?.entries) ? map.entries : []
  return entries.filter((e) => e && typeof e.to === 'string' && !e.to.includes('*'))
}

/**
 * Every `src/*.ts` runtime module must have a map entry. `src/client/**` and the two V0
 * scaffolding entry files are covered by the client glob / are entries themselves.
 * @param {{entries?: unknown}} map
 * @param {string} root repository root
 * @returns {string[]} unmapped module names
 */
export function unmappedSources(map, root = process.cwd()) {
  const srcDir = resolve(root, 'src')
  if (!existsSync(srcDir)) return []
  const mapped = new Set(
    runtimeEntries(map).map((e) => basename(e.to).replace(/\.tsx?$/, ''))
  )
  const problems = []
  for (const file of readdirSync(srcDir)) {
    if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue
    const name = file.replace(/\.ts$/, '')
    if (!mapped.has(name)) problems.push(`src/${file}`)
  }
  return problems
}

/**
 * Every map entry must have a source file (the client glob is exempt).
 * @param {{entries?: unknown}} map
 * @param {string} root repository root
 * @returns {string[]} entries whose source is missing
 */
export function missingSources(map, root = process.cwd()) {
  const problems = []
  for (const entry of runtimeEntries(map)) {
    if (typeof entry.to !== 'string' || entry.to.length === 0) {
      problems.push(`entry with no target (from ${String(entry.from)})`)
      continue
    }
    if (!existsSync(resolve(root, entry.to))) problems.push(entry.to)
  }
  return problems
}

/**
 * Check one map against its own floor, in both directions.
 * @param {{approvedRuntimeTotal?: unknown, runtimeTotal?: unknown, entries?: unknown}} map
 * @param {{root?: string}} [options]
 * @returns {string[]} problems, empty when the map is consistent
 */
export function mapFloorProblems(map, options = {}) {
  const root = options.root ?? process.cwd()
  const problems = []
  const total = Number(map?.runtimeTotal)
  const floor = runtimeFloor(map)

  if (Number.isNaN(floor)) {
    problems.push(
      `approvedRuntimeTotal ${JSON.stringify(map?.approvedRuntimeTotal)} is not an approved integer >= ${HISTORICAL_FLOOR} (an unsigned map must not build)`
    )
  }
  if (!Number.isSafeInteger(total) || total < HISTORICAL_FLOOR) {
    problems.push(`runtimeTotal ${map?.runtimeTotal} is not a safe integer >= ${HISTORICAL_FLOOR}`)
    return problems
  }
  if (!Number.isNaN(floor) && total < floor) {
    problems.push(`runtimeTotal ${total} < approvedRuntimeTotal ${floor} (a runtime module was removed)`)
  }
  if (!Array.isArray(map?.entries)) {
    problems.push('entries is not an array')
    return problems
  }
  if (map.entries.length !== total) {
    problems.push(`entries ${map.entries.length} != runtimeTotal ${total}`)
  }

  // The anchor: the approved set lives in `approved-modules.mjs`, not in the map. Comparing by
  // NAME (not count) is what catches a same-count swap (ATTACK M2) and a delete-the-feature edit
  // that also lowers the high-water mark (ATTACK Y). `approvedRuntimeTotal` must agree with the
  // code anchor too, so lowering it in the JSON alone is a mismatch rather than a new truth.
  const mappedNames = new Set(runtimeEntries(map).map((e) => basename(e.to).replace(/\.tsx?$/, '')))
  const approvedNames = new Set(APPROVED_RUNTIME_MODULES)
  const removed = [...approvedNames].filter((n) => !mappedNames.has(n))
  const added = [...mappedNames].filter((n) => !approvedNames.has(n))
  if (removed.length > 0) {
    problems.push(`approved modules missing from the map: ${removed.join(', ')} (the approved set is anchored in scripts/approved-modules.mjs)`)
  }
  if (added.length > 0) {
    problems.push(`map modules that are not approved: ${added.join(', ')} (add them to scripts/approved-modules.mjs in the same commit)`)
  }
  if (!Number.isNaN(floor) && floor !== APPROVED_RUNTIME_TOTAL) {
    problems.push(
      `approvedRuntimeTotal ${floor} != ${APPROVED_RUNTIME_TOTAL} (${APPROVED_RUNTIME_MODULES.length} approved modules + client bundle in scripts/approved-modules.mjs)`
    )
  }

  const unmapped = unmappedSources(map, root)
  if (unmapped.length > 0) {
    problems.push(`source modules with no map entry: ${unmapped.join(', ')}`)
  }
  const missing = missingSources(map, root)
  if (missing.length > 0) {
    problems.push(`map entries with no source file: ${missing.join(', ')}`)
  }
  return problems
}
