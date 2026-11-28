import * as React from 'react'
import { EmptyState, Row, Section } from '../ui.js'
import { formatBalance } from '../format.js'
import { localeId } from '../locale.js'

type Text = Record<string, string>

interface Model {
  id?: string
  name?: string
  description?: string | null
  default?: unknown
  contextWindow?: unknown
  maxTokens?: unknown
  vision?: unknown
  routedTo?: unknown
}
interface CloudCatalogue {
  provider?: unknown
  defaultModel?: unknown
  models?: Model[]
}
interface ModelsPayload {
  models?: Model[]
  cloud?: CloudCatalogue
}
interface ModelsData {
  models?: ModelsPayload
}
interface ModelsTabProps {
  text: unknown
  data: unknown
}

function modelRow(model: Model, text: Text, keyPrefix: string): React.ReactElement {
  // One row per model: the name is what the operator picks, the wire id is what the endpoint
  // accepts, and the numbers ride along underneath. A card each turned four models into four
  // floating boxes and pushed the second list below the fold.
  const meta: React.ReactNode[] = []
  if (model.contextWindow != null) {
    meta.push(React.createElement('span', { key: 'ctx' }, text.contextWindow + ' ' + formatBalance(model.contextWindow, localeId())))
  }
  if (model.maxTokens != null) {
    meta.push(React.createElement('span', { key: 'max' }, text.maxTokens + ' ' + formatBalance(model.maxTokens, localeId())))
  }
  if (model.vision === true) {
    meta.push(React.createElement('span', { key: 'vision' }, text.modelVision))
  }
  if (model.routedTo) {
    // The slot name is what the endpoint accepts; the upstream id is a diagnostic, not a
    // thing to send -- keep it visible so the distinction is not lost.
    meta.push(React.createElement('span', { key: 'route', className: 'dcm-model-route' }, text.modelRoutedTo + ' ' + String(model.routedTo)))
  }
  const head: React.ReactNode[] = [
    React.createElement('span', { key: 'name', className: 'dcm-model-name' }, model.name),
  ]
  if (model.id) head.push(React.createElement('span', { key: 'id', className: 'dcm-model-id' }, String(model.id)))
  if (model.default) head.push(React.createElement('span', { key: 'default', className: 'dcm-badge' }, text.modelDefault))
  return React.createElement(
    'div',
    { key: keyPrefix + String(model.id), className: 'dcm-model', 'data-dsh-ui': keyPrefix + String(model.id) },
    React.createElement('div', { className: 'dcm-model-head' }, head),
    meta.length ? React.createElement('div', { className: 'dcm-model-meta' }, meta) : null,
    model.description ? React.createElement('p', { className: 'dcm-model-desc' }, model.description) : null,
  )
}

export function ModelsTab(props: ModelsTabProps): React.ReactElement {
  var text = props.text as Text
  var payload = (props.data as ModelsData).models
  if (!payload || !payload.models) {
    return React.createElement(EmptyState, { ui: 'marvis-models-empty', title: text.noData, hint: text.modelsEmptyHint })
  }
  var cloud = payload.cloud
  var cloudModels = cloud && Array.isArray(cloud.models) ? cloud.models : []
  return React.createElement(
    'div',
    { 'data-dsh-ui': 'marvis-models' },
    React.createElement(
      Section,
      { ui: 'marvis-models-local', title: text.modelsLocalTitle },
      React.createElement(
        'div',
        { className: 'dcm-models', 'data-dsh-ui': 'marvis-model-list' },
        payload.models.map(function (model) {
          return modelRow(model, text, 'marvis-model-')
        }),
      ),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNote),
    ),
    cloudModels.length
      ? React.createElement(
        Section,
        { ui: 'marvis-models-cloud', title: text.modelsCloudTitle },
        React.createElement('p', { className: 'dcm-muted' }, text.modelsCloudHint),
        React.createElement(
          'div',
          { className: 'dcm-models', 'data-dsh-ui': 'marvis-cloud-model-list' },
          cloudModels.map(function (model) {
            return modelRow(model, text, 'marvis-cloud-model-')
          }),
        ),
      )
      : null,
  )
}
