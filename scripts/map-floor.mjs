// Shared floor logic for the migration map (GATE0-CLOUD-REVIEW R6).
//
// The runtime set may grow when a new provider adds modules, but it must never shrink: a
// deleted map entry would silently drop a module from the build while every gate still
// printed OK. A static floor (the old `RUNTIME_FLOOR = 31`) does not catch that once the set
// has grown past it, so the floor is now an explicit high-water mark stored in the map.
//
// `approvedRuntimeTotal` is the count a human signed off on. Lowering it is a deliberate act
// that has to be made in the map itself (and shows up in review as a diff on that field),
// which is exactly the friction we want.

/** Lowest runtime set ever approved: v0.6.0's 30 node modules + 1 client bundle. */
export const HISTORICAL_FLOOR = 31

/**
 * Resolve the floor a map must not fall below.
 * @param {{approvedRuntimeTotal?: unknown, runtimeTotal?: unknown}} map
 * @returns {number}
 */
export function runtimeFloor(map) {
  const approved = Number(map?.approvedRuntimeTotal)
  if (Number.isSafeInteger(approved) && approved >= HISTORICAL_FLOOR) return approved
  // Older maps predate the field; the historical floor is the only safe assumption.
  return HISTORICAL_FLOOR
}

/**
 * Check one map against its own floor.
 * @param {{approvedRuntimeTotal?: unknown, runtimeTotal?: unknown, entries?: unknown}} map
 * @returns {string[]} problems, empty when the map is consistent
 */
export function mapFloorProblems(map) {
  const problems = []
  const total = Number(map?.runtimeTotal)
  const floor = runtimeFloor(map)
  if (!Number.isSafeInteger(total) || total < HISTORICAL_FLOOR) {
    problems.push(`runtimeTotal ${map?.runtimeTotal} is not a safe integer >= ${HISTORICAL_FLOOR}`)
    return problems
  }
  if (total < floor) {
    problems.push(`runtimeTotal ${total} < approvedRuntimeTotal ${floor} (a runtime module was removed)`)
  }
  if (!Array.isArray(map?.entries)) {
    problems.push('entries is not an array')
    return problems
  }
  if (map.entries.length !== total) {
    problems.push(`entries ${map.entries.length} != runtimeTotal ${total}`)
  }
  return problems
}
