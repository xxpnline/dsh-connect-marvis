/**
 * Cloud provider configuration: the switch and the namespace.
 *
 * Kept separate from `config.ts` on purpose. `normalizeConfig` is a frozen contract with a
 * 21-field default table and its own test matrix; adding cloud fields there would change
 * that table's shape and force edits in tests that have nothing to do with the cloud path.
 * The cloud provider therefore reads its own optional flags and defaults to ON, so an
 * upgrade needs no configuration at all.
 */

/** Settings namespace for the cloud provider's model picker (must differ from `marvis`). */
export const CLOUD_SETTINGS_NAMESPACE = 'marvis-cloud'

export interface CloudConfigInput {
  /** Explicit off-switch. Accepts `false`, `'0'`, `'off'`, `'false'`, `'no'` in the env var. */
  cloudEnabled?: boolean | string
}

const FALSY = new Set(['0', 'false', 'off', 'no', 'disabled'])

function isFalsy(value: unknown): boolean {
  if (value === false) return true
  if (typeof value === 'number') return value === 0
  if (typeof value === 'string') return FALSY.has(value.trim().toLowerCase())
  return false
}

/**
 * Decide whether to register the cloud provider.
 *
 * Order: explicit config field wins, then `MARVIS_CLOUD_ENABLED`, then default ON. The
 * provider is additive — leaving it on cannot break the local gateway path, because a
 * registration failure is caught and logged at the call site.
 */
export function cloudEnabled(
  config: unknown,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = config && typeof config === 'object' ? (config as Record<string, unknown>) : {}
  const explicit = raw.cloudEnabled
  if (explicit !== undefined && explicit !== null) return !isFalsy(explicit)
  const fromEnv = env.MARVIS_CLOUD_ENABLED
  if (fromEnv !== undefined && fromEnv !== '') return !isFalsy(fromEnv)
  return true
}

/** Provider id exposed to DSH. Distinct from `marvis` so both routes can coexist. */
export const CLOUD_PROVIDER = 'marvis-cloud'
