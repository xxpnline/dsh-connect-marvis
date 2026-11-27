import * as React from 'react'
import { Row, Section } from '../ui.js'
import { localeId } from '../locale.js'

type Text = Record<string, string>

interface CapabilityRow {
  action?: string
  risk?: string
  tier?: string
  summary?: string
  summaryEn?: string
}
interface CapabilityLane {
  lane?: string
  tier?: string
  actions?: string[]
  rows?: CapabilityRow[]
  note?: string
  count?: number
  tiers?: { verified?: number; observed?: number }
  byRisk?: { read?: number; write?: number; control?: number }
}
interface CapabilityCoverage {
  verified?: number
  observed?: number
  total?: number
  lanes?: number
  byRisk?: { read?: number; write?: number; control?: number }
}
interface CapabilitiesData {
  capabilities?: {
    gateway?: { actions?: unknown; totalActions?: unknown; lanes?: CapabilityLane[] }
    coverage?: CapabilityCoverage
    absent?: { id?: string; note?: string }[]
  }
}
interface CapabilitiesTabProps {
  text: unknown
  data: unknown
}

function riskLine(byRisk: { read?: number; write?: number; control?: number } | undefined, text: Text): string {
  if (!byRisk) return ''
  const parts = [
    `${text.riskRead ?? 'read'} ${byRisk.read ?? 0}`,
    `${text.riskWrite ?? 'write'} ${byRisk.write ?? 0}`,
    `${text.riskControl ?? 'control'} ${byRisk.control ?? 0}`,
  ]
  return parts.join(' · ')
}

function pick(text: Text, key: string, fallback: string): string {
  return text[key] ?? fallback
}

/** The action's own sentence: Chinese and English both ship in the payload. */
function rowSummary(row: CapabilityRow): string {
  if (localeId() === 'zh') return row.summary || row.summaryEn || ''
  return row.summaryEn || row.summary || ''
}

function rowRisk(row: CapabilityRow, text: Text): string {
  if (row.risk === 'read') return text.riskRead ?? 'read'
  if (row.risk === 'write') return text.riskWrite ?? 'write'
  if (row.risk === 'control') return text.riskControl ?? 'control'
  return row.risk ?? ''
}

function rowTier(row: CapabilityRow, text: Text): string {
  if (row.tier === 'verified') return text.coverageVerified ?? 'verified'
  if (row.tier === 'observed') return text.coverageObserved ?? 'observed'
  return row.tier ?? ''
}

/**
 * Per-action detail table for one lane.
 *
 * The chip strip says a lane has five actions; this table says what each of them does and
 * how risky it is, which is the part an operator actually needs before enabling a flow. It
 * degrades to the chip strip when the payload carries no rows (older gateways do that).
 */
function laneTable(lane: CapabilityLane, text: Text): React.ReactElement | null {
  const rows = lane.rows ?? []
  if (rows.length === 0) return null
  return React.createElement(
    'table',
    { className: 'dcm-table dcm-action-table', 'data-dsh-ui': 'marvis-actions-' + lane.lane },
    React.createElement(
      'thead',
      null,
      React.createElement(
        'tr',
        null,
        React.createElement('th', null, pick(text, 'capabilityAction', 'Action')),
        React.createElement('th', null, pick(text, 'capabilityTier', 'Tier')),
        React.createElement('th', null, pick(text, 'capabilityRisk', 'Risk')),
        React.createElement('th', null, pick(text, 'capabilitySummary', 'What it does')),
      ),
    ),
    React.createElement(
      'tbody',
      null,
      rows.map(function (row, index) {
        const action = row.action || 'action-' + index
        return React.createElement(
          'tr',
          { key: action, 'data-dsh-ui': 'marvis-action-' + action },
          React.createElement('td', null, React.createElement('code', { className: 'dcm-chip' }, action)),
          React.createElement('td', null, React.createElement('span', { className: 'dcm-badge' }, rowTier(row, text))),
          React.createElement('td', { className: 'dcm-risk dcm-risk-' + (row.risk || 'read') }, rowRisk(row, text)),
          React.createElement('td', { className: 'dcm-caption' }, rowSummary(row)),
        )
      }),
    ),
  )
}

/**
 * The capability matrix: which gateway actions exist, how they are tiered, and what the
 * plugin deliberately does not support.
 *
 * This tab is a read-only view on purpose — the actions themselves live behind the account
 * pool's buttons. What it adds over a bare chip list is the tier/risk breakdown per lane, a
 * per-action sentence, and the coverage totals, so a missing action is visible here instead
 * of being silently absent.
 */
export function CapabilitiesTab(props: CapabilitiesTabProps): React.ReactElement {
  const text = props.text as Text
  const payload = (props.data as CapabilitiesData).capabilities
  if (!payload || !payload.gateway) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
  const lanes = payload.gateway.lanes ?? []
  const coverage = payload.coverage
  const coverageSection = coverage
    ? React.createElement(
        Section,
        { key: 'coverage', title: pick(text, 'coverageTitle', 'Coverage'), ui: 'marvis-coverage' },
        React.createElement(Row, {
          label: pick(text, 'coverageVerified', 'verified'),
          value: String(coverage.verified ?? 0) + ' / ' + String(coverage.total ?? 0),
        }),
        React.createElement(Row, {
          label: pick(text, 'coverageObserved', 'observed only'),
          value: String(coverage.observed ?? 0),
        }),
        React.createElement(Row, {
          label: pick(text, 'coverageLanes', 'lanes'),
          value: String(coverage.lanes ?? lanes.length),
        }),
        React.createElement(Row, { label: pick(text, 'coverageRisk', 'by risk'), value: riskLine(coverage.byRisk, text) }),
      )
    : null
  return React.createElement(
    'div',
    null,
    React.createElement(
      'p',
      { className: 'dcm-muted' },
      (text.capabilitiesIntro ?? '').replace('{n}', String(payload.gateway.actions)),
    ),
    coverageSection,
    lanes.map(function (lane) {
      const tiers = lane.tiers
      const head = lane.lane + ' · ' + String(lane.count ?? (lane.actions ?? []).length)
      const tierText = tiers
        ? `${pick(text, 'coverageVerified', 'verified')} ${tiers.verified ?? 0} · ${pick(text, 'coverageObserved', 'observed')} ${tiers.observed ?? 0}`
        : ''
      const table = laneTable(lane, text)
      return React.createElement(
        Section,
        { key: lane.lane, title: head, ui: 'marvis-lane-' + lane.lane },
        React.createElement('p', { className: 'dcm-muted' }, lane.note),
        React.createElement(
          'p',
          { className: 'dcm-muted', 'data-dsh-ui': 'marvis-lane-meta-' + lane.lane },
          [tierText, riskLine(lane.byRisk, text)].filter(Boolean).join(' · '),
        ),
        table,
        // The table already lists every action; the chip row is only a fallback for a lane
        // whose payload predates `rows`, where a bare chip list is all we have.
        table
          ? null
          : React.createElement(
              'p',
              { className: 'dcm-chips' },
              (lane.actions ?? []).map(function (action) {
                return React.createElement('code', { key: action, className: 'dcm-chip' }, action)
              }),
            ),
      )
    }),
    React.createElement(
      Section,
      { title: text.absentTitle, ui: 'marvis-absent' },
      (payload.absent ?? []).map(function (item) {
        return React.createElement(Row, { key: item.id, label: item.id, value: item.note })
      }),
    ),
  )
}
