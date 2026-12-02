/**
 * The account that still has credit, when the active one has none (v1.24.32).
 *
 * Kept apart from `cloud.tsx` for two reasons: the panel file has a 500-line budget, and this is
 * the one piece of that screen with a decision in it, so it can be read and tested on its own.
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import React from 'react'
import { formatText } from '../format.js'
import { exhaustedCredits, pick, type AccountCredits, type CloudAccount, type Text } from './cloud-parts.js'

/** A funded account other than the active one, ranked by what it still has. Null when none. */
export function pickFunded(
  accounts: CloudAccount[],
  credits: Record<string, AccountCredits>,
): { account: CloudAccount; credits: AccountCredits } | null {
  const candidates = accounts
    .filter((item) => !item.active)
    .map((item) => ({ account: item, credits: credits[item.openid] }))
    .filter((entry): entry is { account: CloudAccount; credits: AccountCredits } =>
      !!entry.credits && entry.credits.ok === true && Number(entry.credits.avail) > 0)
  candidates.sort((left, right) => Number(right.credits.avail) - Number(left.credits.avail))
  return candidates[0] || null
}

/** True when the active account answered its wallet call and the answer was zero. */
export function strandedState(
  accounts: CloudAccount[],
  credits: Record<string, AccountCredits>,
): { active: CloudAccount; alternative: { account: CloudAccount; credits: AccountCredits } | null } | null {
  const active = accounts.find((item) => item.active) || null
  if (!active || !exhaustedCredits(credits[active.openid])) return null
  return { active: active, alternative: pickFunded(accounts, credits) }
}

export interface StrandedBannerProps {
  text: Text
  accounts: CloudAccount[]
  credits: Record<string, AccountCredits>
  busy: boolean
  onSwitch: (openid: string) => void
}

/**
 * "The account you are using has no credit left, and here is one that does."
 *
 * A banner rather than a badge because the badge is per row and the problem is global: with eight
 * accounts the funded ones sit below the fold, and on 2026-12-02 the only visible signal was a
 * green "in use" pill on an account that refused every request.
 */
export function StrandedBanner(props: StrandedBannerProps): React.ReactElement | null {
  const stranded = strandedState(props.accounts, props.credits)
  if (!stranded) return null
  const alternative = stranded.alternative
  const label = alternative
    ? alternative.account.label || alternative.account.tail || alternative.account.openid
    : ''
  return React.createElement(
    'div',
    { className: 'dcm-banner', 'data-dsh-ui': 'marvis-cloud-stranded' },
    React.createElement(
      'span',
      { key: 'text' },
      React.createElement('span', { key: 'k', className: 'dcm-banner-k' }, pick(props.text, 'cloudOutOfCredit')),
      alternative
        ? React.createElement(
            'span',
            { key: 'hint', className: 'dcm-banner-hint' },
            ' ',
            formatText(pick(props.text, 'cloudOutOfCreditBody'), {
              label: label,
              avail: String(alternative.credits.avail),
            }),
          )
        : null,
    ),
    alternative
      ? React.createElement(
          'button',
          {
            key: 'use',
            type: 'button',
            className: 'dcm-button dcm-small dcm-primary',
            'data-dsh-ui': 'marvis-cloud-stranded-switch',
            disabled: props.busy,
            onClick: () => props.onSwitch(alternative.account.openid),
          },
          pick(props.text, 'cloudSwitchTo') + ' ' + label,
        )
      : null,
  )
}
