/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'

interface CardProps {
  id: string
  title: React.ReactNode
  value: React.ReactNode
  bar?: React.ReactNode
  hint?: React.ReactNode
  /** Optional state accent; only the health card sets it today. */
  tone?: 'ok' | 'warn' | 'fail' | null
}

export function Card(props: CardProps): React.ReactElement {
  return React.createElement(
    'section',
    {
      className: 'dcm-card',
      'data-card': props.id,
      'data-dsh-ui': 'marvis-card-' + props.id,
      'data-tone': props.tone || null,
    },
    React.createElement('h3', { className: 'dcm-card-title' }, props.title),
    React.createElement('div', { className: 'dcm-card-value' }, props.value),
    props.bar ? props.bar : null,
    props.hint ? React.createElement('p', { className: 'dcm-muted' }, props.hint) : null,
  )
}

interface TabEntry {
  id: string
  label: React.ReactNode
}

interface TabBarProps {
  tabs: TabEntry[]
  active: string
  onSelect: (id: string) => void
}

/** Tab strip. Plain buttons so keyboard and pointer both work (no pointer-only path). */
export function TabBar(props: TabBarProps): React.ReactElement {
  const tabs = props.tabs || []
  let activeIndex = 0
  for (let index = 0; index < tabs.length; index += 1) if (tabs[index]!.id === props.active) activeIndex = index

  /** Arrow/Home/End move the selection; the roving tabIndex keeps one tab reachable. */
  function move(event: React.KeyboardEvent<HTMLButtonElement>, offset: number | 'home' | 'end'): void {
    if (!tabs.length) return
    let next = activeIndex
    if (offset === 'home') next = 0
    else if (offset === 'end') next = tabs.length - 1
    else next = activeIndex + offset
    next = (next + tabs.length) % tabs.length
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    props.onSelect(tabs[next]!.id)
    // Move DOM focus too when this runs in a real browser (a no-op in the test sandbox).
    try {
      const target = event && event.currentTarget && event.currentTarget.parentNode
      if (target && typeof target.children === 'object' && target.children[next] && typeof (target.children[next] as HTMLElement).focus === 'function') {
        ;(target.children[next] as HTMLElement).focus()
      }
    } catch (_error) {
      /* focus is best-effort */
    }
  }

  return React.createElement(
    'div',
    { className: 'dcm-tabs', role: 'tablist', 'data-dsh-ui': 'marvis-tablist' },
    tabs.map(function (tab, tabIndex) {
      const on = props.active === tab.id
      return React.createElement(
        'button',
        {
          key: tab.id,
          type: 'button',
          role: 'tab',
          'aria-selected': on ? 'true' : 'false',
          tabIndex: on ? 0 : -1,
          className: on ? 'dcm-tab dcm-tab-on' : 'dcm-tab',
          onClick: function () {
            props.onSelect(tab.id)
          },
          onKeyDown: function (event: React.KeyboardEvent<HTMLButtonElement>) {
            const key = event && event.key
            if (key === 'ArrowRight') return move(event, 1)
            if (key === 'ArrowLeft') return move(event, -1)
            if (key === 'Home') return move(event, 'home')
            if (key === 'End') return move(event, 'end')
          },
          'data-dsh-ui': 'marvis-tab-' + tab.id,
        },
        tab.label,
      )
    }),
  )
}

interface RowProps {
  ui?: string
  label: React.ReactNode
  value: React.ReactNode
}

export function Row(props: RowProps): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-row', 'data-dsh-ui': props.ui || null },
    React.createElement('span', { className: 'dcm-row-k' }, props.label),
    React.createElement('span', { className: 'dcm-row-v' }, props.value == null ? '—' : props.value),
  )
}

interface SectionProps {
  ui?: string
  title: React.ReactNode
  children?: React.ReactNode
}

export function Section(props: SectionProps): React.ReactElement {
  return React.createElement(
    'section',
    { className: 'dcm-section', 'data-dsh-ui': props.ui || null },
    React.createElement('h4', { className: 'dcm-section-title' }, props.title),
    props.children,
  )
}

/**
 * The banner above a panel when the dashboard could not be read at all.
 *
 * `useMarvisData()` keeps the last good payload and exposes the failure separately, so this is
 * the only place the operator learns a refresh failed instead of quietly staring at stale numbers.
 * Retry is the same refresh the status line offers; it sits here too because the reason and the
 * way out belong together.
 */
export function LoadError(props: { message: string; retryLabel: string; onRetry: () => void }): React.ReactElement {
  return React.createElement(
    'div',
    {
      className: 'dcm-banner dcm-banner-bad',
      role: 'status',
      'data-dsh-ui': 'marvis-load-error',
    },
    React.createElement('span', { className: 'dcm-banner-text' }, props.message),
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dcm-button dcm-small',
        onClick: props.onRetry,
        'data-dsh-ui': 'marvis-load-retry',
      },
      props.retryLabel,
    ),
  )
}
/**
 * Which dashboard reads failed, without hiding the ones that worked.
 *
 * readAll() settles the eight reads independently, so three healthy tabs and one blank tab is a
 * normal state — normal, but not self-explanatory. This banner names the keys and keeps the full
 * sentences one click away, so a 500 on /models does not look like "you have no models".
 */
export interface PartialLoadProps {
  /** The "{count} of {total}" sentence, already formatted by the caller. */
  message: string
  rows: Array<{ key: string; message: string }>
  detailLabel: string
  retryLabel: string
  onRetry: () => void
}

export function PartialLoad(props: PartialLoadProps): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-banner dcm-banner-warn', role: 'status', 'data-dsh-ui': 'marvis-partial-load' },
    React.createElement(
      'div',
      { className: 'dcm-banner-main' },
      React.createElement('span', { className: 'dcm-banner-text' }, props.message),
      props.rows.length > 0
        ? React.createElement(
          'details',
          { className: 'dcm-banner-detail' },
          React.createElement('summary', { 'data-dsh-ui': 'marvis-partial-load-detail' }, props.detailLabel),
          React.createElement(
            'ul',
            { className: 'dcm-banner-list' },
            props.rows.map((row) => React.createElement(
              'li',
              { key: row.key, 'data-dsh-ui': 'marvis-partial-load-' + row.key },
              React.createElement('code', { className: 'dcm-chip' }, row.key),
              ' ',
              row.message,
            )),
          ),
        )
        : null,
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'dcm-button dcm-small',
        onClick: props.onRetry,
        'data-dsh-ui': 'marvis-partial-retry',
      },
      props.retryLabel,
    ),
  )
}

/**
 * A dialog the bundle draws itself.
 *
 * The panel used to call `window.prompt` / `window.confirm` for renaming and removing an
 * account. Those are the browser's chrome, not the host's: wrong font, wrong colours, and
 * impossible to assert on from a test that only sees the element tree. This keeps the same
 * two questions on the same tokens as the rest of the panel.
 */
export interface ModalProps {
  /** Stable marker suffix, e.g. `rename` → `marvis-modal-rename`. */
  id: string
  title: string
  body?: string | null
  /** Rendered between the body and the buttons; used for the rename input. */
  field?: React.ReactNode
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function Modal(props: ModalProps): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-scrim', 'data-dsh-ui': 'marvis-modal-' + props.id, role: 'dialog', 'aria-modal': 'true' },
    React.createElement(
      'div',
      { className: 'dcm-modal' },
      React.createElement('h3', { className: 'dcm-modal-title' }, props.title),
      props.body ? React.createElement('p', { className: 'dcm-modal-body' }, props.body) : null,
      props.field || null,
      React.createElement(
        'div',
        { className: 'dcm-modal-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button dcm-small',
            disabled: props.busy,
            onClick: props.onCancel,
            'data-dsh-ui': 'marvis-modal-cancel',
          },
          props.cancelLabel,
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button dcm-small ' + (props.danger ? 'dcm-danger' : 'dcm-primary'),
            disabled: props.busy,
            onClick: props.onConfirm,
            'data-dsh-ui': 'marvis-modal-confirm',
          },
          props.confirmLabel,
        ),
      ),
    ),
  )
}

/**
 * The "nothing here yet" block: a title, a way forward, and never a bare empty list.
 *
 * Both the account pool and the cloud vault used to render nothing at all when empty, which
 * reads as a loading failure rather than a first-run state.
 */
export function EmptyState(props: { ui: string; title?: string | null; hint?: string | null; children?: React.ReactNode }): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-empty', 'data-dsh-ui': props.ui },
    React.createElement('span', { className: 'dcm-empty-title' }, props.title || ''),
    props.hint ? React.createElement('span', { className: 'dcm-empty-hint' }, props.hint) : null,
    props.children || null,
  )
}

export interface PanelBoundaryProps {
  /** Sentence to show instead of the panel. */
  crashed: string
  children?: React.ReactNode
}

export interface PanelBoundaryState {
  failed: unknown
}

/**
 * Wraps a panel so a render-time throw costs one tab, not the whole settings page.
 *
 * React only reports render errors to a class component's `componentDidCatch`; the rest of this
 * client is deliberately class-free, so this stays the one class in the bundle. Without it a
 * single unexpected payload shape takes the drawer down and the only way back is a reload.
 */
/**
 * The base the boundary extends.
 *
 * Every host that loads this bundle provides a real `react`, so this is normally `React.Component`.
 * A handful of offline tools (the copy dumper, the tab prober) hand the bundle a hand-written stub
 * instead, and a missing `Component` there would throw at module scope — before any panel renders —
 * taking the whole settings drawer with it. Falling back to a minimal base costs nothing: the
 * boundary only uses props/state/setState.
 */
const ComponentBase: typeof React.Component =
  typeof (React as unknown as { Component?: unknown }).Component === 'function'
    ? React.Component
    : (class FallbackComponent {
      props: PanelBoundaryProps
      state: PanelBoundaryState

      constructor(props: PanelBoundaryProps) {
        this.props = props
        this.state = { failed: null }
      }

      setState(patch: Partial<PanelBoundaryState>): void {
        this.state = { ...this.state, ...patch }
      }
    } as unknown as typeof React.Component)

export class PanelBoundary extends ComponentBase<PanelBoundaryProps, PanelBoundaryState> {
  constructor(props: PanelBoundaryProps) {
    super(props)
    this.state = { failed: null }
  }

  static getDerivedStateFromError(error: unknown): PanelBoundaryState {
    return { failed: error }
  }

  override componentDidCatch(error: unknown): void {
    // The host has no logger hook; the console is the only place a stack survives.
    if (typeof console !== 'undefined' && console.error) console.error('[marvis] panel crashed', error)
  }

  override render(): React.ReactNode {
    if (this.state.failed) {
      return React.createElement(
        'div',
        { className: 'dcm-banner dcm-banner-bad', 'data-dsh-ui': 'marvis-panel-error' },
        React.createElement('span', { className: 'dcm-banner-text' }, this.props.crashed),
      )
    }
    return this.props.children
  }
}

interface ActionResultProps {
  result: { ok?: boolean; text: React.ReactNode } | null
  /** Dismiss label; when given, the line can be cleared instead of sitting there until reload. */
  dismissLabel?: string | null
  onDismiss?: (() => void) | null
}

/**
 * Action-result line: colour carries success/failure, the marker stays stable.
 *
 * The line used to stay on screen for the rest of the session — a failed "保存失败：…" would
 * still be sitting there long after the next save worked. The dismiss button makes clearing it
 * an explicit action rather than something the operator has to do by switching tabs.
 */
export function ActionResult(props: ActionResultProps): React.ReactElement | null {
  const result = props.result
  if (!result) return null
  const ok = result.ok === true
  const dismissable = typeof props.onDismiss === 'function'
  return React.createElement(
    'p',
    {
      className: (ok ? 'dcm-result dcm-result-ok' : 'dcm-result dcm-result-bad') + (dismissable ? ' dcm-result-clearable' : ''),
      'data-dsh-ui': 'marvis-action-result',
      'data-ok': ok ? 'true' : 'false',
      style: { color: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' },
    },
    React.createElement('span', { className: 'dcm-result-text' }, result.text),
    dismissable
      ? React.createElement(
        'button',
        {
          type: 'button',
          className: 'dcm-result-dismiss',
          onClick: props.onDismiss,
          'data-dsh-ui': 'marvis-result-dismiss',
          title: props.dismissLabel || 'dismiss',
          'aria-label': props.dismissLabel || 'dismiss',
        },
        '\u00d7',
      )
      : null,
  )
}
