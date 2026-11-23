import * as React from 'react'
import { ActionResult } from '../ui.js'

type Text = Record<string, string>
type ActionFn = (kind: string, ref: string | null, payload?: Record<string, unknown>) => void

interface ActivityItem {
  at?: unknown
  kind?: string
  label?: string
  tested?: number
  passed?: number | string
  added?: number
  code?: string
  reason?: string
}
interface Policy {
  autoSwitch?: boolean
  switchOnQuota?: boolean
  switchOnRateLimit?: boolean
}
interface PoolLike {
  usable?: unknown
  benched?: unknown
  file?: unknown
}
interface ResultLike {
  ok?: boolean
  text: React.ReactNode
}
interface ActivityRowsParams {
  activity: ActivityItem[]
}
interface BodyParams {
  text: Text
  result: ResultLike | null
  busy: boolean | undefined
  act: ActionFn
  picked: string[]
  total: number
  selectAll: () => void
  selectNone: () => void
  rows: React.ReactElement[]
  policy: Policy
  pool: PoolLike
  importMode: string
  setImportMode: (value: string) => void
  fileRef: React.RefObject<HTMLInputElement | null>
  activityRows: React.ReactElement[]
}

export function ActivityRows(p: ActivityRowsParams): React.ReactElement[] {
  return p.activity.map(function (item, index) {
    var detail: string[] = []
    if (item.label) detail.push(item.label)
    if (typeof item.tested === 'number') detail.push(item.passed + '/' + item.tested)
    if (typeof item.added === 'number') detail.push('+' + item.added)
    if (item.code) detail.push(item.code)
    if (item.reason) detail.push(item.reason)
    return React.createElement(
      'li',
      { key: 'act-' + index, className: 'dcm-item dcm-activity', 'data-dsh-ui': 'marvis-activity-' + index },
      React.createElement('span', { className: 'dcm-badge' }, item.kind),
      React.createElement('span', { className: 'dcm-muted' }, String(item.at || '').replace('T', ' ').slice(0, 19)),
      React.createElement('span', null, detail.join(' · ')),
    )
  })
}

export function renderAccountsBody(p: BodyParams): React.ReactElement {
  return React.createElement(
    'div',
    { 'data-dsh-ui': 'marvis-accounts' },
    React.createElement(ActionResult, { result: p.result }),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.poolTitle),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('span', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-count' },
          p.text.poolSelected!.replace('{n}', String(p.picked.length)).replace('{total}', String(p.total))),
        React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: p.busy, onClick: p.selectAll, 'data-dsh-ui': 'marvis-select-all' }, p.text.selectAll),
        React.createElement('button', { type: 'button', className: 'dcm-button dcm-small', disabled: p.busy, onClick: p.selectNone, 'data-dsh-ui': 'marvis-select-none' }, p.text.selectNone),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy || p.picked.length === 0,
          onClick: function () { p.act('batch', null, { refs: p.picked }) },
          'data-dsh-ui': 'marvis-batch-test',
        }, p.text.batchTest),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy,
          onClick: function () { p.act('redetect', null, {}) },
          'data-dsh-ui': 'marvis-redetect',
        }, p.text.redetect),
      ),
      React.createElement('ul', { className: 'dcm-list' }, p.rows),
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.poolPolicyTitle),
      React.createElement('p', { className: 'dcm-muted' }, p.text.poolPolicyHint),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('span', {
          className: 'dcm-muted',
          'data-dsh-ui': 'marvis-pool-stats',
        }, p.text.poolStats!
          .replace('{usable}', String(p.pool.usable || 0))
          .replace('{benched}', String(p.pool.benched || 0))),
        React.createElement('button', {
          type: 'button',
          className: p.policy.autoSwitch ? 'dcm-button' : 'dcm-button dcm-danger',
          disabled: p.busy,
          onClick: function () { p.act('pool', null, { autoSwitch: !p.policy.autoSwitch }) },
          'data-dsh-ui': 'marvis-auto-switch',
        }, p.policy.autoSwitch ? p.text.autoSwitchOn : p.text.autoSwitchOff),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button dcm-small',
          disabled: p.busy || !p.policy.autoSwitch,
          onClick: function () { p.act('pool', null, { switchOnQuota: !p.policy.switchOnQuota }) },
          'data-dsh-ui': 'marvis-switch-quota',
        }, p.text.switchQuota + ': ' + (p.policy.switchOnQuota ? p.text.on : p.text.off)),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button dcm-small',
          disabled: p.busy || !p.policy.autoSwitch,
          onClick: function () { p.act('pool', null, { switchOnRateLimit: !p.policy.switchOnRateLimit }) },
          'data-dsh-ui': 'marvis-switch-ratelimit',
        }, p.text.switchRateLimit + ': ' + (p.policy.switchOnRateLimit ? p.text.on : p.text.off)),
      ),
      React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-pool-file' },
        p.text.poolPolicyFile + ': ' + String(p.pool.file || '—')),
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.exportAccounts + ' / ' + p.text.importAccounts),
      React.createElement('p', { className: 'dcm-muted' }, p.text.exportWarn),
      React.createElement(
        'div',
        { className: 'dcm-actions' },
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button',
          disabled: p.busy,
          onClick: function () { p.act('export', null, { includeTokens: false }) },
          'data-dsh-ui': 'marvis-export',
        }, p.text.exportAccounts),
        React.createElement('button', {
          type: 'button',
          className: 'dcm-button dcm-danger',
          disabled: p.busy,
          onClick: function () { p.act('export', null, { includeTokens: true }) },
          'data-dsh-ui': 'marvis-export-tokens',
        }, p.text.exportAccounts + ' (token)'),
        React.createElement('select', {
          value: p.importMode,
          disabled: p.busy,
          onChange: function (event: React.ChangeEvent<HTMLSelectElement>) { p.setImportMode(event.target.value) },
          'aria-label': p.text.importMode,
          'data-dsh-ui': 'marvis-import-mode',
        },
          React.createElement('option', { value: 'merge' }, p.text.importMerge),
          React.createElement('option', { value: 'replace' }, p.text.importReplace),
        ),
        React.createElement('input', {
          ref: p.fileRef,
          type: 'file',
          accept: 'application/json,.json',
          disabled: p.busy,
          'data-dsh-ui': 'marvis-import-file',
          onChange: function (event: React.ChangeEvent<HTMLInputElement>) {
            var file = event.target.files && event.target.files[0]
            if (!file) return
            var reader = new FileReader()
            reader.onload = function () {
              try {
                var parsed = JSON.parse(String(reader.result || '{}'))
                p.act('import', null, { payload: parsed, mode: p.importMode })
              } catch (error) {
                p.act('import', null, { payload: null, mode: p.importMode })
              }
            }
            reader.readAsText(file)
            event.target.value = ''
          },
        }),
      ),
    ),
    React.createElement(
      'section',
      { className: 'dcm-section' },
      React.createElement('h3', { className: 'dcm-section-title' }, p.text.activityTitle),
      p.activityRows.length
        ? React.createElement('ul', { className: 'dcm-list', 'data-dsh-ui': 'marvis-activity' }, p.activityRows)
        : React.createElement('p', { className: 'dcm-muted', 'data-dsh-ui': 'marvis-activity-empty' }, p.text.activityEmpty),
    ),
  )
}
