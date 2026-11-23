import * as React from 'react'
import { Row, Section } from '../ui.js'
import { connectionText, formatBalance } from '../format.js'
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
  budget?: { enabled?: unknown; dailyTokens?: unknown; usedTokens?: unknown }
  errors?: DiagError[]
  checkedAt?: string
}
interface DiagnosticsData {
  summary?: unknown
  diagnostics?: { report?: Report; generatedAt?: string }
}
interface DiagnosticsTabProps {
  text: unknown
  data: unknown
}

export function DiagnosticsTab(props: DiagnosticsTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as DiagnosticsData
  var payload = data.diagnostics
  if (!payload || !payload.report) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
  var report = payload.report
  var gateway = report.gateway || {}
  return React.createElement(
    'div',
    null,
    React.createElement(
      Section,
      { title: text.diagConnection, ui: 'marvis-diag-connection' },
      React.createElement(Row, { label: text.connection, value: connectionText(data.summary, text) as React.ReactNode }),
      React.createElement(Row, { label: text.gatewayHost, value: gateway.host + ':' + gateway.port }),
      React.createElement(Row, { label: text.reachable, value: gateway.reachable ? text.yes : text.no }),
      React.createElement(Row, { label: text.agentReady, value: gateway.agentReady ? text.yes : text.no }),
      React.createElement(Row, { label: text.authSource, value: gateway.authSource }),
      React.createElement(Row, { label: text.maskedToken, value: gateway.maskedToken }),
    ),
    React.createElement(
      Section,
      { title: text.diagState, ui: 'marvis-diag-state' },
      React.createElement(Row, { label: text.version, value: report.version }),
      React.createElement(Row, { label: text.stateDir, value: report.stateDir }),
      React.createElement(Row, { label: text.modelCount, value: String((report.models || []).length) }),
    ),
    React.createElement(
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
      React.createElement(Row, { label: text.budgetDaily, value: report.budget ? formatBalance(report.budget.dailyTokens, localeId()) : '—' }),
      React.createElement(Row, { label: text.today, value: report.budget ? formatBalance(report.budget.usedTokens, localeId()) : '—' }),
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
