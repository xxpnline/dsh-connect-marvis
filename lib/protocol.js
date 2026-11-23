//#region src/protocol.ts
function gatewayUrl({ host = "127.0.0.1", port = 10123, token, scheme = "ws" }) {
	return `${scheme}://${host}:${port}/?token=${encodeURIComponent(token)}`;
}
function healthUrl({ host = "127.0.0.1", port = 10123, token, scheme = "http" }) {
	return `${scheme}://${host}:${port}/health?token=${encodeURIComponent(token)}`;
}
let requestSeq = 0;
function makeRequest(event, payload = {}, prefix = "dsh") {
	return {
		type: "request",
		event,
		payload,
		requestId: `${prefix}_${Date.now().toString(36)}_${(++requestSeq).toString(36)}`
	};
}
function isAck(frame) {
	const f = frame;
	return Boolean(f && f.type === "ack" && typeof f.requestId === "string");
}
function isEvent(frame, event = "ag_ui_event") {
	const f = frame;
	return Boolean(f && f.type === "event" && f.event === event && f.data && typeof f.data === "object");
}
/** `agent.run` ack data keys are flat; wallet ack keeps its payload under `data.data`. */
function ackOk(frame) {
	const data = frame?.data;
	return Boolean(data && data.ok === true);
}
function ackPayload(frame) {
	return (frame?.data)?.data ?? {};
}
function ackError(frame) {
	const err = (frame?.data)?.error;
	return {
		code: err?.code ?? "UNKNOWN",
		message: err?.message ?? "gateway returned ok=false"
	};
}
/**
* A frame belongs to our turn when conversation id and response id both match
* (fields verified in Gate 0: both are present on every ag_ui_event frame).
*/
function belongsToTurn(frame, ids = {}) {
	if (!isEvent(frame)) return false;
	const d = frame.data;
	if (ids.conversationId && d.conversation_id && d.conversation_id !== ids.conversationId) return false;
	if (ids.responseId && d.response_id && d.response_id !== ids.responseId) return false;
	return Boolean(ids.conversationId && d.conversation_id === ids.conversationId || ids.responseId && d.response_id === ids.responseId);
}
function textDelta(data) {
	const value = data?.delta;
	return typeof value === "string" ? value : "";
}
/**
* Marvis folds cached tokens into `input_tokens`; DSH TokenUsage counts are disjoint,
* so `inputTokens = input_tokens - cached_tokens` (PLAN U07 / GATE0 §3.2).
*/
function toTokenUsage(usage) {
	const input = Number(usage?.input_tokens ?? 0) || 0;
	const cached = Number(usage?.cached_tokens ?? 0) || 0;
	const output = Number(usage?.output_tokens ?? 0) || 0;
	const reasoning = Number(usage?.thinking_tokens ?? 0) || 0;
	return {
		inputTokens: Math.max(0, input - cached),
		outputTokens: output,
		cacheReadTokens: cached,
		...reasoning > 0 ? { reasoningTokens: reasoning } : {}
	};
}
/** Deep-equal-ish guard used by tests and the stream mapper. */
function sameTurn(data, conversationId, responseId) {
	const d = data;
	return d?.conversation_id === conversationId && d?.response_id === responseId;
}
//#endregion
export { ackError, ackOk, ackPayload, belongsToTurn, gatewayUrl, healthUrl, isAck, isEvent, makeRequest, sameTurn, textDelta, toTokenUsage };
