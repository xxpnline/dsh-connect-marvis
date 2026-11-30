/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { dirtyKeys, mergeDraft } from '../draft.js'
import { formatText } from '../format.js'

type Text = Record<string, string>

export interface SwitchPolicy {
  autoSwitch?: boolean
  switchOnQuota?: boolean
  switchOnRateLimit?: boolean
}

export interface PolicySwitchParams {
  text: Text
  /** The values currently on disk. */
  policy: SwitchPolicy
  /** Unsaved edits layered over `policy`; null means nothing has been touched. */
  policyDraft?: Partial<SwitchPolicy> | null
  busy?: boolean
  usable?: unknown
  benched?: unknown
  onDraft: (field: string, value: boolean) => void
  onSave: () => void
  onDiscard: () => void
}

/**
 * The three pool switches plus the save step.
 *
 * A switch here writes a *setting*, not an action: it changes what the next conversation does
 * and has no answer to report. So a click only moves the draft; nothing reaches the file until
 * 保存. Account actions (test / remove / import) stay immediate — they have something to tell you.
 *
 * v1.8 shape: each switch is a labelled row with a real toggle on the right, the way a system
 * settings pane does it, instead of three buttons whose label had to read "额度用尽换号: 开".
 * The marker and `aria-pressed` contract is unchanged, so the draft tests still address the same
 * elements; only the visual form moved.
 */
export function policySwitchRow(p: PolicySwitchParams): React.ReactElement {
  const saved = p.policy as unknown as Record<string, unknown>
  const draft = (p.policyDraft || null) as unknown as Record<string, unknown> | null
  const effective = mergeDraft(saved, draft) as unknown as SwitchPolicy
  const dirty = dirtyKeys(saved, draft)
  const locked = Boolean(p.busy)
  const hasDirty = dirty.length > 0

  const switchRow = function (ui: string, field: string, label: string, hint: string, secondary: boolean): React.ReactElement {
    const on = Boolean((effective as unknown as Record<string, unknown>)[field])
    // The two reason switches only matter while the master switch is on; dimming them is a
    // statement about the effective state, not about the draft.
    const off = locked || (secondary && !effective.autoSwitch)
    const knob = React.createElement('span', { className: 'dcm-switch-knob' })
    return React.createElement(
      'div',
      { key: ui, className: 'dcm-switch-row' },
      React.createElement(
        'span',
        { className: 'dcm-switch-text' },
        React.createElement('span', { className: 'dcm-switch-label' }, label),
        hint ? React.createElement('span', { className: 'dcm-switch-hint' }, hint) : null,
      ),
      React.createElement('button', {
        type: 'button',
        role: 'switch',
        className: on ? 'dcm-switch dcm-switch-on' : 'dcm-switch',
        disabled: off,
        'aria-checked': on ? 'true' : 'false',
        // Kept for the draft/policy tests and for hosts that only read aria-pressed.
        'aria-pressed': on ? 'true' : 'false',
        'aria-label': label,
        onClick: function () { p.onDraft(field, !on) },
        'data-dsh-ui': ui,
      }, knob),
    )
  }

  const stats = React.createElement('span', {
    key: 'stats',
    className: 'dcm-muted',
    'data-dsh-ui': 'marvis-pool-stats',
  }, formatText(p.text.poolStats, { usable: p.usable || 0, benched: p.benched || 0 }))

  const rows = React.createElement(
    'div',
    { className: 'dcm-switch-rows' },
    switchRow('marvis-auto-switch', 'autoSwitch',
      p.text.poolPolicyTitle || p.text.autoSwitchOn || 'auto',
      p.text.poolPolicyHint || '', false),
    switchRow('marvis-switch-quota', 'switchOnQuota',
      p.text.switchQuota || 'quota', '', true),
    switchRow('marvis-switch-ratelimit', 'switchOnRateLimit',
      p.text.switchRateLimit || 'rate limit', '', true),
  )

  const commit: Array<React.ReactElement | null> = [
    React.createElement('button', {
      key: 'save',
      type: 'button',
      className: 'dcm-button dcm-small dcm-primary',
      disabled: locked || !hasDirty,
      onClick: function () { p.onSave() },
      'data-dsh-ui': 'marvis-policy-save',
    }, p.busy ? (p.text.saving || '…') : (p.text.save || 'Save')),
    React.createElement('button', {
      key: 'discard',
      type: 'button',
      className: 'dcm-button dcm-small',
      disabled: locked || !hasDirty,
      onClick: function () { p.onDiscard() },
      'data-dsh-ui': 'marvis-policy-discard',
    }, p.text.discard || 'Discard'),
    hasDirty
      ? React.createElement('span', {
        key: 'dirty',
        className: 'dcm-dirty',
        'data-dsh-ui': 'marvis-policy-dirty',
        'data-count': String(dirty.length),
      }, p.text.dirtyHint || '●')
      : null,
  ]

  return React.createElement(
    'div',
    null,
    stats,
    rows,
    React.createElement('div', { className: 'dcm-actions dcm-commit' }, commit),
  )
}
