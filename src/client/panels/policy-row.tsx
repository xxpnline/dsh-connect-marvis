import * as React from 'react'
import { dirtyKeys, mergeDraft } from '../draft.js'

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
 */
export function policySwitchRow(p: PolicySwitchParams): React.ReactElement {
  const saved = p.policy as unknown as Record<string, unknown>
  const draft = (p.policyDraft || null) as unknown as Record<string, unknown> | null
  const effective = mergeDraft(saved, draft) as unknown as SwitchPolicy
  const dirty = dirtyKeys(saved, draft)
  const locked = Boolean(p.busy)
  const hasDirty = dirty.length > 0

  const switchButton = function (ui: string, field: string, label: string, small: boolean): React.ReactElement {
    const on = Boolean((effective as unknown as Record<string, unknown>)[field])
    const classes = small ? [ 'dcm-button', 'dcm-small' ] : [ 'dcm-button' ]
    if (!on) classes.push('dcm-danger')
    // The two reason switches only matter while the master switch is on; dimming them is a
    // statement about the saved state, not about the draft, so it follows `effective` too.
    const secondary = field !== 'autoSwitch'
    return React.createElement('button', {
      type: 'button',
      className: classes.join(' '),
      disabled: locked || (secondary && !effective.autoSwitch),
      'aria-pressed': on ? 'true' : 'false',
      onClick: function () { p.onDraft(field, !on) },
      'data-dsh-ui': ui,
    }, label)
  }

  // Two rows on purpose: the switches read as "what the policy is", the row underneath reads as
  // "commit what I just changed". One long row pushed 保存 onto a second line by itself at the
  // real panel width, which made the save step look like an afterthought.
  const switches: Array<React.ReactElement | null> = [
    React.createElement('span', {
      key: 'stats',
      className: 'dcm-muted',
      'data-dsh-ui': 'marvis-pool-stats',
    }, String(p.text.poolStats || '')
      .replace('{usable}', String(p.usable || 0))
      .replace('{benched}', String(p.benched || 0))),
    switchButton('marvis-auto-switch', 'autoSwitch',
      effective.autoSwitch ? (p.text.autoSwitchOn || 'on') : (p.text.autoSwitchOff || 'off'), false),
    switchButton('marvis-switch-quota', 'switchOnQuota',
      p.text.switchQuota + ': ' + (effective.switchOnQuota ? p.text.on : p.text.off), true),
    switchButton('marvis-switch-ratelimit', 'switchOnRateLimit',
      p.text.switchRateLimit + ': ' + (effective.switchOnRateLimit ? p.text.on : p.text.off), true),
  ]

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
    React.createElement('div', { className: 'dcm-actions' }, switches),
    React.createElement('div', { className: 'dcm-actions dcm-commit' }, commit),
  )
}
