/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/** Selection state + label helpers from lib/client.js:497-578,613-624,1801-1809,1963-1968. */
import { copy } from './locale.js'
import { isRecord } from './types.js'

export interface ModelLabelProps {
  provider?: unknown
  session?: unknown
  model?: unknown
  /**
   * Where the host is painting this label: `trigger` (the composer button), `menu` (the
   * compact row) or `option` (one line per model in the picker). Only `trigger` names a
   * single choice, so it is the only placement where a per-account suffix is truthful.
   */
  placement?: unknown
  selected?: unknown
}

export interface SelectionInfo {
  provider: string
  model: string | null
  reasoningEffort: string | null
  source: string
}

export interface WalletInfo {
  avail?: unknown
  total?: unknown
  remainingPct?: unknown
}

interface TextLike {
  [key: string]: string | undefined
  effortMissing: string
}

let activeProviderId: string | null = null
let activeModelName: string | null = null
let activeEffort: string | null = null
let selectionListeners: ((providerId: string | null) => void)[] = []

function notifySelection(): void {
  const list = selectionListeners.slice()
  for (let i = 0; i < list.length; i += 1) {
    try {
      const entry = list[i]
      if (entry) entry(activeProviderId)
    } catch (error) {
      /* a broken listener must not break the label row */
    }
  }
}

/** @returns function(): void unsubscribe */
export function subscribeSelection(listener: (providerId: string | null) => void): () => void {
  selectionListeners.push(listener)
  return function () {
    const index = selectionListeners.indexOf(listener)
    if (index >= 0) selectionListeners.splice(index, 1)
  }
}

/** @returns true when the selection actually changed */
export function recordModelSelection(props?: ModelLabelProps | null): boolean {
  if (!props || props.selected !== true) return false
  const next = providerIdOf(props)
  const name = modelNameOf(props)
  const effort = modelEffortOf(props)
  if (next === activeProviderId && name === activeModelName && effort === activeEffort) return false
  activeProviderId = next
  activeModelName = name
  activeEffort = effort
  notifySelection()
  return true
}

/** Model display name from the label props (`null` when the row has none). */
export function modelNameOf(props?: ModelLabelProps | null): string | null {
  if (!props || !props.model) return null
  const model = isRecord(props.model) ? props.model : null
  if (!model) return null
  const name = model.name || model.displayName || model.id
  return name ? String(name) : null
}

/** Effort of the *selected* row, e.g. `high`; `null` when the provider has no levels. */
export function modelEffortOf(props?: ModelLabelProps | null): string | null {
  const model = props && props.model && isRecord(props.model) ? props.model : null
  const reasoning = model && model.reasoning && isRecord(model.reasoning) ? model.reasoning : null
  if (!reasoning) return null
  const effort = reasoning.defaultEffort || reasoning.effort || null
  return effort ? String(effort) : null
}

/** What the composer is actually pointed at — observed, not guessed. */
export function liveSelection(): SelectionInfo | null {
  if (!activeProviderId) return null
  return { provider: activeProviderId, model: activeModelName, reasoningEffort: activeEffort, source: 'client' }
}

export function activeSelection(): string | null {
  return activeProviderId
}

/** Both cloud and local providers are ours: the capsule and the dock belong to either. */
export const MARVIS_PROVIDERS = ['marvis', 'marvis-cloud']

export function isMarvisProvider(id: string | null | undefined): boolean {
  return typeof id === 'string' && MARVIS_PROVIDERS.indexOf(id) >= 0
}

/** Capsule visibility: only when the conversation's selected provider is marvis. */
export function shouldShowPill(): boolean {
  return isMarvisProvider(activeProviderId)
}

export function providerIdOf(props?: ModelLabelProps | null): string | null {
  if (!props) return null
  if (props.provider && isRecord(props.provider) && props.provider.id) return String(props.provider.id)
  if (props.session && isRecord(props.session) && props.session.provider && isRecord(props.session.provider) && props.session.provider.id) {
    return String(props.session.provider.id)
  }
  return null
}

/**
 * Model-label text. Owner row renders our brand + effort; every other provider
 * must render the host-equivalent name (never null: that erases the model name).
 */
export function labelText(props?: ModelLabelProps | null): string {
  const model = props && props.model && isRecord(props.model) ? props.model : null
  if (!isMarvisProvider(providerIdOf(props))) return model && model.name ? String(model.name) : ''
  // Marvis has no reasoning-effort setting, so the replacement cell shows brand + real name.
  return model && model.name ? 'Marvis · ' + String(model.name) : 'Marvis'
}

/**
 * The badge text the host would have painted next to a model name.
 *
 * `renderSlot` is given the host `fallback` (a `<Tag>` wrapped in a span) but our component
 * wins the `single` slot for *every* provider, so whenever a non-Marvis row renders we have to
 * reproduce what the host would have shown (audit-client-ui F1). Only the plain string form is
 * reproduced: a locale reference or a React node is left to the fallback rather than guessed.
 */
export function modelBadgeText(props?: ModelLabelProps | null): string {
  const model = props && props.model && isRecord(props.model) ? props.model : null
  const badge = model && isRecord(model.badge) ? model.badge : null
  if (!badge || typeof badge.text !== 'string') return ''
  return badge.text
}

export function modelCardHint(selection: unknown, text: TextLike): string {
  if (!selection || !isRecord(selection) || !selection.provider) return '—'
  if (isMarvisProvider(String(selection.provider)) && !selection.reasoningEffort) return text.effortMissing
  return selection.reasoningEffort ? String(selection.reasoningEffort) : String(selection.provider)
}

export function modelLabelTitle(props?: ModelLabelProps | null): string | null {
  return isMarvisProvider(providerIdOf(props)) ? copy().effortUnavailable : null
}

/** __test reset (lib/client.js:1963-1968). */
export function resetSelection(): void {
  activeProviderId = null
  activeModelName = null
  activeEffort = null
  selectionListeners = []
}
