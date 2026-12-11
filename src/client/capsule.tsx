/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { formatFull, formatDays, formatText } from './format.js'
import { useMarvisData } from './data.js'
import { copy, hostLocale } from './locale.js'
import {
  shouldShowPill,
  subscribeSelection,
  recordModelSelection,
  providerIdOf,
  isMarvisProvider,
  labelText,
  modelBadgeText,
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
  return formatText(template, { avail, total, pct })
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
    React.createElement(
      'div',
      { className: 'dcm-panel-head' },
      // v1.28.1 (Marvis brand): the popover is the one surface a user opens mid-conversation, so
      // it carries the product tile the settings header and the sidebar icon already use. The
      // mark is decorative -- the heading text stays the accessible name.
      React.createElement('span', { className: 'dcm-panel-mark', 'aria-hidden': 'true' }, 'M'),
      React.createElement('span', { className: 'dcm-panel-head-text' }, props.text.title),
    ),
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
  if (!owner) {
    // This slot is `kind: 'single'` with a negative priority, so our renderer also replaces the
    // host's own label for DeepSeek/Magpie rows. Returning bare text silently dropped the host's
    // badge (the `new` marker on a freshly released model) from every provider that is not ours
    // (audit-client-ui F1). Reproduce what the fallback rendered: name, space, badge text.
    var badge = modelBadgeText(props)
    if (!badge) return React.createElement(React.Fragment, null, text)
    return React.createElement(
      'span',
      { className: 'dcm-model-label', 'data-dsh-ui': 'marvis-model-label' },
      text,
      ' ',
      React.createElement('span', { className: 'dcm-model-badge' }, badge),
    )
  }
  // The host renders `model.name` as a plain string, so the only place a plugin can add a
  // second reading is this cell. The tail names the cloud account that will pay for the
  // call; it stays absent until a vault read has told us which account is active.
  //
  // v1.19: only the composer trigger gets it. This slot is rendered once per row — the
  // trigger, the menu cell and every option in the picker — so painting the tail
  // unconditionally put the same four letters after all six model names.
  var tail = props && props.placement === 'trigger' ? activeAccountTail() : ''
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

/**
 * The settings nav glyph.
 *
 * The host paints this inside a 16px cell and passes `{size, active}`; a plain stroke glyph in
 * `currentColor` is indistinguishable from the host's own fallback, which is exactly why the row
 * looked iconless next to Trae/Qoder's coloured marks. This is the package icon
 * (`icons/dsh-connect-marvis.svg`) redrawn at 16 units: the same rounded blue tile and the same
 * white shoulder, so the nav row and the plugin list agree on what this plugin looks like.
 *
 * The gradient carries a `dcm-` prefix: SVG ids are document-global, and a second mount of this
 * slot (two settings panels, or a dev reload that leaves the old node behind) would otherwise
 * resolve `url(#marvis-tile)` to whichever element happened to come first.
 */
export function SectionIcon(props?: { size?: number; active?: boolean }): React.ReactElement {
  const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 16
  return React.createElement(
    'svg',
    {
      viewBox: '0 0 128 128',
      width: size,
      height: size,
      'aria-hidden': 'true',
      'data-dsh-ui': 'marvis-icon',
      style: { flexShrink: 0, opacity: props?.active === false ? 0.75 : 1 },
    },
    React.createElement(
      'defs',
      null,
      React.createElement(
        'linearGradient',
        { id: 'dcm-marvis-tile', x1: '0', y1: '0', x2: '1', y2: '1' },
        React.createElement('stop', { offset: '0', stopColor: '#1D4ED8' }),
        React.createElement('stop', { offset: '1', stopColor: '#0EA5E9' }),
      ),
    ),
    React.createElement('rect', { x: '0', y: '0', width: '128', height: '128', rx: '30', fill: 'url(#dcm-marvis-tile)' }),
    React.createElement('path', {
      d: 'M38 94V56c0-8 10-12 16-5l10 10 10-10c6-7 16-3 16 5v38',
      fill: 'none',
      stroke: '#FFFFFF',
      strokeWidth: '14',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    }),
  )
}

export function neighbourOrder<T>(order: T): T {
  return order
}
