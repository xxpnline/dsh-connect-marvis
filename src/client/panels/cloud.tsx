import * as React from 'react'
import { Row, Section } from '../ui.js'
import { fetchJson, postJson } from '../data.js'

type Text = Record<string, string>

interface CloudAccount {
  openid: string
  label: string
  tail: string
  loginType: string
  expiresAt: number
  savedAt: number
  expired: boolean
  hasRefresh: boolean
  active: boolean
}

interface CloudState {
  active: string | null
  accounts: CloudAccount[]
}

/** Server-side aliveness of one login, as `/marvis/cloud-check` reported it. */
interface CloudHealth {
  state: string
  reason: string
}

function readHealth(payload: unknown): Record<string, CloudHealth> {
  const seen: Record<string, CloudHealth> = {}
  if (!isRecord(payload) || !Array.isArray(payload.checked)) return seen
  for (const raw of payload.checked) {
    if (!isRecord(raw) || typeof raw.openid !== 'string') continue
    seen[raw.openid] = { state: String(raw.state ?? 'unknown'), reason: String(raw.reason ?? '') }
  }
  return seen
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readState(payload: unknown): CloudState | null {
  if (!isRecord(payload) || !Array.isArray(payload.accounts)) return null
  const accounts: CloudAccount[] = []
  for (const raw of payload.accounts) {
    if (!isRecord(raw)) continue
    accounts.push({
      openid: String(raw.openid ?? ''),
      label: String(raw.label ?? ''),
      tail: String(raw.tail ?? ''),
      loginType: String(raw.loginType ?? 'QC'),
      expiresAt: Number(raw.expiresAt ?? 0),
      savedAt: Number(raw.savedAt ?? 0),
      expired: raw.expired === true,
      hasRefresh: raw.hasRefresh === true,
      active: raw.active === true,
    })
  }
  return { active: typeof payload.active === 'string' ? payload.active : null, accounts }
}

function dateText(unixSeconds: number): string {
  if (!unixSeconds) return '—'
  const date = new Date(unixSeconds * 1000)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Copy lookups are index reads: the dictionary may not carry a key yet. */
function pick(text: Text, key: string): string {
  return text[key] ?? key
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * One row of the vault: who it is, whether it still works, and what you can do to it.
 *
 * Written with `createElement` like the rest of this client, never JSX: the bundle is loaded by a
 * host-side module loader that provides `react` and nothing else, and a JSX build would emit a
 * jsx-runtime dependency this package must not require.
 */
function accountLine(
  account: CloudAccount,
  text: Text,
  busy: boolean,
  health: CloudHealth | undefined,
  actions: {
    onSelect: (openid: string) => void
    onRename: (account: CloudAccount) => void
    onRemove: (account: CloudAccount) => void
    onRelogin: (account: CloudAccount) => void
  },
): React.ReactElement {
  const key = account.tail || account.openid || 'x'
  const badge = account.active ? pick(text, 'cloudActive') : account.expired ? pick(text, 'cloudExpired') : ''
  // `expired` above is arithmetic on the stored lease; the server's answer wins when we have it,
  // because a record can be "not expired yet" and already dropped (measured 2026-11-27).
  const dead = health ? health.state === 'expired' || health.state === 'unknown' : account.expired
  const healthText = health
    ? health.state === 'live' || health.state === 'renewed'
      ? pick(text, 'cloudAlive')
      : `${pick(text, 'cloudDead')}${health.reason ? ` (${health.reason})` : ''}`
    : pick(text, 'dockUnchecked')
  const kind = account.loginType === 'WX' ? pick(text, 'cloudKindWx') : pick(text, 'cloudKindQq')
  return React.createElement(
    'tr',
    {
      key: account.openid,
      'data-dsh-ui': 'marvis-cloud-row-' + key,
      className: account.active ? 'dcm-mail-row-on' : undefined,
    },
    React.createElement(
      'th',
      { scope: 'row', className: 'dcm-cloud-who' },
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'dcm-mail-switch',
          'data-dsh-ui': 'marvis-cloud-pick-' + key,
          disabled: busy || account.active,
          onClick: () => actions.onSelect(account.openid),
        },
        account.label || key,
      ),
      React.createElement('span', { className: 'dcm-muted' }, ' · ' + key),
      account.active
        ? React.createElement('span', { className: 'dcm-mail-mark', 'data-dsh-ui': 'marvis-cloud-current-' + key }, pick(text, 'dockCurrent'))
        : null,
    ),
    React.createElement(
      'td',
      { className: 'dcm-mail-state', 'data-dsh-ui': 'marvis-cloud-state-' + key },
      kind,
      ' · ',
      healthText,
      badge ? ' · ' + badge : '',
    ),
    React.createElement(
      'td',
      { className: 'dcm-mail-num', 'data-dsh-ui': 'marvis-cloud-expiry-' + key },
      dateText(account.expiresAt),
    ),
    React.createElement(
      'td',
      { className: 'dcm-cloud-ops' },
      dead
        ? React.createElement(
            'button',
            { type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-cloud-relogin-' + key, disabled: busy, onClick: () => actions.onRelogin(account) },
            pick(text, 'cloudRelogin'),
          )
        : null,
      ' ',
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small', 'data-dsh-ui': 'marvis-cloud-rename-' + key, disabled: busy, onClick: () => actions.onRename(account) },
        pick(text, 'cloudRename'),
      ),
      ' ',
      React.createElement(
        'button',
        { type: 'button', className: 'dcm-button dcm-small dcm-danger', 'data-dsh-ui': 'marvis-cloud-remove-' + key, disabled: busy, onClick: () => actions.onRemove(account) },
        pick(text, 'cloudRemove'),
      ),
    ),
  )
}

/**
 * The cloud account vault panel (v0.8).
 *
 * Three ways in, deliberately in this order: import what the desktop client is signed in as
 * (works today, needs the client closed), scan a QQ/WeChat code, or paste the callback URL
 * when the browser cannot come back to us. Nothing here holds a token in React state — the
 * routes only ever return the masked projection.
 */
export function CloudPanel(props: { text: Text }): React.ReactElement {
  const text = props.text
  const statePair = React.useState<CloudState | null>(null)
  const state = statePair[0]
  const setState = statePair[1]
  const busyPair = React.useState(false)
  const busy = busyPair[0]
  const setBusy = busyPair[1]
  const messagePair = React.useState('')
  const message = messagePair[0]
  const setMessage = messagePair[1]
  const pendingPair = React.useState<{ state: string; type: string } | null>(null)
  const pending = pendingPair[0]
  const setPending = pendingPair[1]
  const callbackPair = React.useState('')
  const callback = callbackPair[0]
  const setCallback = callbackPair[1]
  const healthPair = React.useState<Record<string, CloudHealth>>({})
  const health = healthPair[0]
  const setHealth = healthPair[1]

  const refresh = React.useCallback(function (): void {
    fetchJson('/marvis/cloud-accounts')
      .then((payload) => {
        const next = readState(payload)
        if (next) setState(next)
      })
      .catch(() => {
        /* keep the last good view rather than blanking the panel */
      })
  }, [])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  const run = function (label: string, task: () => Promise<unknown>): void {
    setBusy(true)
    setMessage('')
    task()
      .then((payload) => {
        const next = readState(payload)
        if (next) setState(next)
        const probed = readHealth(payload)
        if (Object.keys(probed).length > 0) setHealth(probed)
        setMessage(`${label} · ${text.actionOk}`)
      })
      .catch((err: unknown) => {
        setMessage(`${label} · ${text.actionFailed}: ${errorText(err)}`)
      })
      .finally(() => {
        setBusy(false)
      })
  }

  /**
   * Ask the server which logins are still alive, and let it renew the ones near the end of
   * their lease. Deliberately not on every render: it is one network call per account.
   */
  const checkAll = function (): void {
    run(pick(text, 'cloudCheck'), () => postJson('/marvis/cloud-check', {}))
  }

  const startLogin = function (type: string): void {
    setBusy(true)
    setMessage('')
    fetchJson(`/marvis/cloud-authorize?type=${type}`)
      .then((payload) => {
        if (!isRecord(payload) || typeof payload.url !== 'string') throw new Error('no authorize url')
        setPending({ state: String(payload.state ?? ''), type })
        window.open(payload.url, '_blank', 'noopener,noreferrer')
        setMessage(pick(text, 'cloudLoginOpened'))
      })
      .catch((err: unknown) => {
        setMessage(`${text.actionFailed}: ${errorText(err)}`)
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const submitLogin = function (): void {
    const value = callback.trim()
    if (!value) return
    run(pick(text, 'cloudLoginSubmit'), () =>
      postJson('/marvis/cloud-login', {
        callback: value,
        loginType: pending ? pending.type : 'QC',
        state: pending ? pending.state : '',
      }),
    )
    setCallback('')
  }

  const accounts = state ? state.accounts : []
  const healthNote = Object.keys(health).length > 0 ? pick(text, 'cloudCheckHint') : ''

  const rows =
    accounts.length === 0
      ? [React.createElement('p', { key: 'empty', className: 'dcm-muted' }, pick(text, 'cloudEmpty'))]
      : accounts.map((account) =>
          accountLine(account, text, busy, health[account.openid], {
            onSelect: (openid) => run(pick(text, 'cloudSetActive'), () => postJson('/marvis/cloud-select', { openid })),
            onRelogin: (item) => startLogin(item.loginType === 'WX' ? 'WX' : 'QC'),
            onRename: (item) => {
              const next = window.prompt(pick(text, 'cloudRenamePrompt'), item.label)
              if (next && next.trim()) {
                run(pick(text, 'cloudRename'), () => postJson('/marvis/cloud-rename', { openid: item.openid, label: next.trim() }))
              }
            },
            onRemove: (item) => {
              if (window.confirm(`${pick(text, 'cloudRemoveConfirm')} ${item.label} · ${item.tail}?`)) {
                run(pick(text, 'cloudRemove'), () => postJson('/marvis/cloud-remove', { openid: item.openid }))
              }
            },
          }),
        )
  const list =
    accounts.length === 0
      ? rows
      : [
          React.createElement(
            'table',
            { key: 'table', className: 'dcm-mail-table dcm-cloud-table', 'data-dsh-ui': 'marvis-cloud-table' },
            React.createElement(
              'thead',
              null,
              React.createElement(
                'tr',
                null,
                React.createElement('th', { scope: 'col' }, pick(text, 'dockAccount')),
                React.createElement('th', { scope: 'col' }, pick(text, 'dockState')),
                React.createElement('th', { scope: 'col' }, pick(text, 'cloudValidUntil')),
                React.createElement('th', { scope: 'col' }, ''),
              ),
            ),
            React.createElement('tbody', null, rows),
          ),
        ]

  return React.createElement(
    'div',
    { className: 'dcm-tab-body', 'data-tab': 'cloud' },
    React.createElement(
      Section,
      { title: pick(text, 'cloudTitle'), ui: 'cloud-accounts' },
      React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudHint')),
      React.createElement(
        'p',
        { key: 'check' },
        React.createElement('button', { type: 'button', disabled: busy, onClick: checkAll }, pick(text, 'cloudCheck')),
        ' ',
        healthNote ? React.createElement('span', { key: 'note', className: 'dcm-muted' }, healthNote) : null,
      ),
      list,
    ),
    React.createElement(
      Section,
      { title: pick(text, 'cloudAddTitle'), ui: 'cloud-add' },
      React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudImportHint')),
      React.createElement(
        'button',
        { key: 'import', type: 'button', disabled: busy, onClick: () => run(pick(text, 'cloudImport'), () => postJson('/marvis/cloud-import', {})) },
        pick(text, 'cloudImport'),
      ),
      ' ',
      React.createElement('button', { key: 'qq', type: 'button', disabled: busy, onClick: () => startLogin('QC') }, pick(text, 'cloudLoginQq')),
      ' ',
      React.createElement('button', { key: 'wx', type: 'button', disabled: busy, onClick: () => startLogin('WX') }, pick(text, 'cloudLoginWx')),
    ),
    React.createElement(
      Section,
      { title: pick(text, 'cloudLoginTitle'), ui: 'cloud-login' },
      React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudLoginHint')),
      React.createElement('textarea', {
        key: 'paste',
        value: callback,
        onChange: (event: { target: { value: string } }) => setCallback(event.target.value),
        placeholder: pick(text, 'cloudLoginPaste'),
        rows: 3,
        style: { width: '100%' },
      }),
      React.createElement(
        'div',
        { key: 'submit' },
        React.createElement(
          'button',
          { type: 'button', disabled: busy || !callback.trim(), onClick: submitLogin },
          pick(text, 'cloudLoginSubmit'),
        ),
      ),
    ),
    message ? React.createElement('p', { key: 'msg', className: 'dcm-muted' }, message) : null,
  )
}
