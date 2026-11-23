import * as React from 'react'
import { Row, Section } from '../ui.js'

type Text = Record<string, string>

interface CapabilityLane {
  lane?: string
  actions?: string[]
  note?: string
}
interface CapabilitiesData {
  capabilities?: {
    gateway?: { actions?: unknown; lanes?: CapabilityLane[] }
    absent?: { id?: string; note?: string }[]
  }
}
interface CapabilitiesTabProps {
  text: unknown
  data: unknown
}

export function CapabilitiesTab(props: CapabilitiesTabProps): React.ReactElement {
  var text = props.text as Text
  var payload = (props.data as CapabilitiesData).capabilities
  if (!payload || !payload.gateway) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
  return React.createElement(
    'div',
    null,
    React.createElement('p', { className: 'dcm-muted' }, text.capabilitiesIntro!.replace('{n}', String(payload.gateway.actions))),
    payload.gateway.lanes!.map(function (lane) {
      return React.createElement(
        Section,
        { key: lane.lane, title: lane.lane + ' · ' + lane.actions!.length, ui: 'marvis-lane-' + lane.lane },
        React.createElement('p', { className: 'dcm-muted' }, lane.note),
        React.createElement(
          'p',
          { className: 'dcm-chips' },
          lane.actions!.map(function (action) {
            return React.createElement('code', { key: action, className: 'dcm-chip' }, action)
          }),
        ),
      )
    }),
    React.createElement(
      Section,
      { title: text.absentTitle, ui: 'marvis-absent' },
      payload.absent!.map(function (item) {
        return React.createElement(Row, { key: item.id, label: item.id, value: item.note })
      }),
    ),
  )
}
