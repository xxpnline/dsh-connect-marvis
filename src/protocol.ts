/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Pure protocol helpers for the Marvis gateway (no I/O, no globals).
 *
 * Wire shape (measured in Gate 0, see GATE0.md §3.2):
 *   request : {"type":"request","event":...,"payload":...,"requestId":...}
 *   ack     : {"type":"ack","event":...,"requestId":...,"data":{"ok":true,"action":...,"data":...,"request_id":...,"trace_id":...}}
 *   event   : {"type":"event","event":"ag_ui_event","data":{...}}
 *
 * Migrated verbatim from lib/protocol.js (v0.5.1) — behavior unchanged, types added.
 */

export interface GatewayAddress {
  host?: string
  port?: number
  token: string
  scheme?: string
}

export function gatewayUrl({ host = '127.0.0.1', port = 10123, token, scheme = 'ws' }: GatewayAddress): string {
  return `${scheme}://${host}:${port}/?token=${encodeURIComponent(token)}`
}

export function healthUrl({ host = '127.0.0.1', port = 10123, token, scheme = 'http' }: GatewayAddress): string {
  return `${scheme}://${host}:${port}/health?token=${encodeURIComponent(token)}`
}

let requestSeq = 0

export interface RequestFrame {
  type: 'request'
  event: string
  payload: Record<string, unknown>
  requestId: string
}

export function makeRequest(event: string, payload: Record<string, unknown> = {}, prefix = 'dsh'): RequestFrame {
  const requestId = `${prefix}_${Date.now().toString(36)}_${(++requestSeq).toString(36)}`
  return { type: 'request', event, payload, requestId }
}

// Frames from the gateway are dynamic JSON; narrow at the boundary via these guards.
export type Frame = Record<string, unknown> & { type?: string; event?: string; data?: unknown; requestId?: string }

export function isAck(frame: unknown): boolean {
  const f = frame as Frame | null
  return Boolean(f && f.type === 'ack' && typeof f.requestId === 'string')
}

export function isEvent(frame: unknown, event = 'ag_ui_event'): boolean {
  const f = frame as Frame | null
  return Boolean(f && f.type === 'event' && f.event === event && f.data && typeof f.data === 'object')
}

/** `agent.run` ack data keys are flat; wallet ack keeps its payload under `data.data`. */
export function ackOk(frame: unknown): boolean {
  const f = frame as Frame | null
  const data = f?.data as { ok?: boolean } | undefined
  return Boolean(data && data.ok === true)
}

export function ackPayload(frame: unknown): Record<string, unknown> {
  const f = frame as Frame | null
  const data = f?.data as { data?: Record<string, unknown> } | undefined
  return data?.data ?? {}
}

export function ackError(frame: unknown): { code: string; message: string } {
  const f = frame as Frame | null
  const data = f?.data as { error?: { code?: string; message?: string } } | undefined
  const err = data?.error
  return { code: err?.code ?? 'UNKNOWN', message: err?.message ?? 'gateway returned ok=false' }
}

/**
 * A frame belongs to our turn when conversation id and response id both match
 * (fields verified in Gate 0: both are present on every ag_ui_event frame).
 */
export function belongsToTurn(frame: unknown, ids: { conversationId?: string; responseId?: string } = {}): boolean {
  if (!isEvent(frame)) return false
  const f = frame as Frame
  const d = f.data as { conversation_id?: string; response_id?: string }
  if (ids.conversationId && d.conversation_id && d.conversation_id !== ids.conversationId) return false
  if (ids.responseId && d.response_id && d.response_id !== ids.responseId) return false
  return Boolean((ids.conversationId && d.conversation_id === ids.conversationId) || (ids.responseId && d.response_id === ids.responseId))
}

export function textDelta(data: unknown): string {
  const value = (data as { delta?: unknown } | null)?.delta
  return typeof value === 'string' ? value : ''
}

export interface MarvisTokenUsage {
  input_tokens?: number
  cached_tokens?: number
  output_tokens?: number
  thinking_tokens?: number
}

export interface DshTokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  reasoningTokens?: number
}

/**
 * Marvis folds cached tokens into `input_tokens`; DSH TokenUsage counts are disjoint,
 * so `inputTokens = input_tokens - cached_tokens` (PLAN U07 / GATE0 §3.2).
 */
export function toTokenUsage(usage: MarvisTokenUsage | null | undefined): DshTokenUsage {
  const input = Number(usage?.input_tokens ?? 0) || 0
  const cached = Number(usage?.cached_tokens ?? 0) || 0
  const output = Number(usage?.output_tokens ?? 0) || 0
  const reasoning = Number(usage?.thinking_tokens ?? 0) || 0
  return {
    inputTokens: Math.max(0, input - cached),
    outputTokens: output,
    cacheReadTokens: cached,
    ...(reasoning > 0 ? { reasoningTokens: reasoning } : {}),
  }
}

/** Deep-equal-ish guard used by tests and the stream mapper. */
export function sameTurn(data: unknown, conversationId: string, responseId: string): boolean {
  const d = data as { conversation_id?: string; response_id?: string } | null
  return d?.conversation_id === conversationId && d?.response_id === responseId
}
