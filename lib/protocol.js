/**
 * Pure protocol helpers for the Marvis gateway (no I/O, no globals).
 *
 * Wire shape (measured in Gate 0, see GATE0.md §3.2):
 *   request : {"type":"request","event":...,"payload":...,"requestId":...}
 *   ack     : {"type":"ack","event":...,"requestId":...,"data":{"ok":true,"action":...,"data":...,"request_id":...,"trace_id":...}}
 *   event   : {"type":"event","event":"ag_ui_event","data":{...}}
 */

/** @param {{host?: string, port?: number, token: string, scheme?: string}} input */
export function gatewayUrl({ host = '127.0.0.1', port = 10123, token, scheme = 'ws' }) {
  return `${scheme}://${host}:${port}/?token=${encodeURIComponent(token)}`
}

/** @param {{host?: string, port?: number, token: string, scheme?: string}} input */
export function healthUrl({ host = '127.0.0.1', port = 10123, token, scheme = 'http' }) {
  return `${scheme}://${host}:${port}/health?token=${encodeURIComponent(token)}`
}

let requestSeq = 0

/**
 * Build a request frame with a process-unique request id.
 * @param {string} event
 * @param {Record<string, unknown>} [payload]
 * @param {string} [prefix]
 */
export function makeRequest(event, payload = {}, prefix = 'dsh') {
  const requestId = `${prefix}_${Date.now().toString(36)}_${(++requestSeq).toString(36)}`
  return { type: 'request', event, payload, requestId }
}

/** @param {any} frame */
export function isAck(frame) {
  return Boolean(frame && frame.type === 'ack' && typeof frame.requestId === 'string')
}

/** @param {any} frame */
export function isEvent(frame, event = 'ag_ui_event') {
  return Boolean(frame && frame.type === 'event' && frame.event === event && frame.data && typeof frame.data === 'object')
}

/** `agent.run` ack data keys are flat; wallet ack keeps its payload under `data.data`. */
export function ackOk(frame) {
  return Boolean(frame && frame.data && frame.data.ok === true)
}

/** @param {any} frame */
export function ackPayload(frame) {
  return frame?.data?.data ?? {}
}

/** @param {any} frame */
export function ackError(frame) {
  return frame?.data?.error ?? { code: 'UNKNOWN', message: 'gateway returned ok=false' }
}

/**
 * A frame belongs to our turn when conversation id and response id both match
 * (fields verified in Gate 0: both are present on every ag_ui_event frame).
 * @param {any} frame
 * @param {{conversationId?: string, responseId?: string}} ids
 */
export function belongsToTurn(frame, { conversationId, responseId } = {}) {
  if (!isEvent(frame)) return false
  const d = frame.data
  if (conversationId && d.conversation_id && d.conversation_id !== conversationId) return false
  if (responseId && d.response_id && d.response_id !== responseId) return false
  return Boolean((conversationId && d.conversation_id === conversationId) || (responseId && d.response_id === responseId))
}

/** @param {any} data @returns {string} */
export function textDelta(data) {
  const value = data?.delta
  return typeof value === 'string' ? value : ''
}

/**
 * Marvis folds cached tokens into `input_tokens`; DSH TokenUsage counts are disjoint,
 * so `inputTokens = input_tokens - cached_tokens` (PLAN U07 / GATE0 §3.2).
 * @param {{input_tokens?: number, cached_tokens?: number, output_tokens?: number, thinking_tokens?: number}|null|undefined} usage
 */
export function toTokenUsage(usage) {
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
export function sameTurn(data, conversationId, responseId) {
  return data?.conversation_id === conversationId && data?.response_id === responseId
}
