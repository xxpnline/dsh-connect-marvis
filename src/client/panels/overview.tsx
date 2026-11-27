import * as React from 'react'
import { Card } from '../ui.js'
import { UsageTrend, ProgressBar, Sparkline } from '../charts.js'
import { dash, formatBalance, formatDays, formatPercent } from '../format.js'
import { localeId } from '../locale.js'
import { activeSelection, isMarvisProvider, liveSelection, modelCardHint } from '../selection.js'

type Text = Record<string, string>

interface Selection {
  provider?: string
  model?: string | null
  reasoningEffort?: string | null
  source?: string
}
interface Wallet {
  avail?: unknown
  remainingPct?: unknown
  stale?: unknown
  estimatedDaysLeft?: unknown
  observedDays?: unknown
}
interface Budget {
  usedTokens?: unknown
  remainingTokens?: unknown
  over?: unknown
}
interface SummaryAccount {
  active?: unknown
  label?: string
}
interface Summary {
  wallet?: Wallet
  budget?: Budget
  accounts?: SummaryAccount[]
  limiter?: { active?: unknown; today429?: unknown }
  account?: {
    available?: unknown
    loggedIn?: unknown
    nickname?: string
    loginType?: string
    openidMasked?: string
    reason?: string
  }
  selection?: Selection
}
interface SnapshotPoint {
  date?: unknown
  avail?: unknown
}
interface OverviewData {
  summary?: Summary
  usage?: unknown
  snapshots?: { points?: SnapshotPoint[] }
}
interface OverviewTabProps {
  text: unknown
  data: unknown
}

/** Overview: the six cards, exactly the numbers the capsule summarises. */
export function OverviewTab(props: OverviewTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as OverviewData
  var summary = data.summary
  var wallet = summary && summary.wallet ? summary.wallet : null
  var budget = summary && summary.budget ? summary.budget : null
  var accounts = summary && summary.accounts ? summary.accounts : []
  var limiter = summary && summary.limiter ? summary.limiter : null
  var account = summary && summary.account ? summary.account : null
  var selection = summary && summary.selection ? summary.selection : null
  // The console renders in the same bundle as the composer, so when the URL carried no
  // model the composer's own selection is the honest answer; only used for marvis rows.
  var live = liveSelection()
  var activeProviderId = activeSelection()
  var activeModelName = live ? live.model : null
  var activeEffort = live ? live.reasoningEffort : null
  if ((!selection || !selection.model) && isMarvisProvider(activeProviderId) && activeModelName) {
    selection = { provider: 'marvis', model: activeModelName, reasoningEffort: activeEffort, source: 'client' }
  }
  var snapshots = data.snapshots && data.snapshots.points ? data.snapshots.points : []
  var active: SummaryAccount | null = null
  for (var index = 0; index < accounts.length; index += 1) if (accounts[index]!.active) active = accounts[index]!
  return React.createElement(
    'div',
    null,
    React.createElement(
      'div',
      { className: 'dcm-grid' },
      React.createElement(Card, {
        id: 'account',
        title: text.accountTitle,
        value:
          account && account.available
            ? account.loggedIn
              ? account.nickname || text.identityNoNickname
              : text.accountSignedOut
            : text.accountUnknown,
        hint:
          account && account.available && account.loggedIn
            ? text.identityType + ': ' + account.loginType + ' · ' + (account.openidMasked || '—')
            : account && account.reason
              ? text.accountReason + ': ' + account.reason
              : text.noData,
      }),
      React.createElement(Card, {
        id: 'balance',
        title: text.balance,
        value: wallet ? formatBalance(wallet.avail, localeId()) : '—',
        bar: wallet
          ? React.createElement(ProgressBar, {
              ui: 'marvis-bar-balance',
              value: wallet.remainingPct,
            })
          : null,
        hint: wallet
          ? formatPercent(wallet.remainingPct) + ' ' + text.percent + (wallet.stale ? ' · ' + text.stale : '')
          : text.noData,
      }),
      React.createElement(Card, {
        id: 'today',
        title: text.today,
        value: budget ? formatBalance(budget.usedTokens, localeId()) : '—',
        hint: budget
          ? text.budget + ': ' + formatBalance(budget.remainingTokens, localeId()) + (budget.over ? ' · ' + text.budgetOver : '')
          : text.noData,
      }),
      React.createElement(Card, {
        id: 'days',
        title: text.days,
        value: wallet ? formatDays(wallet.estimatedDaysLeft, text as unknown as Parameters<typeof formatDays>[1]) : '—',
        hint:
          wallet && Number(wallet.observedDays) >= 2
            ? text.observedDays!.replace('{n}', String(wallet.observedDays))
            : text.insufficient + (wallet ? ' (' + String(wallet.observedDays || 0) + '/' + 2 + ')' : ''),
      }),
      React.createElement(Card, {
        id: 'accounts',
        title: text.accounts,
        value: accounts.length ? String(accounts.length) : '—',
        hint: accounts.length ? text.accountsActive + ': ' + (dash(active ? active.label : text.accountsNone) as React.ReactNode) : text.notConfigured,
      }),
      React.createElement(Card, {
        id: 'rate',
        title: text.rateLimit,
        value: limiter && limiter.active ? String(limiter.today429 || 0) : text.normal,
        hint: limiter ? '429: ' + (dash(limiter.today429) as React.ReactNode) : text.noData,
      }),
      React.createElement(Card, {
        id: 'model',
        title: text.model,
        value: selection && selection.model ? selection.model : '—',
        hint: modelCardHint(selection, text as unknown as Parameters<typeof modelCardHint>[1]),
      }),
    ),
    React.createElement('h4', { className: 'dcm-section-title' }, text.usageTrend || text.snapshot),
    React.createElement(UsageTrend, { usage: data.usage, text: text }),
    React.createElement('h4', { className: 'dcm-section-title' }, text.snapshot),
    React.createElement(Sparkline, { points: snapshots, text: text }),
  )
}
