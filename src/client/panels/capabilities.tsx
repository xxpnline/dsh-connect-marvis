/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { ActionResult, EmptyState, Row, Section } from '../ui.js'
import { localeId } from '../locale.js'
import { formatText } from '../format.js'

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
/**
 * A lane header: the name on the left, how many actions it carries on the right.
 *
 * The count used to be appended to the name as "chat · 5", which read as part of the lane id.
 */
function laneTitle(lane: string, count: number): React.ReactElement {
  return React.createElement(
    'div',
    { className: 'dcm-lane-head' },
    React.createElement('span', { className: 'dcm-lane-name' }, lane),
    React.createElement(
      'span',
      { className: 'dcm-lane-count', 'data-dsh-ui': 'marvis-lane-count-' + laneMarker(lane) },
      String(count),
    ),
  )
}

interface LaneResult {
  ok?: boolean
  text: React.ReactNode
}
interface CapabilitiesTabProps {
  text: unknown
  data: unknown
  busy?: boolean
  result?: LaneResult | null
  onAction?: (kind: string, ref: string | null, payload?: Record<string, unknown>) => void
  onDismissResult?: () => void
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

/** Marker-safe lane id: the payload's lane names are ours, but a marker must never carry spaces. */
function laneMarker(lane: string): string {
  return String(lane || 'lane').replace(/[^A-Za-z0-9._:-]/g, '-')
}

/**
 * One lane's actions, as rows rather than a table.
 *
 * The panel column is ~560px wide. A four-column table inside it left the "what it does"
 * sentence about 200px -- three or four words per line, several lines per row -- and every
 * lane repeated its own header. A row carries the same facts in the space it actually needs:
 * the wire name and how risky it is on the first line, the sentence on the second.
 */
function laneTable(lane: CapabilityLane, text: Text): React.ReactElement | null {
  const rows = lane.rows ?? []
  if (rows.length === 0) return null
  return React.createElement(
    'div',
    { className: 'dcm-caps', 'data-dsh-ui': 'marvis-actions-' + lane.lane },
    rows.map(function (row, index) {
      const action = row.action || 'action-' + index
      return React.createElement(
        'div',
        { key: action, className: 'dcm-cap', 'data-dsh-ui': 'marvis-action-' + action },
        React.createElement(
          'div',
          { className: 'dcm-cap-head' },
          React.createElement('code', { className: 'dcm-cap-name' }, action),
          React.createElement('span', { className: 'dcm-badge' }, rowTier(row, text)),
          React.createElement('span', { className: 'dcm-risk dcm-risk-' + (row.risk || 'read') }, rowRisk(row, text)),
        ),
        React.createElement('p', { className: 'dcm-cap-what' }, rowSummary(row)),
      )
    }),
  )
}

/**
 * The capability matrix: which gateway actions exist, how they are tiered, and what the
 * plugin deliberately does not support.
 *
 * Every lane is drawn in full: there is no fold state, because hiding a list never disabled
 * anything and the control cost more attention than the tables it saved.
 */
export function CapabilitiesTab(props: CapabilitiesTabProps): React.ReactElement {
  const text = props.text as Text
  const payload = (props.data as CapabilitiesData).capabilities
  if (!payload || !payload.gateway) {
    return React.createElement(EmptyState, { ui: 'marvis-capabilities-empty', title: text.noData, hint: text.capabilitiesEmptyHint })
  }
  const lanes = payload.gateway.lanes ?? []
  const coverage = payload.coverage
  const busy = props.busy === true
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
      // `gateway.actions` is the number of LANES; `totalActions` is the number of gate actions.
      // The sentence says "N actions", so it must read the total or it under-reports 33 as 7.
      formatText(text.capabilitiesIntro, { n: payload.gateway.totalActions ?? payload.gateway.actions }),
    ),
    coverageSection,
    React.createElement(ActionResult, { result: props.result || null, dismissLabel: text.dismiss, onDismiss: props.onDismissResult }),
    lanes.map(function (lane) {
      const name = String(lane.lane ?? '')
      const tiers = lane.tiers
      const count = lane.count ?? (lane.actions ?? []).length
      const tierText = tiers
        ? `${pick(text, 'coverageVerified', 'verified')} ${tiers.verified ?? 0} · ${pick(text, 'coverageObserved', 'observed')} ${tiers.observed ?? 0}`
        : ''
      const table = laneTable(lane, text)
      const body = React.createElement(
        React.Fragment,
        null,
        React.createElement('p', { className: 'dcm-muted' }, lane.note),
        React.createElement(
          'p',
          { className: 'dcm-muted', 'data-dsh-ui': 'marvis-lane-meta-' + name },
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
      return React.createElement(
        Section,
        { key: name, title: laneTitle(name, count), ui: 'marvis-lane-' + name },
        body,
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
