/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Pure Marvis-frame → DSH-StreamChunk state machine.
 *
 * Contract (assembler.ts): indexes increase from 0; every block-start is closed by exactly
 * one block-end; usage precedes finish; finish is the last chunk; `finish.reason` is an
 * object (`{kind:'stop'}`), never a string.
 *
 * Deliberate deferral: `TEXT_MESSAGE_END` does NOT close the text block. Marvis may still
 * append the authoritative `CUSTOM(message_complete)` suffix afterwards, so the block is
 * closed at `RUN_FINISHED` once the text is final.
 *
 * Migrated verbatim from lib/stream-map.js (v0.5.1) — behavior unchanged, types added.
 */
import { CODES, MarvisError } from './errors.js'
import { isEvent, textDelta, toTokenUsage } from './protocol.js'
import type { DshTokenUsage, Frame, MarvisTokenUsage } from './protocol.js'
import { isRecord } from './util.js'

interface StreamMapperOptions {
  showReasoning?: boolean
  locale?: 'zh-CN' | 'en'
}

interface BlockStart {
  type: 'block-start'
  index: number
  blockType: 'text' | 'reasoning'
}

interface BlockEnd {
  type: 'block-end'
  index: number
  block: { type: 'text' | 'reasoning'; text: string }
}

interface TextDelta {
  type: 'text-delta'
  index: number
  text: string
}

interface ReasoningDelta {
  type: 'reasoning-delta'
  index: number
  text: string
}

interface UsageChunk {
  type: 'usage'
  usage: DshTokenUsage
}

interface FinishStop {
  type: 'finish'
  reason: { kind: 'stop' }
}

interface FinishError {
  type: 'finish'
  reason: { kind: 'error'; failure: { code: typeof CODES.EMPTY_RESPONSE; message: string } }
}

type StreamChunk = BlockStart | BlockEnd | TextDelta | ReasoningDelta | UsageChunk | FinishStop | FinishError

/** Local guard for the dynamic ag_ui frame data (raw JSON from the gateway). */
/**
 * A narrow view of `frame.data` for the fields the mapper consumes. Every read stays
 * guarded so unknown frames (null, unrelated events, torn data) are ignored exactly as
 * the baseline ignored them.
 */
function dataOf(frame: unknown): Record<string, unknown> | null {
  if (!isEvent(frame)) return null
  const data = (frame as Frame).data
  return isRecord(data) ? data : null
}

/** Narrow the dynamic `rawEvent.token_usage` payload without assuming its shape. */
function tokenUsageOf(value: unknown): MarvisTokenUsage | null {
  return isRecord(value) ? (value as MarvisTokenUsage) : null
}

function deltaOf(data: Record<string, unknown> | null): string {
  return textDelta(data)
}

export function createStreamMapper({ showReasoning = false }: StreamMapperOptions = {}) {
  let nextIndex = 0
  let reasoningIndex = -1
  let reasoningOpen = false
  let reasoningText = ''
  let textIndex = -1
  let textOpen = false
  let textText = ''
  let usage: MarvisTokenUsage | null = null
  let convertedUsage: DshTokenUsage | null = null
  let finished = false
  let customContent = ''

  function ensureText(): StreamChunk[] {
    if (textOpen) return []
    textIndex = nextIndex++
    textOpen = true
    return [{ type: 'block-start', index: textIndex, blockType: 'text' }]
  }

  function ensureReasoning(): StreamChunk[] {
    if (reasoningOpen) return []
    if (textOpen) return [] // reasoning never reopens after visible text
    reasoningIndex = nextIndex++
    reasoningOpen = true
    return [{ type: 'block-start', index: reasoningIndex, blockType: 'reasoning' }]
  }

  function closeReasoning(): StreamChunk[] {
    if (!reasoningOpen) return []
    reasoningOpen = false
    return [{ type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningText } }]
  }

  function closeText(): StreamChunk[] {
    if (!textOpen) return []
    textOpen = false
    return [{ type: 'block-end', index: textIndex, block: { type: 'text', text: textText } }]
  }

  function map(frame: unknown): StreamChunk[] {
    if (finished || !isEvent(frame)) return []
    const d = dataOf(frame)
    const type = d?.type
    const out: StreamChunk[] = []
    switch (type) {
      case 'RUN_STARTED':
        return []
      case 'REASONING_START':
        if (showReasoning) out.push(...ensureReasoning())
        return out
      case 'REASONING_CONTENT': {
        if (!showReasoning) return []
        out.push(...ensureReasoning())
        const delta = deltaOf(d)
        if (!delta) return out
        reasoningText += delta
        out.push({ type: 'reasoning-delta', index: reasoningIndex, text: delta })
        return out
      }
      case 'REASONING_END':
        return showReasoning ? closeReasoning() : []
      case 'TEXT_MESSAGE_START':
        return []
      case 'TEXT_MESSAGE_CONTENT': {
        const delta = deltaOf(d)
        if (!delta) return []
        out.push(...closeReasoning())
        out.push(...ensureText())
        textText += delta
        out.push({ type: 'text-delta', index: textIndex, text: delta })
        return out
      }
      case 'TEXT_MESSAGE_END':
        usage = (isRecord(d?.rawEvent) ? tokenUsageOf(d!.rawEvent!.token_usage) : null) ?? usage
        return []
      case 'CUSTOM': {
        if (d?.name !== 'message_complete') return []
        const value = isRecord(d!.value) ? d!.value! : {}
        const metadata = isRecord(value.metadata) ? value.metadata : null
        if (metadata && metadata.tokenUsage && !usage) usage = metadata.tokenUsage as MarvisTokenUsage
        const content = typeof value.content === 'string' ? value.content : ''
        if (!content) return []
        customContent = content
        if (textText && content.startsWith(textText) && content.length > textText.length) {
          out.push(...closeReasoning())
          out.push(...ensureText())
          const suffix = content.slice(textText.length)
          textText += suffix
          out.push({ type: 'text-delta', index: textIndex, text: suffix })
        } else if (!textText) {
          out.push(...closeReasoning())
          out.push(...ensureText())
          textText = content
          out.push({ type: 'text-delta', index: textIndex, text: content })
        }
        return out
      }
      case 'RUN_ERROR':
        finished = true
        throw new MarvisError(CODES.RUN_ERROR, { raw: d, detail: String(d?.message ?? d?.error ?? 'RUN_ERROR') })
      case 'RUN_FINISHED': {
        finished = true
        out.push(...closeReasoning())
        out.push(...closeText())
        if (usage) {
          convertedUsage = toTokenUsage(usage)
          out.push({ type: 'usage', usage: convertedUsage })
        }
        const hasText = textText.length > 0 || customContent.length > 0
        if (!hasText) {
          out.push({
            type: 'finish',
            reason: { kind: 'error', failure: { code: CODES.EMPTY_RESPONSE, message: 'Marvis finished without text content' } },
          })
        } else {
          out.push({ type: 'finish', reason: { kind: 'stop' } })
        }
        return out
      }
      default:
        return []
    }
  }

  return {
    map,
    get finished(): boolean {
      return finished
    },
    /** Text accumulated so far (diagnostics/tests only). */
    get text(): string {
      return textText
    },
    /** True once at least one text character was produced. */
    get hasText(): boolean {
      return textText.length > 0
    },
    /** Converted (DSH disjoint) shape, not the raw gateway `token_usage` object. */
    get usage(): DshTokenUsage | null {
      // Converted (DSH disjoint) shape, not the raw gateway `token_usage` object: callers
      // such as the adapter's accounting read `inputTokens`/`cacheReadTokens` here.
      return convertedUsage
    },
  }
}
