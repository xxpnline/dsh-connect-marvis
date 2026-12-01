/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { EmptyState, LoadError, Modal, Row, Section } from '../ui.js'
import { fetchJson, postJson, describeError } from '../data.js'
import { CLOUD_POOL_PATH, isRecord } from '../types.js'
import { ActivitySection, activityNextOffset, activityQuery, type ActivityItem, type ActivityPage } from './activity.js'
import { formatText } from '../format.js'
import { AutoSwitchPanel } from './switch-panel.js'
import {
  dateText,
  errorText,
  pick,
  readBench,
  readCredits,
  readHealth,
  readQrSession,
  readState,
  accountLine,
  type CloudAccount,
  type CloudBench,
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
export function CloudPanel(props: { text: Text; data?: unknown }): React.ReactElement {
  const text = props.text
  // The vault and the per-account wallets are two of the nine reads the console polls. The panel
  // still re-reads right after an action (a rename has to show immediately), but the first paint
  // no longer needs a round trip of its own -- it rides the poller like every other tab.
  const polled = isRecord(props.data) ? props.data : {}
  const polledState = readState(polled.cloudAccounts)
  const credits = readCredits(polled.cloudWallets)
  // The bench table has its own route rather than a tenth dashboard read: the poller's nine are
  // pinned by contract, and a paused account is only interesting on this tab. Null means "not
  // answered yet", which falls back to the polled payload; once it answers, an empty table means
  // nobody is paused and must stop the fallback from resurrecting a stale row.
  const benchPair = React.useState<Record<string, CloudBench> | null>(null)
  const benchLoaded = benchPair[0]
  const setBench = benchPair[1]
  const bench = benchLoaded || readBench(polled.cloudPool)
  const statePair = React.useState<CloudState | null>(null)
  // Local wins once an action has re-read; the polled copy is what fills the first frame.
  const state = statePair[0] || polledState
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
  // Same reason as `health` below: the sandbox hands back null, and the paste box reads it on
  // every render (`!callback.trim()` on the submit button), not just after the first keystroke.
  const callback = callbackPair[0] || ''
  const setCallback = callbackPair[1]
  const healthPair = React.useState<Record<string, CloudHealth>>({})
  // `|| {}` is not decoration: the test sandbox's useState returns [null, fn], and this panel
  // reads the map during render -- the composer already guards its copy the same way.
  const health = healthPair[0] || {}
  const setHealth = healthPair[1]
  const qrPair = React.useState<QrSession | null>(null)
  const qr = qrPair[0]
  const setQr = qrPair[1]
  // Which account a dialog is about, and the name being typed. Null means "no dialog open".
  // Replacing the browser's prompt/confirm keeps the question inside the panel's own styling
  // and makes both paths assertable from the element tree.
  const dialogPair = React.useState<{ kind: 'rename' | 'remove'; openid: string; label: string; tail: string } | null>(null)
  const dialog = dialogPair[0]
  const setDialog = dialogPair[1]
  const draftLabelPair = React.useState('')
  const draftLabel = draftLabelPair[0]
  const setDraftLabel = draftLabelPair[1]
  // "No accounts" and "not loaded yet" are different screens. Before v1.5 both fell through to
  // the empty block, so a slow first read looked like a vault with nothing in it.
  const loadedPair = React.useState(false)
  const loaded = loadedPair[0]
  const setLoaded = loadedPair[1]
  const loadErrorPair = React.useState('')
  const loadError = loadErrorPair[0]
  const setLoadError = loadErrorPair[1]
  // v1.15: the activity log lives on this tab now. Same rules as it had on the accounts tab --
  // the unfiltered first page is the poll itself, so opening the tab costs no extra request.
  const activityPagePair = React.useState<ActivityPage | null>(null)
  const activityPage = activityPagePair[0]
  const setActivityPage = activityPagePair[1]
  const activityBusyPair = React.useState(false)
  const setActivityBusy = activityBusyPair[1]

  const refresh = React.useCallback(function (): void {
    fetchJson('/marvis/cloud-accounts')
      .then((payload) => {
        const next = readState(payload)
        if (next) setState(next)
        setLoadError('')
      })
      .catch((err: unknown) => {
        // Keep the last good view: a transient read failure should not blank a working table.
        // The banner above it is what tells the operator the numbers are old.
        setLoadError(describeError(err))
      })
      .finally(() => setLoaded(true))
    // Badges only, so a failure is allowed to stay invisible: on a server older than v1.16 the
    // route 404s, and an error banner about a decorative read would bury the one that matters.
    fetchJson(CLOUD_POOL_PATH)
      .then((payload) => setBench(readBench(payload)))
      .catch(() => setBench({}))
  }, [])

  React.useEffect(() => {
    refresh()
  }, [refresh])

  const loadActivity = function (kind: string | null, offset: number, append: boolean): void {
    if (!kind && offset === 0) { setActivityPage(null); return }
    setActivityBusy(true)
    fetchJson(activityQuery(kind, offset, 20)).then(
      (payload) => {
        const record = isRecord(payload) ? payload : {}
        const rows = Array.isArray(record.items) ? (record.items as ActivityItem[]) : []
        const previous = append && activityPage && activityPage.kind === kind ? activityPage.rows : []
        setActivityPage({ kind: kind, rows: previous.concat(rows), next: activityNextOffset(payload) })
        setActivityBusy(false)
      },
      (error: unknown) => {
        setActivityPage({ kind: kind, rows: [], next: null, error: describeError(error) })
        setActivityBusy(false)
      },
    )
  }
  const pickKind = function (kind: string | null): void { loadActivity(kind, 0, false) }
  const loadMore = function (): void {
    if (!activityPage || activityPage.next === null) return
    loadActivity(activityPage.kind, activityPage.next, true)
  }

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
  const currentLabel = function (list: CloudAccount[], none: string): string {
    const active = list.find((item) => item.active)
    if (!active) return none
    return active.label || active.tail || active.openid || none
  }

  const rows =
    !loaded
      ? [React.createElement('p', { key: 'loading', className: 'dcm-loading', 'data-dsh-ui': 'marvis-cloud-loading' },
        React.createElement('span', { className: 'dcm-spinner' }),
        pick(text, 'refreshing'))]
      : accounts.length === 0
      ? [React.createElement(EmptyState, {
        key: 'empty',
        ui: 'marvis-cloud-empty',
        title: pick(text, 'cloudEmptyTitle'),
        hint: pick(text, 'cloudEmptyHint'),
      })]
      : accounts.map((account) =>
          accountLine(account, text, busy, health[account.openid], credits[account.openid], {
            onSelect: (openid) => run(pick(text, 'cloudSetActive'), () => postJson('/marvis/cloud-select', { openid })),
            onRelogin: (item) => startLogin(item.loginType === 'WX' ? 'WX' : 'QC'),
            onRename: (item) => {
              setDraftLabel(item.label)
              setDialog({ kind: 'rename', openid: item.openid, label: item.label, tail: item.tail })
            },
            onRemove: (item) => {
              setDialog({ kind: 'remove', openid: item.openid, label: item.label, tail: item.tail })
            },
          }, bench[account.openid]),
        )
  /**
   * Both dialogs end here: the same run() wrapper, the same outline on failure, so a rejected
   * rename and a failed remove read the same way.
   */
  const commitDialog = function (): void {
    if (!dialog) return
    if (dialog.kind === 'rename') {
      const next = draftLabel.trim()
      if (!next || next === dialog.label) { setDialog(null); return }
      run(pick(text, 'cloudRename'), () => postJson('/marvis/cloud-rename', { openid: dialog.openid, label: next }))
    } else {
      run(pick(text, 'cloudRemove'), () => postJson('/marvis/cloud-remove', { openid: dialog.openid }))
    }
    setDialog(null)
  }

  const dialogNode = dialog
    ? React.createElement(Modal, {
      id: dialog.kind,
      title: pick(text, dialog.kind === 'rename' ? 'modalRenameTitle' : 'modalRemoveTitle'),
      body: dialog.kind === 'rename'
        ? null
        : formatText(pick(text, 'modalRemoveBody'), { label: dialog.label, tail: dialog.tail }),
      field: dialog.kind === 'rename'
        ? React.createElement('label', { className: 'dcm-field' },
          React.createElement('span', { className: 'dcm-field-k' }, pick(text, 'modalRenameLabel')),
          React.createElement('input', {
            value: draftLabel,
            'data-dsh-ui': 'marvis-modal-input',
            onChange: (event: { target: { value: string } }) => setDraftLabel(event.target.value),
          }))
        : null,
      confirmLabel: pick(text, dialog.kind === 'rename' ? 'save' : 'modalConfirm'),
      cancelLabel: pick(text, 'modalCancel'),
      danger: dialog.kind === 'remove',
      busy: busy,
      onConfirm: commitDialog,
      onCancel: () => setDialog(null),
    })
    : null

  // v1.12: rows in one bordered block, no header -- the same shape as the account pool, and
  // the same reason: a header repeating four short labels costs a line every time and the
  // columns still do not fit.
  const list =
    accounts.length === 0
      ? rows
      : [React.createElement('div', { key: 'rows', className: 'dcm-pool', 'data-dsh-ui': 'marvis-cloud-table' }, rows)]

  return React.createElement(
    'div',
    { className: 'dcm-tab-body', 'data-tab': 'cloud' },
    React.createElement(
      Section,
      { title: pick(text, 'cloudTitle'), ui: 'cloud-accounts' },
      React.createElement(
        'p',
        { key: 'current', className: 'dcm-cloud-now', 'data-dsh-ui': 'marvis-cloud-now' },
        React.createElement('span', { key: 'k', className: 'dcm-cloud-now-k' }, pick(text, 'cloudNowUsing')),
        React.createElement(
          'span',
          { key: 'v', className: 'dcm-cloud-now-v' },
          currentLabel(accounts, pick(text, 'cloudNowNone')),
        ),
      ),
      loadError ? React.createElement(LoadError, {
        key: 'load-error',
        message: formatText(pick(text, 'loadFailed'), { message: loadError }),
        retryLabel: pick(text, 'retry'),
        onRetry: refresh,
      }) : null,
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
      // v1.22: the auto-switch toggle, here rather than on the long-gone account-pool tab.
      // Deliberately above the list: with eight accounts the rows push anything below them off
      // the first screen, and a control the user cannot see is the exact bug this version fixes.
      // The counts come from the same list and bench table below, so the stats line agrees with
      // the rows instead of claiming "usable 0".
      React.createElement(AutoSwitchPanel, {
        key: 'switch',
        text,
        data: polled,
        usable: Math.max(0, accounts.filter((a) => !a.expired && !bench[a.openid]).length),
        benched: Object.keys(bench).length,
      }),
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
          // The one action on this panel that is worth a filled button: it is the only path that
          // changes the vault from a pasted URL. Everything else here is secondary.
          { type: 'button', className: 'dcm-button dcm-small dcm-primary', disabled: busy || !callback.trim(), onClick: submitLogin, 'data-dsh-ui': 'marvis-cloud-login-submit' },
          pick(text, 'cloudLoginSubmit'),
        ),
      ),
    ),
    ActivitySection({
      text: text,
      activity: polled.activity,
      page: activityPage,
      onPick: pickKind,
      onMore: loadMore,
    }),
    message ? React.createElement('p', { key: 'msg', className: 'dcm-muted' }, message) : null,
    dialogNode,
  )
}
