/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Static model catalogue for the cloud path.
 *
 * The cloud has no `/v1/models` endpoint (CLOUD-FACTS §17: a direct GET returns 404), and
 * the names it accepts are CLIENT SLOT names — passing an upstream model id such as
 * `deepseek-v4-1-flash-261017` is rejected with HTTP 400 `code 4130001`. So the catalogue
 * is maintained here, measured id-by-id, and each entry records the upstream model it
 * actually routes to so diagnostics can explain the indirection.
 */
import { CODES, MarvisError } from './errors.js'

export interface CloudModel {
  /** The value to send as `model`. */
  id: string
  name: string
  description: string
  /** Total context window the endpoint advertises for this slot. */
  contextWindow: number
  /** Hard output ceiling; see `CLOUD_MAX_OUTPUT_TOKENS` — never derive this from context. */
  maxTokens: number
  vision: boolean
  /** The upstream model this slot routed to when measured (diagnostic only). */
  routedTo: string
}

/** Output ceiling the live endpoint accepts for a real DSH request body. */
export const CLOUD_MODEL_MAX_TOKENS = 32000

/**
 * The seven slots that answered 200. Slots sharing a `routedTo` are distinct names for the
 * same upstream model and are documented as such.
 */
export const CLOUD_MODELS: readonly CloudModel[] = Object.freeze([
  {
    id: 'main-auto',
    name: 'Marvis 省心组合',
    description: '默认自动路由（实测落到 default）；兼容性最好，适合日常对话。该上游不读图（v1.20.2 核实）。',
    contextWindow: 1000000,
    maxTokens: CLOUD_MODEL_MAX_TOKENS,
    // v1.20.2 (audit-images F3): the `default` route and `venus-vision-llm` used to disagree --
    // same upstream, opposite vision flags. Capabilities.md records the only direct observation
    // of this route: an image was accepted and the model answered in text that it cannot
    // describe images. So "vision" here would be a promise the route does not keep, and an
    // over-window image on a 1M context is the expensive way to find out.
    vision: false,
    routedTo: 'default',
  },
  {
    id: 'deepseek-v4-pro-external',
    name: 'DeepSeek V4 Pro',
    description: '实测路由到 deepseek-v4-1-flash-261017；推理与长文本较强。',
    contextWindow: 1000000,
    maxTokens: CLOUD_MODEL_MAX_TOKENS,
    vision: false,
    routedTo: 'deepseek-v4-1-flash-261017',
  },
  {
    id: 'hy3',
    name: '混元 3',
    description: '实测路由到 hy3；上下文 192K，无 reasoning 输出。',
    contextWindow: 192000,
    maxTokens: CLOUD_MODEL_MAX_TOKENS,
    vision: false,
    routedTo: 'hy3',
  },
  {
    id: 'hy3-preview-agent',
    name: '混元 3 预览（Agent）',
    description: '实测路由到 deepseek-v4-flash-ga-260731；面向 agent 场景。',
    contextWindow: 1000000,
    maxTokens: CLOUD_MODEL_MAX_TOKENS,
    vision: false,
    routedTo: 'deepseek-v4-flash-ga-260731',
  },
  {
    id: 'HY-Vision-2.0-instruct',
    name: '混元视觉 2.0',
    description: '视觉模型（实测 base64 图片描述正确）；窗口 44K，输出上限 4096。',
    contextWindow: 44000,
    maxTokens: 4096,
    vision: true,
    routedTo: 'HY-Vision-2.0-instruct',
  },
  {
    id: 'hunyuan-turbos-vision',
    name: '混元 TurboS 视觉',
    description: '与 HY-Vision-2.0-instruct 同一上游模型的别名（实测路由相同）。',
    contextWindow: 44000,
    maxTokens: 4096,
    vision: true,
    routedTo: 'HY-Vision-2.0-instruct',
  },
  {
    id: 'venus-vision-llm',
    name: 'Venus 视觉',
    description: '实测路由到 default；与 main-auto 同路由，因此同样不读图（v1.20.2 起两边一致）。要看图请选 HY-Vision-2.0-instruct。',
    contextWindow: 1000000,
    maxTokens: CLOUD_MODEL_MAX_TOKENS,
    // v1.20.2 (audit-images F3): was `true` next to a `false` on the identical upstream.
    vision: false,
    routedTo: 'default',
  },
] as const)

export const CLOUD_DEFAULT_MODEL_ID = 'main-auto'

/** Upstream model ids that must NOT be sent as `model` (HTTP 400 code 4130001). */
export const REJECTED_UPSTREAM_IDS: readonly string[] = Object.freeze([
  'deepseek-v4-1-flash-261017',
  'deepseek-v4-flash-202605',
  'deepseek-v4-flash-ga-260731',
  'marvis-vision',
])

export function findCloudModel(id: string): CloudModel | undefined {
  return CLOUD_MODELS.find((model) => model.id === id)
}

/**
 * Resolve a requested id to a catalogue entry. An empty id means the default. A known
 * upstream id is rejected with a message that names the slot to use instead, because the
 * endpoint's own error is unhelpful.
 */
export function resolveCloudModel(id: string | undefined): CloudModel {
  const requested = typeof id === 'string' && id.length > 0 ? id : CLOUD_DEFAULT_MODEL_ID
  const found = findCloudModel(requested)
  if (found) return found
  if (REJECTED_UPSTREAM_IDS.includes(requested)) {
    const alias = CLOUD_MODELS.find((model) => model.routedTo === requested)
    const hint = alias ? `use "${alias.id}" instead` : 'use one of the slot ids'
    throw new MarvisError(CODES.CONFIG, {
      detail: `"${requested}" is an upstream model id, not a slot id; ${hint}`,
    })
  }
  throw new MarvisError(CODES.CONFIG, {
    detail: `unknown cloud model "${requested}"; available: ${CLOUD_MODELS.map((m) => m.id).join(', ')}`,
  })
}
