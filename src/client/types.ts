/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/** V3 client foundation: frozen constants + shared local types/guards. */
export const PACKAGE_ID = 'dsh-connect-marvis'
export const SECTION_SLOT = 'settings.section'
export const ICON_SLOT = 'settings.section.icon'
export const SECTION_ORDER = 34
export const SUMMARY_PATH = '/marvis/summary'
export const SNAPSHOTS_PATH = '/marvis/snapshots'
export const USAGE_PATH = '/marvis/usage-days'
export const MODELS_PATH = '/marvis/models'
export const CAPABILITIES_PATH = '/marvis/capabilities'
export const DIAGNOSTICS_PATH = '/marvis/diagnostics'
export const ACTION_USE = '/marvis/account-use'
export const ACTION_REMOVE = '/marvis/account-remove'
export const ACTION_TEST = '/marvis/account-test'
export const ACTION_REFRESH = '/marvis/account-refresh'
export const ACTION_BATCH = '/marvis/accounts-test-batch'
export const ACTION_EXPORT = '/marvis/accounts-export'
export const ACTION_IMPORT = '/marvis/accounts-import'
export const ACTION_REDETECT = '/marvis/accounts-redetect'
export const ACTIVITY_PATH = '/marvis/activity'
export const POOL_PATH = '/marvis/pool'
// v1.15: the cloud vault is the only account surface the console shows, so its two reads
// belong in the same table as the rest instead of being hard-coded in the panel.
export const CLOUD_ACCOUNTS_PATH = '/marvis/cloud-accounts'
export const CLOUD_WALLETS_PATH = '/marvis/cloud-wallets'
// v1.16: the bench table lives in `<stateDir>/cloud-pool.json`, not in the vault -- losing it
// only costs one more failed call, so the panel reads it on its own and a missing route
// degrades to "nobody is paused" instead of failing the account list.
export const CLOUD_POOL_PATH = '/marvis/cloud-pool'
export const ACTION_POOL = '/marvis/pool-policy'
// v1.24.36: the near-window reminder is a provider setting, not a pool file. The console
// writes it through the same loopback action path, and the settings service persists it.
export const ACTION_CONTEXT_WARN = '/marvis/context-warn'
// v1.25.0: the overflow-rescue toggle is the same kind of provider setting.
export const ACTION_CONTEXT_RESCUE = '/marvis/context-rescue'
export const REFRESH_MS = 5 * 60 * 1000
export const PILL_SLOT = 'conversation.input.right'
export const LABEL_SLOT = 'conversation.input.model.label'
export const PILL_ORDER = 4
// The ambient row under the composer card (a LIST slot). The host's own stats line sits
// at order 0 and the three connector plugins all took 10/11, so 12 lands after them.
export const DOCK_SLOT = 'conversation.composer.dock'
export const DOCK_ORDER = 12

// An entry in the model picker's root menu (a LIST slot declared by
// `conversation.input.model`). Last in the menu, after the shipped agent-team toggle.
export const OPTIONS_SLOT = 'conversation.input.model.options'
export const OPTIONS_ORDER = 20
// Test-only switch (Gate 0 three-state experiment): skip the model.label registration entirely.
export const MODEL_LABEL_OFF = typeof globalThis !== 'undefined' && (globalThis as { __DCM_MODEL_LABEL_OFF__?: boolean }).__DCM_MODEL_LABEL_OFF__ === true

export const inject = ['slots']

export type LocaleId = 'zh' | 'en'

/** Copy surface: every key is a string; common keys are explicit for callers. */
export interface Copy {
  [key: string]: string
  nav: string
  title: string
  subtitle: string
  refresh: string
  refreshing: string
  connection: string
  ready: string
  noToken: string
  auth: string
  unreachable: string
  agentNotReady: string
  unknown: string
  insufficient: string
  noData: string
  snapshot: string
  snapshotEmpty: string
  effortUnavailable: string
  effortMissing: string
  justNow: string
  minutesAgo: string
  hoursAgo: string
  daysAgo: string
  usageEmpty: string
  poolPolicySaved: string
  actionOk: string
  actionFailed: string
  batchResult: string
  importResult: string
  exportDone: string
  redetectResult: string
  pillTooltip: string
}

export type SlotDispose = (() => void) | { dispose(): void } | null | undefined

export interface SlotSpec {
  name: string
  id: string
  order?: number
  priority?: number
  label?: () => string
  inject?: () => Record<string, unknown>
}

export interface ClientContext {
  slots: {
    inject(name: string, factory: () => SlotDispose): unknown
    register(spec: SlotSpec, component: unknown): unknown
  }
  effect?: (fn: () => () => void) => void
  get?: (name: string) => unknown
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Props shapes shared by the four injected components (local typing, no cross-file imports). */
export interface ModelLabelProps {
  provider?: unknown
  session?: unknown
  model?: unknown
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

export interface PollerLike<T> {
  tick(): Promise<void>
  latest(): T | null
  stop(): void
}
