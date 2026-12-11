/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
// V3 client index.tsx — lead 独占草稿（机械迁移 lib/client.js:13-26, 27-56, 1856-1996）
// 三席交付后 cp 到 P/src/client/index.tsx。具名导出（spike GO，禁止 export default factory）。
import { PACKAGE_ID, SECTION_SLOT, ICON_SLOT, SECTION_ORDER, PILL_SLOT, LABEL_SLOT, PILL_ORDER, DOCK_SLOT, DOCK_ORDER, OPTIONS_SLOT, OPTIONS_ORDER, REFRESH_MS, MODEL_LABEL_OFF, SUMMARY_PATH, MODELS_PATH, CAPABILITIES_PATH, DIAGNOSTICS_PATH } from './types.js'
import { COPY, copy, copyKeys, copyValue, readLocaleService, setHostLocale } from './locale.js'
import { formatText, formatBalance, formatPercent, formatDays, formatCompact, formatFull, connectionText, cloudUsable, errorIsStale, diagnosticsText, relativeTime, usageDays, shortDate } from './format.js'
import { createPoller, MarvisClientError, describeError, fetchJson, postJson, readAll, readFailures } from './data.js'
import { recordModelSelection, activeSelection, liveSelection, shouldShowPill, providerIdOf, subscribeSelection, labelText, modelCardHint, modelLabelTitle, modelBadgeText, resetSelection, isMarvisProvider } from './selection.js'
import { CSS, STYLE_ID, installStyles } from './styles.js'
import { TabBar, Card, Row, Section, ActionResult, LoadError, PanelBoundary, Modal, EmptyState, PartialLoad } from './ui.js'
import { UsageTrend, ProgressBar, Sparkline, trendTicks } from './charts.js'
import { TABS, SettingsPage, connectionState } from './shell.js'
import { Pill, PillPanel, ModelLabel, SectionIcon, neighbourOrder, pillText, pillTitle } from './capsule.js'
import { ComposerDock, ModelMenuAccounts, MailboxPanel, MailboxBody, readAccounts, readHealth, healthLine, badgeText, dateText, clockText, publishAccounts, useCloudVault } from './composer.js'
import { OverviewTab, cloudDefaultModel, fundedCount, healthView, walletTotal } from './panels/overview.js'
import { CloudPanel } from './panels/cloud.js'
import { AccountsTab } from './panels/accounts.js'
import { AccountTable, AddAccountForm, addAccountPayload, draftReady, DEFAULT_GATEWAY_PORT } from './panels/accounts-parts.js'
import { ActivityRows, ActivitySection, activityKindCounts, activityNextOffset, activityQuery, downloadActivity } from './panels/activity.js'
import { ModelsTab } from './panels/models.js'
import { CapabilitiesTab } from './panels/capabilities.js'
import { policySwitchRow } from './panels/policy-row.js'
import { DiagnosticsTab } from './panels/diagnostics.js'
import { accountLine, exhaustedCredits, readCredits, creditText } from './panels/cloud-parts.js'
import { AutoSwitchPanel, readPolicy as readSwitchPolicy, readPolicyFile } from './panels/switch-panel.js'
import { mergeDraft, dirtyKeys, toggleDraftField } from './draft.js'

export const inject = ['slots']

interface SlotSpecLike {
  name: string
  id: string
  order?: number
  priority?: number
  label?: () => string
  inject?: () => Record<string, unknown>
}
interface SlotDisposer {
  dispose?: () => void
}
type Disposer = (() => void) | SlotDisposer
interface ClientCtx {
  slots: {
    inject(name: string, factory: () => unknown): (() => void) | undefined
    register(spec: SlotSpecLike, component: unknown): () => void
  }
  effect?: (fn: () => () => void) => unknown
  get?: (name: string) => unknown
}
interface StyleParent {
  removeChild?: (node: unknown) => void
}
interface StyleLike {
  parentNode?: StyleParent
}

export function apply(ctx: ClientCtx): void {
  setHostLocale(readLocaleService(ctx))
  const disposers: Disposer[] = []
  const styleNode = installStyles()

  function disposeAll(): void {
    while (disposers.length) {
      const dispose = disposers.pop()
      try {
        if (typeof dispose === 'function') dispose()
        else if (dispose && typeof dispose.dispose === 'function') dispose.dispose()
      } catch (_error) {
        /* best effort */
      }
    }
    try {
      const node = styleNode as StyleLike | null
      if (node && node.parentNode && typeof node.parentNode.removeChild === 'function') {
        node.parentNode.removeChild(styleNode)
      }
    } catch (_error) {
      /* best effort */
    }
  }

  function registerSlot(slotName: string, spec: SlotSpecLike, component: unknown): void {
    try {
      const dispose = ctx.slots.inject(slotName, () => ctx.slots.register(spec, component))
      if (dispose) disposers.push(dispose)
    } catch (error) {
      try {
        if (typeof console !== 'undefined' && console.warn) console.warn('[' + PACKAGE_ID + '] ' + slotName + ' registration failed:', error)
      } catch (_ignored) {
        /* nothing to do */
      }
    }
  }

  registerSlot(
    SECTION_SLOT,
    {
      name: SECTION_SLOT,
      id: PACKAGE_ID,
      order: neighbourOrder(SECTION_ORDER),
      label: () => copy().nav,
      inject: () => ({ copy: copy(), surface: 'settings' }),
    },
    SettingsPage,
  )
  registerSlot(ICON_SLOT, { name: ICON_SLOT, id: PACKAGE_ID }, SectionIcon)
  registerSlot(PILL_SLOT, { name: PILL_SLOT, id: PACKAGE_ID + '-pill', order: PILL_ORDER }, Pill)
  // The ambient composer row: same information as the capsule, but always visible while
  // the conversation is on a Marvis provider, so the reading is not hidden behind a click.
  registerSlot(DOCK_SLOT, { name: DOCK_SLOT, id: PACKAGE_ID + '-dock', order: DOCK_ORDER }, ComposerDock)
  // The account choice inside the model picker: the host lists models, not who pays.
  registerSlot(OPTIONS_SLOT, { name: OPTIONS_SLOT, id: PACKAGE_ID + '-options', order: OPTIONS_ORDER }, ModelMenuAccounts)
  // `single` slot: the LOWEST priority paints, and the connector plugins register far below the
  // host (-105 workbuddy, -102 trae, -101 qoder). Lowering ours under theirs would fix our row by
  // erasing *their* rows' rate/promo badges — a zero-sum trade, so -1 stays. What the composer
  // shows for a Marvis model is that occupant's `model.name`, which comes from our own catalogue
  // (src/cloud-models.ts); naming is fixed THERE, where one change helps every occupant.
  if (!MODEL_LABEL_OFF) registerSlot(LABEL_SLOT, { name: LABEL_SLOT, id: PACKAGE_ID + '-model-label', priority: -1 }, ModelLabel)

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAll)
  }
}

// __test：54 键逐字对应 lib/client.js:1928-1993（契约 §2）
export const __test = {
  MarvisClientError, describeError, fetchJson, postJson, formatText, LoadError, PanelBoundary, Modal, EmptyState,
  formatBalance, formatPercent, formatDays,
  copyKeys, copyValue, connectionText, cloudUsable, errorIsStale, COPY,
  SUMMARY_PATH, MODELS_PATH, CAPABILITIES_PATH, DIAGNOSTICS_PATH,
  TABS, SECTION_SLOT, ICON_SLOT, CSS, STYLE_ID,
  modelCardHint, modelLabelTitle, refreshMs: REFRESH_MS,
  PILL_SLOT, LABEL_SLOT, pillText, pillTitle,
  formatFull, formatCompact, shouldShowPill, recordModelSelection,
  activeSelection, liveSelection, subscribeSelection, resetSelection,
  labelText, providerIdOf, createPoller,
  TabBar, Card, Row, Section, OverviewTab, AccountsTab, ModelsTab,
  CapabilitiesTab, DiagnosticsTab, SettingsPage, UsageTrend, ProgressBar, connectionState,
  Sparkline, ActionResult, Pill, PillPanel, ModelLabel,
  relativeTime, usageDays, shortDate,
  ComposerDock, MailboxPanel, MailboxBody, readAccounts, readHealth,
  healthLine, badgeText, dateText, clockText, DOCK_SLOT, DOCK_ORDER, ModelMenuAccounts, OPTIONS_SLOT,
  isMarvisProvider,
  // v1.2 panel upgrade seams (diagnostics checks, capability rows, account table + add form).
  addAccountPayload, draftReady, AccountTable, AddAccountForm, DEFAULT_GATEWAY_PORT,
  // v1.3 seams (cloud table rows, overview health card).
  healthView, accountLine,
  // v1.4 save-step seams: the switch row and the pure draft helpers behind it.
  policySwitchRow, mergeDraft, dirtyKeys, toggleDraftField,
  // v1.6 seams: the per-read failure list and the banner that draws it.
  PartialLoad, readAll, readFailures,
  // v1.7 seam: the activity list, which now renders view-setting rows too.
  ActivityRows,
  // v1.9 seams: kind chips + paging for the activity log.
  ActivitySection, activityKindCounts, activityNextOffset, activityQuery,
  // v1.10 seams: the copyable report, the exported log, and the axis tick policy.
  diagnosticsText, downloadActivity, trendTicks,
  // v1.15 seams: the pooled credit math and the per-row credit projection.
  walletTotal, readCredits, creditText,
  // v1.15.1 seam: the cloud catalogue's default model, which the overview card falls back to.
  cloudDefaultModel,
  // v1.16.2 seam: the settings nav glyph, which has no text of its own to assert on.
  SectionIcon,
  // v1.19 seam: the vault cache behind the model-label tail. Normally written by useCloudVault;
  // the harness has no effects, so the tests fill it through the same function the live path uses.
  publishAccounts,
  // v1.21 seam: the host badge our single-slot label replaces for every foreign provider.
  modelBadgeText,
  // v1.22 seam: the auto-switch panel that finally made the policy row reachable again.
  AutoSwitchPanel, readSwitchPolicy, readPolicyFile,
  // v1.24.32 seam: the wallet answer that owns the badge, and the card that counts funded rows.
  exhaustedCredits, fundedCount, CloudPanel,
}
