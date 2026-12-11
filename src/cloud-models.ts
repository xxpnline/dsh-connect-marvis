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
    // v1.28.1 (naming): the display name now states what the slot IS. Two separate reports came
    // from the old copy: `Marvis 省心组合` read as the *phone client's* preset of the same name,
    // and the slot's own meaning ("Marvis picks the model") was invisible. Native and cloud ids
    // are different identifiers for one product notion, so the name is shared and the id stays
    // the discriminator.
    name: '省心组合（自动路由）',
    description: 'Marvis 自动选择底层模型；兼容性最好，适合日常对话。该上游不读图（v1.20.2 核实）。',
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
    // v1.28.1 (naming): the slot id says "pro", the measured route is `deepseek-v4-1-flash-261017`
    // (CAPABILITIES C10), and the old label `DeepSeek V4 Pro` therefore promised a model the
    // endpoint does not run — the exact "model name is misidentified" report. The slot id is
    // what the endpoint accepts and cannot change; the NAME now states the measured route, so
    // the picker and the chat client agree on which model answers.
    name: 'DeepSeek V4.1 Flash（外链）',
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
    // v1.28.3 (naming, round 3): the slot id says hy3, the measured route is
    // `deepseek-v4-flash-ga-260731` — a DeepSeek model. The old name (`混元 3 预览（Agent）`)
    // therefore promised a Hunyuan model on a DeepSeek route: the user picked "混元" and was
    // answered by DeepSeek. The name now states the measured route plus what the slot is for.
    name: 'DeepSeek V4 Flash（Agent 预览）',
    description: '实测路由到 deepseek-v4-flash-ga-260731，面向 agent 场景；注意它不是混元模型。',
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
    // v1.28.2 (naming, round 2): the name said "TurboS", a tier word the measured route
    // (`HY-Vision-2.0-instruct`) does not carry — the same class of defect as "V4 Pro" on a
    // flash route, just smaller. The slot id keeps the upstream alias (it is what the endpoint
    // accepts and the panel still prints it); the NAME now says the row is an alias of the
    // vision model, which is what a person picking it needs to know.
    name: '混元视觉 2.0（别名）',
    description: '上游槽位 hunyuan-turbos-vision 是 HY-Vision-2.0-instruct 的别名（实测路由相同、能力相同）。',
    contextWindow: 44000,
    maxTokens: 4096,
    vision: true,
    routedTo: 'HY-Vision-2.0-instruct',
  },
  {
    id: 'venus-vision-llm',
    // v1.28.2 (naming, round 2): round 1 kept the word "视觉" and merely appended a
    // disclaimer (`Venus 视觉（其实不读图）`-style). An independent reviewer pointed out the
    // hole: the claim word is still on screen, so a user scanning the picker still reads
    // "vision" and picks it for an image. The name now makes NO image claim at all — the
    // capability word is gone, not qualified.
    name: 'Venus（同自动路由）',
    // Round 3 (family check): "Venus" in the name suggested a Venus model while the measured
    // route is the shared `default` auto-route. The name keeps the slot's own label so the
    // picker stays recognisable, and the description states plainly that it is the auto-route.
    description: '实测路由到 default —— 与省心组合同一条自动路由（不是独立的 Venus 模型），因此同样不支持图片输入（v1.20.2 起两边一致）。需要处理图片请改选「混元视觉 2.0」。',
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
