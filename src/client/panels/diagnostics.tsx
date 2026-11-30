/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { EmptyState, Row, Section } from '../ui.js'
import { connectionText, diagnosticsText, formatBalance, formatText } from '../format.js'
import { localeId } from '../locale.js'

type Text = Record<string, string>

interface Gateway {
  host?: string
  port?: string | number
  reachable?: unknown
  agentReady?: unknown
  authSource?: string
  maskedToken?: string
}
interface DiagError {
  where?: string
  code?: string
  message?: string
}
interface Report {
  gateway?: Gateway
  version?: string
  stateDir?: string
  models?: unknown[]
  limiter?: { enabled?: unknown; minIntervalMs?: string | number; maxConcurrent?: string | number }
  budget?: { enabled?: unknown; dailyTokens?: unknown; usedTokens?: unknown; cachedTokens?: unknown; inputTokens?: unknown; outputTokens?: unknown; ledgerTokens?: unknown; unlimited?: unknown }
  errors?: DiagError[]
  checkedAt?: string
}
interface DiagCheck {
  /** What to try about it; empty when the server has no advice for this id. */
  hint?: string
  hintEn?: string
  id?: string
  label?: string
  labelEn?: string
  level?: string
  detail?: string
}
interface CheckSummary {
  ok?: number
  warn?: number
  fail?: number
}
interface DiagnosticsData {
  summary?: unknown
  /** The cloud provider catalogue; in cloud-only mode this is what the picker lists. */
  models?: { cloud?: { models?: unknown[] } }
  diagnostics?: {
    report?: Report
    generatedAt?: string
    checks?: DiagCheck[]
    summary?: CheckSummary
  }
}
interface DiagnosticsTabProps {
  text: unknown
  data: unknown
}

/** A marker may not contain whitespace, so ids that do are folded to dashes. */
function checkMarker(check: DiagCheck, index: number): string {
  var raw = String(check.id || 'check-' + index)
  return raw.replace(/[^A-Za-z0-9._:-]/g, '-')
}

function checkLevel(level: string | undefined): string {
  return level === 'ok' || level === 'warn' || level === 'fail' ? level : 'warn'
}

function checkLabel(check: DiagCheck, text: Text): string {
  if (localeId() === 'zh') return check.label || check.id || ''
  return check.labelEn || check.label || check.id || ''
}

function checkHint(check: DiagCheck): string {
  if (localeId() === 'zh') return check.hint || ''
  return check.hintEn || check.hint || ''
}

/** Counts come from the server; when they are missing they are derived so the badge never lies. */
function checkCounts(checks: DiagCheck[], summary: CheckSummary | undefined): CheckSummary {
  if (summary && (typeof summary.ok === 'number' || typeof summary.warn === 'number' || typeof summary.fail === 'number')) {
    return { ok: Number(summary.ok || 0), warn: Number(summary.warn || 0), fail: Number(summary.fail || 0) }
  }
  var counts: CheckSummary = { ok: 0, warn: 0, fail: 0 }
  checks.forEach(function (check) {
    var level = checkLevel(check.level)
    counts[level as 'ok' | 'warn' | 'fail'] = Number(counts[level as 'ok' | 'warn' | 'fail'] || 0) + 1
  })
  return counts
}

/**
 * A section title with one verb on its right. The activity log grew the same shape in v1.9; the
 * class is shared so both heads line up with each other.
 */
function sectionHead(title: string | undefined, action: React.ReactElement): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-section-head' },
    React.createElement('span', { className: 'dcm-section-title', style: { marginBottom: 0 } }, title),
    action,
  )
}

function checksSection(payload: { checks?: DiagCheck[]; summary?: CheckSummary }, text: Text, action?: React.ReactElement | null): React.ReactElement | null {
  var checks = payload.checks
  if (!Array.isArray(checks) || checks.length === 0) return null
  var counts = checkCounts(checks, payload.summary)
  var line = String(text.diagChecksSummary || '{ok}/{warn}/{fail}')
  line = formatText(line, { ok: counts.ok, warn: counts.warn, fail: counts.fail })
  return React.createElement(
    Section,
    { title: action ? sectionHead(text.diagChecks, action) : text.diagChecks, ui: 'marvis-diag-checks' },
    React.createElement(
      'div',
      { className: 'dcm-checks', 'data-dsh-ui': 'marvis-checks' },
      React.createElement(
        'p',
        { className: 'dcm-checks-summary', 'data-dsh-ui': 'marvis-checks-summary' },
        React.createElement('span', { className: 'dcm-badge dcm-check-ok' }, String(counts.ok) + ' ' + String(text.diagLevelOk || 'ok')),
        React.createElement('span', { className: 'dcm-badge dcm-check-warn' }, String(counts.warn) + ' ' + String(text.diagLevelWarn || 'warn')),
        React.createElement('span', { className: 'dcm-badge dcm-check-fail' }, String(counts.fail) + ' ' + String(text.diagLevelFail || 'fail')),
        React.createElement('span', { className: 'dcm-muted' }, line),
      ),
      checks.map(function (check, index) {
        var level = checkLevel(check.level)
        var marker = 'marvis-check-' + checkMarker(check, index)
        var advice = checkHint(check)
        return React.createElement(
          'div',
          { key: marker, className: 'dcm-check dcm-check-' + level, 'data-dsh-ui': marker, 'data-level': level },
          React.createElement('span', { className: 'dcm-check-dot' }),
          React.createElement('span', { className: 'dcm-check-label' }, checkLabel(check, text)),
          React.createElement('span', { className: 'dcm-check-detail' }, check.detail || ''),
          advice && level !== 'ok'
            ? React.createElement(
              'details',
              { className: 'dcm-check-hint' },
              React.createElement('summary', { 'data-dsh-ui': marker + '-hint' }, text.checkHint || ''),
              React.createElement('p', { className: 'dcm-check-advice' }, advice),
            )
            : null,
        )
      }),
    ),
  )
}

export function DiagnosticsTab(props: DiagnosticsTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as DiagnosticsData
  var payload = data.diagnostics
  // Declared before the empty-state return: a hook after an early return runs on some renders
  // and not others, which is the one rule the React hook checker will not forgive.
  var copyPair = React.useState(false)
  if (!payload || !payload.report) {
    return React.createElement(EmptyState, { ui: 'marvis-diagnostics-empty', title: text.noData, hint: text.diagnosticsEmptyHint })
  }
  var report = payload.report
  var gateway = report.gateway || {}
  // v1.15.1: cloud-only installs never call the local gateway, so the four rows that describe
  // that probe (its host, its reachability, its agent state, its token) would all read "否" on
  // a console that works. Ask the question this profile actually answers instead.
  var summary = data.summary as Record<string, unknown> | undefined
  var cloudMode = !!summary && summary.mode === 'cloud'
  var cloudView = cloudMode && summary && typeof summary.cloud === 'object' && summary.cloud ? summary.cloud as Record<string, unknown> : null
  var cloudAccounts = cloudView ? Number(cloudView.accounts) || 0 : 0
  var cloudUsable = cloudView ? Number(cloudView.usable) || 0 : 0
  var cloudActive = cloudView && typeof cloudView.active === 'string' ? String(cloudView.active) : ''
  var modelList = data.models && data.models.cloud && Array.isArray(data.models.cloud.models) ? data.models.cloud.models : null
  var checks = checksSection(payload, text)
  var copied = copyPair[0]
  var setCopied = copyPair[1]
  // Reuses the shell's result-line idiom: one word of feedback, replaced on every press.
  var copyLabel = copied ? (text.copied || text.copyDiagnostics) : text.copyDiagnostics
  var onCopy = function (): void {
    var body = diagnosticsText(payload, report.version)
    var nav = typeof navigator === 'undefined' ? null : navigator
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      nav.clipboard.writeText(body).then(function () { setCopied(true) }, function () { setCopied(false) })
      return
    }
    // Older/embedded webviews have no async clipboard; the console is local, so a textarea
    // and execCommand still works there and is better than a button that does nothing.
    try {
      var box = document.createElement('textarea')
      box.value = body
      document.body.appendChild(box)
      box.select()
      document.execCommand('copy')
      document.body.removeChild(box)
      setCopied(true)
    } catch (_error) {
      setCopied(false)
    }
  }
  const copyButton = React.createElement(
    'button',
    {
      key: 'copy',
      type: 'button',
      className: 'dcm-button dcm-small' + (copied ? ' dcm-button-on' : ''),
      onClick: onCopy,
      'data-dsh-ui': 'marvis-diag-copy',
    },
    copyLabel,
  )
  // The verb belongs on the head of the block it copies (v1.12). When there are no checks the
  // head still exists, so the button never floats on a line of its own.
  const checksWithAction = checks
    ? checksSection(payload, text, copyButton)
    : sectionHead(text.diagChecks, copyButton)
  return React.createElement(
    'div',
    null,
    checksWithAction,
    React.createElement(
      Section,
      { title: text.diagConnection, ui: 'marvis-diag-connection' },
      React.createElement(Row, { label: text.diagLink || text.connection, value: connectionText(data.summary, text) as React.ReactNode }),
      cloudMode
        ? React.createElement(Row, { label: text.cloudTitle, value: String(cloudUsable) + ' / ' + String(cloudAccounts), ui: 'marvis-diag-cloud-accounts' })
        : React.createElement(Row, { label: text.gatewayHost, value: gateway.host + ':' + gateway.port }),
      cloudMode
        ? React.createElement(Row, { label: text.accountsActive, value: cloudActive ? cloudActive.slice(-4) : text.cloudNowNone, ui: 'marvis-diag-cloud-active' })
        : React.createElement(Row, { label: text.reachable, value: gateway.reachable ? text.yes : text.no }),
      cloudMode
        ? null
        : React.createElement(Row, { label: text.agentReady, value: gateway.agentReady ? text.yes : text.no }),
      cloudMode
        ? null
        : React.createElement(Row, { label: text.authSource, value: gateway.authSource }),
      cloudMode
        ? null
        : React.createElement(Row, { label: text.maskedToken, value: gateway.maskedToken }),
    ),
    React.createElement(
      Section,
      { title: text.diagState, ui: 'marvis-diag-state' },
      React.createElement(Row, { label: text.version, value: report.version }),
      React.createElement(Row, { label: text.stateDir, value: report.stateDir }),
      React.createElement(Row, {
        label: text.modelCount,
        // The picker's own list is the honest count: in cloud-only mode the local catalogue
        // is not registered, so counting it says "1 model" above a tab that lists six.
        value: String(modelList ? modelList.length : (report.models || []).length),
      }),
    ),
    cloudMode
      ? null
      : React.createElement(
        Section,
        { title: text.diagLimiter, ui: 'marvis-diag-limiter' },
        React.createElement(Row, { label: text.limiterEnabled, value: report.limiter && report.limiter.enabled ? text.yes : text.no }),
        React.createElement(Row, { label: text.minInterval, value: report.limiter ? report.limiter.minIntervalMs + ' ms' : '—' }),
        React.createElement(Row, { label: text.maxConcurrent, value: report.limiter ? report.limiter.maxConcurrent : '—' }),
      ),
    React.createElement(
      Section,
      { title: text.diagBudget, ui: 'marvis-diag-budget' },
      React.createElement(Row, { label: text.budgetEnabled, value: report.budget && report.budget.enabled ? text.yes : text.no }),
      React.createElement(Row, { label: text.budgetDaily, value: report.budget ? (report.budget.unlimited ? text.budgetUnlimited : formatBalance(report.budget.dailyTokens, localeId())) : '—' }),
      React.createElement(Row, { label: text.today, value: report.budget ? formatBalance(report.budget.usedTokens, localeId()) : '—' }),
      // v1.17: the ledger's cache-inclusive total next to the gate's charge. They differ by
      // design, and a reader who only sees one of them will think the other one is wrong.
      React.createElement(Row, { label: text.budgetCached || 'cache (free)', value: report.budget ? formatBalance(report.budget.cachedTokens, localeId()) : '—' }),
    ),
    React.createElement(
      Section,
      { title: text.diagErrors, ui: 'marvis-diag-errors' },
      (report.errors || []).length
        ? report.errors!.map(function (error, index) {
            return React.createElement(Row, {
              key: index,
              label: error.where || error.code,
              value: error.message || error.code,
            })
          })
        : React.createElement(
            'div',
            null,
            React.createElement('p', { className: 'dcm-muted' }, text.noErrors),
            React.createElement(
              Row,
              {
                label: text.diagChecked || 'Last checked',
                value: report.checkedAt || payload.generatedAt || new Date().toISOString(),
                ui: 'marvis-diag-checked',
              },
            ),
          ),
    ),
  )
}
