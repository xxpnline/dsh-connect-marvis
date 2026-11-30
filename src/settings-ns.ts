/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Which settings namespace this plugin is allowed to publish.
 *
 * DSH's settings service derives a namespace from the Loader entry id, not from the plugin:
 * `describe()` reports `ns: entry.options.id` for every entry that carries a readable Config
 * schema, and the models page then looks a provider up with an *exact* match on
 * `namespaces.get(entry.settingsNs)`. A provider whose `settingsNs` names a namespace the host
 * never publishes is filtered out of all three lists on that page (configured, configurable and
 * addable), so it disappears without an error anywhere.
 *
 * That is exactly what happened before v1.16: the plugin hard-coded `marvis` / `marvis-cloud`
 * while the entry id is `dsh-connect-marvis`, so the provider existed in the model picker and
 * nowhere in the settings UI. The fix is to ask the Loader for the id it actually assigned.
 *
 * `ctx.fiber.entry` is added by the Loader, not by Cordis itself, so it is absent on hosts that
 * mount a plugin without a Loader entry (a bare test harness, or `ctx.plugin()` called directly).
 * The fallbacks therefore stay: they are only reached in those harnesses.
 */

export const FALLBACK_SETTINGS_NAMESPACE = 'marvis'

/** The slice of a Cordis context this module reads. Deliberately structural. */
export interface SettingsNamespaceContext {
  fiber?: { entry?: { options?: { id?: string } } }
}

/**
 * The namespace the host will actually serve for this plugin.
 *
 * @param ctx - the plugin context handed to `apply()`.
 * @param fallback - value used when the host does not expose a Loader entry id.
 */
export function settingsNamespaceOf(
  ctx: SettingsNamespaceContext | null | undefined,
  fallback: string = FALLBACK_SETTINGS_NAMESPACE,
): string {
  const id = ctx?.fiber?.entry?.options?.id
  return typeof id === 'string' && id !== '' ? id : fallback
}
