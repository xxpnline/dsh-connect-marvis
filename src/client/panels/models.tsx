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
  const rows: React.ReactElement[] = [
    React.createElement(Row, { key: 'id', label: text.modelId, value: model.id }),
    React.createElement(Row, { key: 'ctx', label: text.contextWindow, value: formatBalance(model.contextWindow, localeId()) }),
    React.createElement(Row, { key: 'max', label: text.maxTokens, value: formatBalance(model.maxTokens, localeId()) }),
  ]
  if (model.vision === true) {
    rows.push(React.createElement(Row, { key: 'vision', label: text.modelVision, value: text.modelVisionYes }))
  }
  if (model.routedTo) {
    // The slot name is what the endpoint accepts; the upstream id is a diagnostic, not a
    // thing to send. Keep it on its own row so the distinction is visible.
    rows.push(React.createElement(Row, { key: 'route', label: text.modelRoutedTo, value: String(model.routedTo) }))
  }
  if (model.description) {
    rows.push(React.createElement('p', { key: 'desc', className: 'dcm-muted' }, model.description))
  }
  return React.createElement(
    'div',
    { key: keyPrefix + String(model.id), className: 'dcm-item', 'data-dsh-ui': keyPrefix + String(model.id) },
    React.createElement(
      'div',
      { className: 'dcm-item-head' },
      React.createElement('strong', null, model.name),
      model.default ? React.createElement('span', { className: 'dcm-badge' }, text.modelDefault) : null,
    ),
    rows,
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
      payload.models.map(function (model) {
        return modelRow(model, text, 'marvis-model-')
      }),
      React.createElement('p', { className: 'dcm-muted' }, text.contextNote),
    ),
    cloudModels.length
      ? React.createElement(
        Section,
        { ui: 'marvis-models-cloud', title: text.modelsCloudTitle },
        React.createElement('p', { className: 'dcm-muted' }, text.modelsCloudHint),
        cloudModels.map(function (model) {
          return modelRow(model, text, 'marvis-cloud-model-')
        }),
      )
      : null,
  )
}
