import * as React from 'react'
import { Row, Section } from '../ui.js'
import { fetchJson, postJson } from '../data.js'
import {
  dateText,
  errorText,
  pick,
  readHealth,
  readQrSession,
  readState,
  accountLine,
  type CloudHealth,
  type CloudState,
  type QrSession,
  type Text,
} from './cloud-parts.js'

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
  const qrPair = React.useState<QrSession | null>(null)
  const qr = qrPair[0]
  const setQr = qrPair[1]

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
    setQr(null)
    // Remember which provider was asked for: the paste box below is the fallback path for the
    // same attempt, so it has to exchange under the same login type.
    setPending({ state: '', type })
    postJson('/marvis/cloud-qr-start', { loginType: type })
      .then((payload: unknown) => {
        const session = readQrSession(payload)
        if (!session) throw new Error('no session')
        setQr(session)
        setMessage(session.phase === 'failed' ? `${text.actionFailed}: ${session.reason}` : pick(text, 'cloudQrOpened'))
        if (session.phase === 'pending') pollQr(session.id)
      })
      .catch((err: unknown) => {
        setMessage(`${text.actionFailed}: ${errorText(err)}`)
      })
      .finally(() => {
        setBusy(false)
      })
  }

  /**
   * Follow the round until the phone approves. The callback itself never comes to the client:
   * once the session reports `scanned` the panel posts the session id and the server finishes
   * the exchange with the device guid the round was opened under.
   */
  const pollQr = function (sessionId: string): void {
    let tries = 0
    const tick = function (): void {
      tries += 1
      postJson('/marvis/cloud-qr-poll', { sessionId })
        .then((payload: unknown) => {
          const session = readQrSession(payload)
          if (!session) return
          setQr(session)
          if (session.phase === 'scanned') {
            finishQr(session.id)
            return
          }
          if (session.phase === 'pending' && tries < 400) {
            window.setTimeout(tick, 1000)
            return
          }
          if (session.phase !== 'pending' && session.phase !== 'done') {
            setMessage(`${text.actionFailed}: ${session.reason || pick(text, 'cloudQrExpired')}`)
          }
        })
        .catch(() => {
          /* a dropped poll is not a failed round; the next tick retries */
          if (tries < 400) window.setTimeout(tick, 1500)
        })
    }
    window.setTimeout(tick, 1000)
  }

  const finishQr = function (sessionId: string): void {
    run(pick(text, 'cloudLoginSubmit'), () => postJson('/marvis/cloud-login', { sessionId }))
    setQr(null)
  }

  const cancelQr = function (): void {
    const current = qr
    setQr(null)
    if (!current) return
    postJson('/marvis/cloud-qr-cancel', { sessionId: current.id }).catch(() => {
      /* the round dies with the process anyway */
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

  /**
   * The QR card. It renders an `<img>` from a `data:` URL the server painted, so nothing here
   * needs a network fetch of its own, and the fallback paste box below keeps working when the
   * browser cannot be driven at all.
   */
  const qrCard = function (): React.ReactElement | null {
    if (!qr) return null
    if (qr.phase === 'pending' && qr.qr) {
      return React.createElement(
        'div',
        { key: 'qr', className: 'dcm-qr', 'data-dsh-ui': 'marvis-qr' },
        React.createElement('img', {
          key: 'img',
          className: 'dcm-qr-img',
          'data-dsh-ui': 'marvis-qr-img',
          src: qr.qr,
          alt: pick(text, 'cloudQrAlt'),
          width: 220,
          height: 220,
        }),
        React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudQrHint')),
        React.createElement(
          'button',
          { key: 'cancel', type: 'button', 'data-dsh-ui': 'marvis-qr-cancel', onClick: cancelQr },
          pick(text, 'cloudQrCancel'),
        ),
      )
    }
    if (qr.phase === 'scanned') {
      return React.createElement(
        'p',
        { key: 'qr', 'data-dsh-ui': 'marvis-qr-scanned', className: 'dcm-muted' },
        pick(text, 'cloudQrScanned'),
      )
    }
    if (qr.phase === 'failed' || qr.phase === 'expired') {
      return React.createElement(
        'p',
        { key: 'qr', 'data-dsh-ui': 'marvis-qr-failed', className: 'dcm-muted' },
        `${pick(text, qr.phase === 'expired' ? 'cloudQrExpired' : 'cloudQrFailed')}${qr.reason ? ` (${qr.reason})` : ''}`,
      )
    }
    return null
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
            { key: 'table', className: 'dcm-table dcm-cloud-table', 'data-dsh-ui': 'marvis-cloud-table' },
            React.createElement(
              'thead',
              null,
              React.createElement(
                'tr',
                null,
                React.createElement('th', { scope: 'col' }, pick(text, 'dockAccount')),
                React.createElement('th', { scope: 'col' }, pick(text, 'dockState')),
                React.createElement('th', { scope: 'col' }, pick(text, 'cloudValidUntil')),
                React.createElement('th', { scope: 'col', className: 'dcm-td-ops' }, pick(text, 'accountTableActions') || ''),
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
        React.createElement(
          'button',
          { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: checkAll, 'data-dsh-ui': 'marvis-cloud-check' },
          pick(text, 'cloudCheck'),
        ),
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
        'div',
        { key: 'actions', className: 'dcm-actions' },
        React.createElement(
          'button',
          { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: () => run(pick(text, 'cloudImport'), () => postJson('/marvis/cloud-import', {})), 'data-dsh-ui': 'marvis-cloud-import' },
          pick(text, 'cloudImport'),
        ),
        React.createElement(
          'button',
          { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: () => startLogin('QC'), 'data-dsh-ui': 'marvis-cloud-login-qq' },
          pick(text, 'cloudLoginQq'),
        ),
        React.createElement(
          'button',
          { type: 'button', className: 'dcm-button dcm-small', disabled: busy, onClick: () => startLogin('WX'), 'data-dsh-ui': 'marvis-cloud-login-wx' },
          pick(text, 'cloudLoginWx'),
        ),
      ),
    ),
    React.createElement(
      Section,
      { title: pick(text, 'cloudLoginTitle'), ui: 'cloud-login' },
      React.createElement('p', { key: 'hint', className: 'dcm-muted' }, pick(text, 'cloudLoginHint')),
      qrCard(),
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
        { key: 'submit', className: 'dcm-actions' },
        React.createElement(
          'button',
          { type: 'button', className: 'dcm-button dcm-small', disabled: busy || !callback.trim(), onClick: submitLogin, 'data-dsh-ui': 'marvis-cloud-login-submit' },
          pick(text, 'cloudLoginSubmit'),
        ),
      ),
    ),
    message ? React.createElement('p', { key: 'msg', className: 'dcm-muted' }, message) : null,
  )
}
