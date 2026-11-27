import * as React from 'react'
import { formatFull, formatDays } from './format.js'
import { useMarvisData } from './data.js'
import { copy, hostLocale } from './locale.js'
import {
  shouldShowPill,
  subscribeSelection,
  recordModelSelection,
  providerIdOf,
  isMarvisProvider,
  labelText,
  modelLabelTitle,
} from './selection.js'
import { MailboxBody, activeAccountTail } from './composer.js'

// lib/client.js:20-25 treats react-dom as an OPTIONAL host dependency: it tries
// require('react-dom') in a try/catch and falls back to null (PillPanel then
// returns the inline panel instead of a portal). A static `import * as ReactDOM`
// turns into an unconditional require at the factory entry, which breaks hosts
// (and the C01 test harness) that only provide 'react'. Reproduce the optional
// require verbatim. `require` is the CJS factory parameter in the built bundle.
declare const require: (id: string) => unknown
interface ReactDOMPortal {
  createPortal?: (children: React.ReactNode, container: Element, key?: string | null) => React.ReactPortal
}
var ReactDOM: ReactDOMPortal | null = null
try {
  var reactDomCandidate = require('react-dom') as ReactDOMPortal | null | undefined
  ReactDOM = reactDomCandidate || null
} catch {
  ReactDOM = null
}

type Text = Record<string, string>

interface Wallet {
  avail?: unknown
  total?: unknown
  remainingPct?: unknown
  estimatedDaysLeft?: unknown
}

interface Summary {
  wallet?: Wallet
  budget?: { usedTokens?: unknown; dailyTokens?: unknown }
  limiter?: { active?: unknown }
  selection?: { model?: unknown }
  accounts?: unknown[]
  [key: string]: unknown
}

interface Anchor {
  top: number
  right: number
}

interface PillProps { [key: string]: unknown }
interface PillPanelProps {
  summary?: Summary | null
  text: Text
  locale: unknown
  anchor?: Anchor | null
  close?: () => void
}
interface ModelLabelProps { [key: string]: unknown }

export function pillText(wallet: Wallet | null | undefined, locale: unknown): string {
  var balance = wallet && wallet.avail !== undefined && wallet.avail !== null ? formatFull(wallet.avail, locale) : '—'
  return 'MB · ' + balance
}

export function pillTitle(wallet: Wallet | null | undefined, locale: unknown, text: Text | null | undefined): string {
  var template = (text && text.pillTooltip) || 'Marvis quota: {avail} / {total} ({pct})'
  var avail = wallet ? formatFull(wallet.avail, locale) : '—'
  var total = wallet ? formatFull(wallet.total, locale) : '—'
  var pct = wallet && typeof wallet.remainingPct === 'number' && Number.isFinite(wallet.remainingPct) ? wallet.remainingPct.toFixed(1) + '%' : '—'
  return template.replace('{avail}', avail).replace('{total}', total).replace('{pct}', pct)
}

export function Pill(_props: PillProps): React.ReactElement | null {
  // The list slot renders with empty props, so visibility comes from the model-label
  // slot's `selected` row (see recordModelSelection), not from these props.
  var text = copy()
  var shown = React.useState(shouldShowPill())
  var visible = shown[0]
  var setVisible = shown[1]
  React.useEffect(function () {
    setVisible(shouldShowPill())
    return subscribeSelection(function () {
      setVisible(shouldShowPill())
    })
  }, [])
  var view = useMarvisData()
  var openPair = React.useState(false)
  var open = openPair[0]
  var setOpen = openPair[1]
  var anchorPair = React.useState<Anchor | null>(null)
  var setAnchor = anchorPair[1]
  var summary = view.data && view.data.summary ? view.data.summary as Summary : null
  var wallet = summary && summary.wallet ? summary.wallet : null
  if (!visible) return null
  if (!wallet) return null
  var locale = hostLocale || 'en'
  return React.createElement(
    'span',
    { className: 'dcm-pill-wrap' },
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dcm-pill',
        'data-dsh-ui': 'marvis-pill',
        title: pillTitle(wallet, locale, text),
        onClick: function (event: React.MouseEvent<HTMLButtonElement>) {
          var rect = event && event.currentTarget && event.currentTarget.getBoundingClientRect ? event.currentTarget.getBoundingClientRect() : null
          setAnchor(rect ? { top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) } : null)
          setOpen(!open)
        },
      },
      pillText(wallet, locale),
    ),
    open ? PillPanel({ summary: summary, text: text, locale: locale, anchor: anchorPair[0], close: function () { setOpen(false) } }) : null,
  )
}

export function PillPanel(props: PillPanelProps): React.ReactElement {
  var summary = props.summary || {}
  var wallet = summary.wallet || {}
  var budget = summary.budget || {}
  var limit = summary.limiter || {}
  var selection = summary.selection || {}
  // Full grouped numbers here: the panel has room, so no `9.1M` rounding.
  var share = typeof wallet.remainingPct === 'number' && Number.isFinite(wallet.remainingPct)
    ? wallet.remainingPct.toFixed(1) + '%'
    : '—'
  var rows = [
    [props.text.balance, formatFull(wallet.avail, props.locale) + ' / ' + formatFull(wallet.total, props.locale)],
    [props.text.pillPercent, share],
    [props.text.today, formatFull(budget.usedTokens, props.locale) + ' / ' + formatFull(budget.dailyTokens, props.locale)],
    [props.text.daysLeft, formatDays(wallet.estimatedDaysLeft, props.text as { insufficient: string })],
    [props.text.accounts, String((summary.accounts || []).length)],
    [props.text.limiter, limit.active === true ? props.text.limiterActive : props.text.limiterIdle],
    [props.text.model, selection.model ? String(selection.model) : '—'],
  ]
  var panel = React.createElement(
    'div',
    {
      className: 'dcm-panel',
      'data-dsh-ui': 'marvis-panel',
      style: props.anchor ? { top: props.anchor.top + 'px', right: props.anchor.right + 'px' } : undefined,
    },
    React.createElement('div', { className: 'dcm-panel-head' }, props.text.title),
    rows.map(function (row) {
      return React.createElement(
        'div',
        { className: 'dcm-panel-row', key: row[0] },
        React.createElement('span', { className: 'dcm-muted' }, row[0]),
        React.createElement('span', null, row[1]),
      )
    }),
    // The cloud vault is a different list from the local gateway pool above: it gets its
    // own table with a switch per row and the verdict of the last server check.
    React.createElement(MailboxBody, { text: props.text }),
  )
  if (typeof document === 'undefined' || !document.body) return panel
  if (ReactDOM && ReactDOM.createPortal) return ReactDOM.createPortal(panel, document.body)
  return panel
}

export function ModelLabel(props: ModelLabelProps): React.ReactElement {
  // Render-time side effect on a module variable (no setState here) — this is how the
  // capsule learns which provider the conversation has selected.
  recordModelSelection(props)
  var owner = isMarvisProvider(providerIdOf(props))
  var text = labelText(props)
  if (!owner) return React.createElement(React.Fragment, null, text)
  // The host renders `model.name` as a plain string, so the only place a plugin can add a
  // second reading is this cell. The tail names the cloud account that will pay for the
  // call; it stays absent until a vault read has told us which account is active.
  var tail = activeAccountTail()
  if (!tail) {
    return React.createElement(
      'span',
      { className: 'dcm-model-label', 'data-dsh-ui': 'marvis-model-label', title: modelLabelTitle(props) || undefined },
      text,
    )
  }
  return React.createElement(
    'span',
    { className: 'dcm-model-label', 'data-dsh-ui': 'marvis-model-label', title: modelLabelTitle(props) || undefined },
    text,
    React.createElement('span', { className: 'dcm-model-tail', 'data-dsh-ui': 'marvis-model-tail' }, ' · ' + tail),
  )
}

export function SectionIcon(): React.ReactElement {
  return React.createElement(
    'svg',
    { viewBox: '0 0 16 16', width: '16', height: '16', 'aria-hidden': 'true', 'data-dsh-ui': 'marvis-icon' },
    React.createElement('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', strokeWidth: '1.5' }),
    React.createElement('path', { d: 'M5 8.5l2 2 4-5', fill: 'none', stroke: 'currentColor', strokeWidth: '1.5' }),
  )
}

export function neighbourOrder<T>(order: T): T {
  return order
}
