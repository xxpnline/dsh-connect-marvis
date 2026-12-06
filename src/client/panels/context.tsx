/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The near-window reminder (v1.24.36) — the one settings field with a real operator decision
 * behind it, so it gets its own tab rather than a line in the diagnostics dump.
 *
 * The page is deliberately a single number plus presets: 0 disables, 0.85 is the default, and
 * the reminder can only arrive while the conversation can still send a request. The small print
 * says that out loud, because a user who only learns about compression after
 * `CONTEXT_WINDOW_EXCEEDED` cannot act on it: that turn never reaches the model.
 *
 * Saved through `/marvis/context-warn`, which writes DSH's settings service. The panel keeps
 * edits local until 保存, matching the pool-policy card next door.
 */
import * as React from 'react'
import { postJson, describeError } from '../data.js'
import { ACTION_CONTEXT_WARN, isRecord } from '../types.js'
import { Section } from '../ui.js'

type Text = Record<string, string>

interface ContextData {
  summary?: { contextWarnRatio?: unknown }
}

const PRESETS = [0, 0.7, 0.8, 0.85, 0.9, 0.95]

function savedRatio(data: unknown): number {
  const payload = isRecord(data) ? (data as ContextData) : {}
  const summary = isRecord(payload.summary) ? payload.summary : {}
  const value = summary.contextWarnRatio
  return typeof value === 'number' && Number.isFinite(value) ? value : 0.85
}

export function ContextPanel(props: { text: Text; data?: unknown }): React.ReactElement {
  const text = props.text
  const initialSaved = savedRatio(props.data)
  const savedPair = React.useState<number>(initialSaved)
  const saved = savedPair[0]
  const setSaved = savedPair[1]
  React.useEffect(function () {
    setSaved(initialSaved)
  }, [initialSaved])
  // Keep the draft as text: a `number` state cannot represent the intermediate "0." while
  // someone types a ratio, and `Number('') === 0` would silently jump the field to Off.
  const draftPair = React.useState<string | null>(null)
  const draft = draftPair[0] ?? String(saved)
  const setDraft = draftPair[1]
  const busyPair = React.useState(false)
  const busy = busyPair[0]
  const setBusy = busyPair[1]
  const statusPair = React.useState<{ ok: boolean; text: string } | null>(null)
  const status = statusPair[0]
  const setStatus = statusPair[1]

  const save = function (): void {
    const trimmed = draft.trim()
    const value = trimmed === '' ? Number.NaN : Number(trimmed)
    if (!Number.isFinite(value) || value < 0 || value > 0.99) {
      setStatus({ ok: false, text: text.contextInvalid || 'Enter a number between 0 and 0.99.' })
      return
    }
    setBusy(true)
    setStatus(null)
    postJson(ACTION_CONTEXT_WARN, { contextWarnRatio: value })
      .then(function (response: unknown) {
        const ok = isRecord(response) && Boolean(response.ok)
        if (!ok) {
          setStatus({ ok: false, text: text.contextSaveFailed || 'Save failed.' })
          return
        }
        const next = isRecord(response) && typeof response.contextWarnRatio === 'number' ? response.contextWarnRatio : value
        setSaved(next)
        setDraft(String(next))
        setStatus({ ok: true, text: text.contextSaved || 'Saved.' })
      })
      .catch(function (error: unknown) {
        setStatus({ ok: false, text: describeError(error) })
      })
      .then(function () {
        setBusy(false)
      })
  }

  const presetButtons = PRESETS.map(function (value) {
    return React.createElement(
      'button',
      {
        key: String(value),
        type: 'button',
        className: 'dcm-button dcm-small',
        'data-dsh-ui': 'marvis-context-preset-' + String(value).replace('.', '-'),
        onClick: function () { setDraft(String(value)) },
      },
      value === 0 ? (text.contextOff || 'Off') : String(value),
    )
  })

  return React.createElement(
    'div',
    { className: 'dcm-context-panel', 'data-dsh-ui': 'marvis-context-panel' },
    React.createElement(Section, { ui: 'marvis-context-section', title: text.contextTitle || 'Context reminder' },
      React.createElement('p', { className: 'dcm-muted' }, text.contextIntro || ''),
      React.createElement(
        'label',
        { className: 'dcm-field' },
        React.createElement('span', { className: 'dcm-field-k' }, text.contextRatioLabel || 'Warn at'),
        React.createElement('input', {
          type: 'number',
          min: 0,
          max: 0.99,
          step: 0.01,
          value: draft,
          disabled: busy,
          'data-dsh-ui': 'marvis-context-ratio',
          onChange: function (event: React.ChangeEvent<HTMLInputElement>) {
            setDraft(event.target.value)
          },
        }),
      ),
      React.createElement('div', { className: 'dcm-context-presets', 'data-dsh-ui': 'marvis-context-presets' }, presetButtons),
      React.createElement(
        'div',
        { className: 'dcm-context-actions' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dcm-button dcm-small',
            disabled: busy,
            onClick: save,
            'data-dsh-ui': 'marvis-context-save',
          },
          busy ? (text.saving || 'Saving…') : (text.contextSave || 'Save'),
        ),
        React.createElement('span', { className: 'dcm-caption dcm-muted', 'data-dsh-ui': 'marvis-context-saved-value' },
          (text.contextCurrent || 'Current') + ': ' + String(saved)),
      ),
    ),
    status
      ? React.createElement(
        'p',
        {
          className: 'dcm-muted',
          role: 'status',
          'data-dsh-ui': 'marvis-context-status',
          'data-ok': status.ok ? '1' : '0',
        },
        status.text,
      )
      : null,
    React.createElement(Section, { ui: 'marvis-context-help', title: text.contextHelpTitle || 'How it behaves' },
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteDefault || ''),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteOff || ''),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteOnce || ''),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteBeforeWall || ''),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteNoTrim || ''),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNoteRecovery || ''),
    ),
  )
}
