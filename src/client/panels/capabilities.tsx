import * as React from 'react'
import { Row, Section } from '../ui.js'

type Text = Record<string, string>

interface CapabilityRow {
  action?: string
  risk?: string
  tier?: string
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

/**
 * The capability matrix: which gateway actions exist, how they are tiered, and what the
 * plugin deliberately does not support.
 *
 * This tab is a read-only view on purpose — the actions themselves live behind the account
 * pool's buttons. What it adds over a bare chip list is the tier/risk breakdown per lane and
 * the coverage totals, so a missing action is visible here instead of being silently absent.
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
      return React.createElement(
        Section,
        { key: lane.lane, title: head, ui: 'marvis-lane-' + lane.lane },
        React.createElement('p', { className: 'dcm-muted' }, lane.note),
        React.createElement(
          'p',
          { className: 'dcm-muted', 'data-dsh-ui': 'marvis-lane-meta-' + lane.lane },
          [tierText, riskLine(lane.byRisk, text)].filter(Boolean).join(' · '),
        ),
        React.createElement(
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
