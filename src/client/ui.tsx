import * as React from 'react'

interface CardProps {
  id: string
  title: React.ReactNode
  value: React.ReactNode
  bar?: React.ReactNode
  hint?: React.ReactNode
}

export function Card(props: CardProps): React.ReactElement {
  return React.createElement(
    'section',
    { className: 'dcm-card', 'data-card': props.id, 'data-dsh-ui': 'marvis-card-' + props.id },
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

interface ActionResultProps {
  result: { ok?: boolean; text: React.ReactNode } | null
}

/** Action-result line: colour carries success/failure, the marker stays stable. */
export function ActionResult(props: ActionResultProps): React.ReactElement | null {
  const result = props.result
  if (!result) return null
  const ok = result.ok === true
  return React.createElement(
    'p',
    {
      className: ok ? 'dcm-result dcm-result-ok' : 'dcm-result dcm-result-bad',
      'data-dsh-ui': 'marvis-action-result',
      'data-ok': ok ? 'true' : 'false',
      style: { color: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' },
    },
    result.text,
  )
}
