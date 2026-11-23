import * as React from 'react'
import { Row } from '../ui.js'
import { formatBalance } from '../format.js'
import { localeId } from '../locale.js'

type Text = Record<string, string>

interface Model {
  id?: string
  name?: string
  default?: unknown
  contextWindow?: unknown
  maxTokens?: unknown
}
interface ModelsData {
  models?: { models?: Model[] }
}
interface ModelsTabProps {
  text: unknown
  data: unknown
}

export function ModelsTab(props: ModelsTabProps): React.ReactElement {
  var text = props.text as Text
  var payload = (props.data as ModelsData).models
  if (!payload || !payload.models) return React.createElement('p', { className: 'dcm-muted' }, text.noData)
  return React.createElement(
    'div',
    null,
    payload.models.map(function (model) {
      return React.createElement(
        'div',
        { key: model.id, className: 'dcm-item', 'data-dsh-ui': 'marvis-model' },
        React.createElement(
          'div',
          { className: 'dcm-item-head' },
          React.createElement('strong', null, model.name),
          model.default ? React.createElement('span', { className: 'dcm-badge' }, text.modelDefault) : null,
        ),
        React.createElement(Row, { label: text.modelId, value: model.id }),
        React.createElement(Row, { label: text.contextWindow, value: formatBalance(model.contextWindow, localeId()) }),
        React.createElement(Row, { label: text.maxTokens, value: formatBalance(model.maxTokens, localeId()) }),
        React.createElement('p', { className: 'dcm-muted' }, text.contextNote),
        React.createElement(Row, { label: text.effortLabel, value: text.effortMissing }),
      )
    }),
  )
}
