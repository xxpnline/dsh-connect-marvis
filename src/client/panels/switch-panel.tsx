/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The auto-switch control, on the page where the accounts it switches between live (v1.22).
 *
 * The policy row itself (`policy-row.tsx`) has existed since v1.4, but it was only mounted on
 * the account-pool tab — and that tab was removed in v1.15 when the console became cloud-only.
 * The switch has therefore been unreachable for six releases while its default stayed on, which
 * is the worst of both worlds: a behaviour nobody could see, changing accounts during failures.
 *
 * Why this is its own file rather than three more lines in `cloud.tsx`: that file is 485 lines
 * against the 500-line structure gate, and this needs its own fetch/save lifecycle anyway. The
 * component is self-contained — it reads `/marvis/cloud-pool` for the current policy (the same
 * response the bench badges already use) and posts to `/marvis/pool-policy` to save.
 *
 * Contract kept from `policy-row.tsx` unchanged, so the existing draft tests still address the
 * same markers: the saved policy is `P`, edits live in `draft`, nothing reaches disk before 保存.
 */
import * as React from 'react'
import { fetchJson, postJson, describeError } from '../data.js'
import { CLOUD_POOL_PATH, ACTION_POOL, isRecord } from '../types.js'
import { policySwitchRow, type SwitchPolicy } from './policy-row.js'
import { pick, type Text } from './cloud-parts.js'
import { formatText } from '../format.js'

/** The four booleans the route returns; anything else on the payload is ignored. */
export function readPolicy(payload: unknown): SwitchPolicy | null {
  if (!isRecord(payload)) return null
  const raw = isRecord(payload.policy) ? payload.policy : null
  if (raw === null) return null
  const out: SwitchPolicy = {}
  for (const key of ['autoSwitch', 'switchOnQuota', 'switchOnRateLimit'] as const) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  return out
}

/** The policy filename, for the muted line under the switches. */
export function readPolicyFile(payload: unknown): string {
  if (!isRecord(payload)) return ''
  return typeof payload.policyFile === 'string' ? payload.policyFile : ''
}

export interface SwitchPanelProps {
  text: Text
  /** The polled cloud-pool payload, when the dashboard happened to fetch it. */
  data?: unknown
  /**
   * How many accounts are usable, and how many are benched right now.
   *
   * Passed in rather than derived here: the cloud page already holds both numbers (the vault
   * list and the bench table), and this component only fetches the *policy*. Without them the
   * stats line would render "usable 0 · cooling down 0" — a wrong statement, not a neutral one.
   */
  usable?: number
  benched?: number
}

/**
 * Load the policy once, keep edits local, save explicitly.
 *
 * `useState` is null in the console test sandbox, so every render path has to survive
 * `saved === null` — that is why the row only appears after a policy object exists rather than
 * rendering a fake one with defaults that are not on disk.
 */
export function AutoSwitchPanel(props: SwitchPanelProps): React.ReactElement | null {
  const text = props.text
  const polled = isRecord(props.data) ? props.data : {}
  // `|| readPolicy(polled…)` rather than a plain initial value: the console test sandbox hands
  // back `[null, fn]` from useState, so a panel that only read state would render nothing under
  // test and the first paint would wait a round trip even though the poller already has the
  // payload. Same shape as `bench` in cloud.tsx.
  const loadedPair = React.useState<SwitchPolicy | null>(readPolicy(polled.cloudPool))
  const loaded = loadedPair[0] || readPolicy(polled.cloudPool)
  const setLoaded = loadedPair[1]
  const filePair = React.useState<string>(readPolicyFile(polled.cloudPool))
  const file = filePair[0] || readPolicyFile(polled.cloudPool)
  const setFile = filePair[1]
  const draftPair = React.useState<Partial<SwitchPolicy> | null>(null)
  const draft = draftPair[0]
  const setDraft = draftPair[1]
  const busyPair = React.useState(false)
  const busy = busyPair[0]
  const setBusy = busyPair[1]
  const messagePair = React.useState('')
  const message = messagePair[0] || ''
  const setMessage = messagePair[1]

  const refresh = React.useCallback((): void => {
    fetchJson(CLOUD_POOL_PATH)
      .then((payload) => {
        const next = readPolicy(payload)
        if (next !== null) setLoaded(next)
        const name = readPolicyFile(payload)
        if (name) setFile(name)
      })
      // A pool route that cannot answer must not take the whole cloud page down with it; the
      // page's own error handling covers that case. Here we simply leave the row hidden.
      .catch(() => undefined)
  }, [])

  React.useEffect(() => {
    if (loaded === null) refresh()
  }, [loaded, refresh])

  // `useState` is null in the sandbox: no policy means nothing to show, so bail before the
  // hooks below would have to reason about a half-built row.
  if (loaded === null) return null

  const save = function (): void {
    if (draft === null || busy) return
    setBusy(true)
    setMessage('')
    postJson(ACTION_POOL, draft)
      .then((payload) => {
        const next = readPolicy(payload)
        if (next !== null) setLoaded(next)
        setDraft(null)
        setMessage(pick(text, 'poolPolicySaved'))
      })
      .catch((error: unknown) => {
        setMessage(formatText(pick(text, 'actionFailed'), { action: pick(text, 'save') }) + ': ' + describeError(error))
      })
      .finally(() => setBusy(false))
  }

  const node = policySwitchRow({
    text,
    policy: loaded,
    policyDraft: draft,
    busy,
    usable: typeof props.usable === 'number' ? props.usable : 0,
    benched: typeof props.benched === 'number' ? props.benched : 0,
    onDraft: function (field: string, value: boolean) {
      setDraft(function (current) {
        const next = { ...(current || {}) } as Record<string, unknown>
        if (loaded[field as keyof SwitchPolicy] === value) delete next[field]
        else next[field] = value
        return Object.keys(next).length === 0 ? null : (next as Partial<SwitchPolicy>)
      })
    },
    onSave: save,
    onDiscard: function () { setDraft(null) },
  })

  return React.createElement(
    'div',
    { className: 'dcm-switch-panel', 'data-dsh-ui': 'marvis-switch-panel' },
    node,
    file ? React.createElement('p', { key: 'file', className: 'dcm-muted' }, pick(text, 'poolPolicyFile') + ': ' + file) : null,
    message ? React.createElement('p', { key: 'msg', className: 'dcm-muted' }, message) : null,
  )
}
