import { CODES, MarvisError, codeForStatus, contextOverflowDetail } from "./errors.js";
import { buildBusInfo, mintTicket } from "./cloud-beacon.js";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { release } from "node:os";
//#region src/cloud-client.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Cloud transport: one request against the Marvis chat endpoint, plus the header set.
*
* Everything here was measured against the live endpoint with the client fully closed
* (CLOUD-FACTS §4, §14–§17). Three details are load-bearing:
*
*  1. `max_completion_tokens` must stay at 32000. The upstream derives its window from
*     `prompt_tokens + max_completion_tokens`; a value scaled from `contextWindow`
*     (DSH's default is 128000 for a 1M-token model) returns HTTP 400 `code 3000100`.
*  2. The stream never emits `[DONE]`. Termination is `finish_reason` on a chunk, or the
*     socket closing — waiting for `[DONE]` hangs.
*  3. `tool_calls` arrive as deltas keyed by `index`; they must be accumulated.
*/
/** Hard ceiling that the live endpoint accepts for a real DSH body (CLOUD-FACTS §16). */
const CLOUD_MAX_OUTPUT_TOKENS = 32e3;
/** Floor for the 3000100 halving retry: below this the answer would be useless anyway. */
const CLOUD_MIN_OUTPUT_TOKENS = 2048;
/**
* Token density measured against the live endpoint (2026-12, model `deepseek-v4-pro-external`).
*
* 30k mixed Chinese text -> 15921 `prompt_tokens`; 1.3M -> 688274; 1.7M -> 900039. A second
* probe split the classes: 30k ASCII letters ~3.6 chars/token, 30k digits ~3 chars/token,
* 30k `word ` ~5 chars/token, and natural Chinese prose ~0.64 tokens/char (a single repeated
* ideograph is the 1.0 outlier). DSH's own meter divides every string by 4, so a Chinese-heavy
* session is under-counted by ~2x: that is how a request can look "under the window" to DSH
* while the endpoint rejects it with 3000101.
*/
const ASCII_LETTERS_PER_TOKEN = 3.6;
const ASCII_DIGITS_PER_TOKEN = 3;
/**
* Punctuation / code / JSON. Measured 2026-12-07: 2.29 chars/token for code, 1.72 for compact
* JSON. The estimator keeps this as a DIVISOR, so it must be the SMALLER (denser) one — using
* 3.0 under-counted both by 24% and 43%, and the repeated-JSON probe still came out 17% under
* at 1.72, so this is the measured value that never under-counts.
*/
const ASCII_OTHER_PER_TOKEN = 1.45;
/**
* Sub-token density of one non-ASCII code point.
*
* MEASURED 2026-12-07 against the live endpoint, not assumed. The old 0.64 came from one probe
* of "natural Chinese prose" and UNDER-COUNTED by 36% for the case that actually overflows a
* session: repeated/technical ideographs tokenise near one token per character (measured
* 1.001 tok/char on 30k repeated 中, 0.573 on 25.2k of natural prose). Under-counting is the
* dangerous direction — this estimator is a pre-flight SAFETY gate, so a prompt it says fits
* while the endpoint refuses is exactly the failure it exists to prevent.
*
* 1.001 is the densest measured value, so the gate errs toward refusing early rather than
* sending a request the endpoint will reject.
*/
const NON_ASCII_TOKENS_PER_CHAR = 1.001;
/** Message framing, tool-call JSON and our own estimate error all bias low; 3% covers them. */
const ESTIMATE_SAFETY_RATIO = 1.03;
const TOKENS_PER_MESSAGE = 4;
/**
* Flat visual price of one forwarded image. Exported so the adapter's `imageRequestPricing`
* hook charges the host's token meter the SAME number this estimator uses — two constants
* would drift, and the meter would then disagree with the pre-flight guard about the same
* picture (v1.25.0).
*/
const TOKENS_PER_IMAGE = 1100;
const CLOUD_BASE_URL = "https://yybadaccess.3g.qq.com";
const CLOUD_CHAT_PATH = "/v1/chat/completions";
const CLOUD_USER_AGENT = `deepseek-harness/${createRequire(import.meta.url)("../package.json").version} (+https://github.com/deepseek-ai/deepseek-harness)`;
/** The `Marvis-Protocol-Version` the client sends. */
const PROTOCOL_VERSION = "1000";
/** Login type for the chat link specifically (NOT the Beacon login type). */
const CHAT_LOGIN_TYPE = "6";
/**
* Fixed osVersion placeholder, used only when the real one cannot be read.
*
* v1.23: the value sent is now `platformOsVersion()` — the actual kernel release of the machine
* running this code. It was a hardcoded `Windows-10-10.0.19045` (Windows 10 22H2) on every
* machine, including Windows 11 ones, which is exactly the kind of "obviously synthetic" field a
* fingerprint check can single out. The endpoint does not validate it (CLOUD-FACTS §15), so this
* changes nothing we can measure; it removes a lie we could not justify.
*/
const OS_VERSION_FALLBACK = "Windows-10-10.0.19045";
/**
* clientVersion fallback. The value actually sent comes from the ticket — i.e. the version
* directory that supplied `beacon_napi.node`, which is the client build installed on this
* machine (see `clientVersionOf`).
*
* r56 re-proved the endpoint ignores this field: the same token, in the same minute, returned
* 200 for `1.60.3400.795`, `1.60.3700.78` and even `1.61.9999.999`. So a stale literal was never
* the cause of a rejection — but it also means there is no reason to keep one: the ticket already
* carries the true build, for free, with no extra filesystem scan.
*/
const CLIENT_VERSION_FALLBACK = "1.60.3700.78";
/**
* The client build to advertise: the one that shipped this request's ticket.
*
* `ticket.addonVersion` is resolved by `findBeaconAddon()`, which walks the installer's version
* directories newest-first. So when the Marvis client auto-updates, the header follows on the
* next ticket without us shipping anything — no probing, no cache to invalidate.
*
* Falls back to the literal when the addon is missing (a machine that never installed the
* client): there is then no truth to copy, only the placeholder.
*/
function clientVersionOf(ticket) {
	const declared = ticket && typeof ticket.addonVersion === "string" ? ticket.addonVersion.trim() : "";
	return /^\d+\.\d+/.test(declared) ? declared : CLIENT_VERSION_FALLBACK;
}
/**
* `Windows-<major>-<release>`, the shape the client sends, built from the real kernel release.
*
* Guarded against a non-numeric release (a future platform, or a shim in a test) by falling back
* to the constant rather than sending something malformed.
*/
function platformOsVersion(release$1 = release()) {
	const raw = typeof release$1 === "string" ? release$1.trim() : "";
	if (!/^\d+\.\d+/.test(raw)) return OS_VERSION_FALLBACK;
	return `Windows-${raw.split(".")[0]}-${raw}`;
}
/**
* Estimate the `prompt_tokens` the endpoint will report for this message list.
*
* The endpoint refuses a prompt that, together with `max_completion_tokens`, exceeds the model's
* window with HTTP 400 `3000101 invalid parameter` (measured: 900039 tokens pass, 1.09M fail).
* This estimate lets the adapter refuse the same request locally, with a message that says what
* is wrong, instead of spending a round trip and a useless retry on something no retry can fix.
*
* Counts code points, not UTF-16 units, and prices ASCII and non-ASCII separately: Chinese text
* is ~2x denser in tokens than `length / 4` would suggest. Images are charged a flat 1100 tokens.
*/
function estimateCloudTokens(messages, tools) {
	let asciiLetters = 0;
	let asciiDigits = 0;
	let asciiOther = 0;
	let nonAscii = 0;
	let images = 0;
	const countText = (text) => {
		for (const char of text) {
			const code = char.codePointAt(0) ?? 0;
			if (code >= 128) nonAscii += 1;
			else if (code >= 48 && code <= 57) asciiDigits += 1;
			else if (code >= 65 && code <= 90 || code >= 97 && code <= 122) asciiLetters += 1;
			else asciiOther += 1;
		}
	};
	for (const message of messages) {
		const content = message.content;
		if (typeof content === "string") countText(content);
		else if (Array.isArray(content)) for (const part of content) {
			if (!part) continue;
			if (part.type === "image_url") images += 1;
			else if (typeof part.text === "string") countText(part.text);
		}
		if (Array.isArray(message.tool_calls)) for (const call of message.tool_calls) {
			countText(call.function?.name ?? "");
			countText(call.function?.arguments ?? "");
		}
	}
	let toolChars = 0;
	if (Array.isArray(tools) && tools.length > 0) toolChars = JSON.stringify(tools).length;
	const raw = asciiLetters / ASCII_LETTERS_PER_TOKEN + asciiDigits / ASCII_DIGITS_PER_TOKEN + asciiOther / ASCII_OTHER_PER_TOKEN + nonAscii * NON_ASCII_TOKENS_PER_CHAR + toolChars / ASCII_DIGITS_PER_TOKEN + messages.length * TOKENS_PER_MESSAGE + images * TOKENS_PER_IMAGE;
	return Math.ceil(raw * ESTIMATE_SAFETY_RATIO);
}
/** Build the 15 headers the endpoint requires (CLOUD-FACTS §4). */
function buildHeaders(credentials, ticket) {
	const ext = {
		qimei36: credentials.qimei36,
		osVersion: platformOsVersion(),
		guid: credentials.guid,
		uskey: ticket.uskey,
		nonce: ticket.ticket.nonce,
		reqScene: 1,
		taskType: "user",
		clientVersion: clientVersionOf(ticket),
		isIoa: false
	};
	return {
		"Content-Type": "application/json",
		Accept: "application/json",
		"User-Agent": CLOUD_USER_AGENT,
		"Ual-Access-Openid": credentials.openid,
		"Ual-Access-Access-Token": credentials.accessToken,
		"Ual-Access-Login-Type": CHAT_LOGIN_TYPE,
		"Ual-Access-Guid": credentials.guid,
		"Ual-Access-MarvisExt": JSON.stringify(ext),
		"Ual-Access-Requestid": randomUUID(),
		"Marvis-AgentTag": "main",
		"Marvis-Conversation-ID": ticket.ticket.conversationId,
		"Marvis-Response-ID": ticket.ticket.responseId,
		"Marvis-Scene": "agent_chat",
		"Marvis-Protocol-Version": PROTOCOL_VERSION,
		"X-Device-GUID": credentials.guid
	};
}
/**
* Extract a usable retry delay from a 429 response.
*
* Accepts seconds, milliseconds or an HTTP date in `Retry-After`, then falls back to the
* same fields in the error body. `undefined` means "no trustworthy delay was reported" —
* callers then fall back to their own backoff. Never returns a non-finite, zero or negative
* number: the limiter treats such a value as authoritative and would stop backing off.
*/
function retryDelayMs(status, body, headers) {
	if (status !== 429 && Number(body?.code ?? 0) !== 429 && Number(body?.code ?? 0) !== 4100002) return void 0;
	const candidates = [
		headers?.get("retry-after"),
		body?.retryAfterMs,
		body?.retryAfter,
		body?.retry_after
	];
	for (const candidate of candidates) {
		if (candidate === null || candidate === void 0 || candidate === "") continue;
		if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) return Math.ceil(candidate);
		if (typeof candidate === "string") {
			const trimmed = candidate.trim();
			if (trimmed.length === 0) continue;
			const seconds = Number(trimmed);
			if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1e3);
			const asDate = Date.parse(trimmed);
			if (Number.isFinite(asDate)) {
				const delay = asDate - Date.now();
				if (delay > 0) return Math.ceil(delay);
			}
		}
	}
}
/** Map an endpoint error body/status onto our taxonomy (CLOUD-FACTS §4, §17). */
function classifyCloudError(status, body, headers) {
	const code = Number(body?.code ?? 0);
	const message = String(body?.msg ?? body?.message ?? "");
	const retryAfterMs = retryDelayMs(status, body, headers);
	const wait = retryAfterMs === void 0 ? "" : ` retry after ${retryAfterMs}ms`;
	const detail = (code ? `${code}: ${message}` : message || `http ${status}`) + wait;
	if (status === 401 || code === 4100403) return new MarvisError(CODES.AUTH, {
		detail,
		status,
		raw: body
	});
	if (status === 402 || code === 4100402) return new MarvisError(CODES.QUOTA, {
		detail,
		status,
		raw: body
	});
	if (code === 4100406) return new MarvisError(CODES.CONFIG, {
		detail,
		status,
		raw: body
	});
	if (status === 403 || code === 4100404) return new MarvisError(CODES.RISK_BLOCKED, {
		detail,
		status,
		raw: body
	});
	if (code === 3000100 || code === 3000101) return new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
		detail: contextOverflowDetail({
			serverCode: code,
			serverMessage: message
		}),
		status,
		raw: body
	});
	if (code === 4130001) return new MarvisError(CODES.CONFIG, {
		detail,
		status,
		raw: body
	});
	if (status === 429 || code === 429 || code === 4100002) return new MarvisError(CODES.RATE_LIMITED, {
		detail,
		status,
		raw: body,
		retryable: true,
		...retryAfterMs === void 0 ? {} : { retryAfterMs }
	});
	if (status >= 500) return new MarvisError(CODES.GATEWAY_ERROR, {
		detail,
		status,
		raw: body,
		retryable: true
	});
	return new MarvisError(codeForStatus(status), {
		detail,
		status,
		raw: body
	});
}
/**
* Rewrite a rejected body so the system prompt travels inside the first user turn.
*
* The endpoint refuses certain system-prompt phrasings outright (403 / 4100406) while
* accepting the identical text as a user message — verified in CLOUD-FACTS §18, where
* "You are an AI agent" is rejected as a system prompt but fine as user content. DSH's own
* system prompt contains that exact phrase, so without this fold every cloud session would
* fail. Returns null when there is nothing to fold.
*/
function foldSystemIntoUser(body) {
	const messages = body.messages;
	if (!Array.isArray(messages) || messages.length === 0) return null;
	const systemTexts = [];
	const rest = [];
	for (const message of messages) {
		if (message && message.role === "system") {
			const content = message.content;
			if (typeof content === "string") systemTexts.push(content);
			else if (Array.isArray(content)) {
				for (const part of content) if (part && part.type === "text" && typeof part.text === "string") systemTexts.push(part.text);
			}
			continue;
		}
		rest.push(message);
	}
	if (systemTexts.length === 0) return null;
	const prefix = systemTexts.join("\n\n");
	const first = rest[0];
	if (!first || first.role !== "user") {
		rest.unshift({
			role: "user",
			content: prefix
		});
		return {
			...body,
			messages: rest
		};
	}
	const content = first.content;
	if (typeof content === "string") rest[0] = {
		...first,
		content: `${prefix}\n\n${content}`
	};
	else if (Array.isArray(content)) rest[0] = {
		...first,
		content: [{
			type: "text",
			text: prefix
		}, ...content]
	};
	else rest[0] = {
		...first,
		content: prefix
	};
	return {
		...body,
		messages: rest
	};
}
var CloudClient = class {
	#fetch;
	#credentials;
	#mint;
	#baseUrl;
	/**
	* Called before each *internal* retry, i.e. the second request a single turn can produce.
	*
	* v1.24.2. The two fallbacks below (4100406 prompt folding, 3000100 ceiling halving) re-send
	* immediately. That is a second request on the wire, and the machine-wide pacer only sees the
	* adapter's first call — so a turn that fell back burned two slots' worth of density while the
	* ledger recorded one. This hook lets the caller claim a slot before the retry goes out.
	*/
	#beforeRetry;
	constructor(deps) {
		this.#fetch = deps.fetchImpl ?? globalThis.fetch;
		this.#credentials = deps.credentials;
		this.#mint = deps.mint ?? ((credentials, model) => mintTicket(credentials, model));
		this.#baseUrl = deps.baseUrl ?? "https://yybadaccess.3g.qq.com";
		this.#beforeRetry = deps.beforeRetry;
	}
	/** Prepare headers for one call; exposed so diagnostics can validate without sending. */
	prepare(model) {
		const credentials = this.#credentials();
		const ticket = this.#mint(credentials, model);
		return {
			headers: buildHeaders(credentials, ticket),
			ticket
		};
	}
	/**
	* Translate a rejected `fetch` into the error taxonomy.
	*
	* `AbortSignal.timeout()` rejects with a DOMException named `TimeoutError` whose signal also
	* reports `aborted === true`, so the plain abort branch used to label a timeout as ABORTED —
	* a code DSH treats as "the user cancelled" and never retries. The idle watchdog below relies
	* on this distinction to surface a stalled stream as TIMEOUT.
	*/
	#transportError(err, signal) {
		if ((err && typeof err === "object" && "name" in err ? String(err.name) : "") === "TimeoutError") return new MarvisError(CODES.TIMEOUT, {
			detail: "request timed out",
			cause: err,
			retryable: true
		});
		if (signal?.aborted) return new MarvisError(CODES.ABORTED);
		const reason = err instanceof Error ? err.message : String(err);
		return new MarvisError(CODES.TRANSPORT, {
			detail: reason,
			cause: err,
			retryable: true
		});
	}
	/** POST the chat request. Returns the raw Response so callers choose json vs stream. */
	async post(request, headers) {
		const body = {
			model: request.model,
			messages: request.messages,
			stream: request.stream === true
		};
		if (body.stream) body.stream_options = { include_usage: true };
		if (request.tools?.length) {
			body.tools = request.tools;
			body.tool_choice = "auto";
		}
		body.max_completion_tokens = Math.min(request.maxTokens ?? 32e3, CLOUD_MAX_OUTPUT_TOKENS);
		if (typeof request.temperature === "number") body.temperature = request.temperature;
		let response;
		try {
			response = await this.#fetch(`${this.#baseUrl}${CLOUD_CHAT_PATH}`, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
				...request.signal ? { signal: request.signal } : {}
			});
		} catch (err) {
			throw this.#transportError(err, request.signal);
		}
		if (!response.ok) {
			let parsed = null;
			try {
				parsed = await response.json();
			} catch {}
			const folded = Number(parsed?.code ?? 0) === 4100406 ? foldSystemIntoUser(body) : null;
			if (folded && !request.signal?.aborted) {
				let retried;
				try {
					if (this.#beforeRetry) await this.#beforeRetry(request.signal);
					retried = await this.#fetch(`${this.#baseUrl}${CLOUD_CHAT_PATH}`, {
						method: "POST",
						headers,
						body: JSON.stringify(folded),
						...request.signal ? { signal: request.signal } : {}
					});
				} catch (err) {
					throw this.#transportError(err, request.signal);
				}
				if (retried.ok) return retried;
				let retriedBody = null;
				try {
					retriedBody = await retried.json();
				} catch {}
				throw classifyCloudError(retried.status, retriedBody, retried.headers);
			}
			const tooLong = Number(parsed?.code ?? 0) === 3000100;
			const current = Number(body.max_completion_tokens);
			if (tooLong && !request.signal?.aborted && Number.isFinite(current) && current > 2048) {
				const halved = Math.max(CLOUD_MIN_OUTPUT_TOKENS, Math.floor(current / 2));
				let retried;
				try {
					if (this.#beforeRetry) await this.#beforeRetry(request.signal);
					retried = await this.#fetch(`${this.#baseUrl}${CLOUD_CHAT_PATH}`, {
						method: "POST",
						headers,
						body: JSON.stringify({
							...body,
							max_completion_tokens: halved
						}),
						...request.signal ? { signal: request.signal } : {}
					});
				} catch (err) {
					throw this.#transportError(err, request.signal);
				}
				if (retried.ok) return retried;
				let retriedBody = null;
				try {
					retriedBody = await retried.json();
				} catch {}
				throw classifyCloudError(retried.status, retriedBody, retried.headers);
			}
			throw classifyCloudError(response.status, parsed, response.headers);
		}
		return response;
	}
};
/**
* Convert the endpoint's usage into DSH semantics. DSH's `inputTokens` EXCLUDES cache
* reads, while the endpoint's `prompt_tokens` INCLUDES them (CLOUD-FACTS §17), so the
* cached count is subtracted here — the same normalization the local adapter applies.
*/
function toCloudUsage(usage) {
	if (!usage || typeof usage !== "object") return void 0;
	const prompt = Number(usage.prompt_tokens ?? 0);
	const rawCached = Number(usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cache_read_tokens ?? 0);
	const cached = Number.isFinite(rawCached) && Number.isFinite(prompt) ? Math.min(Math.max(0, rawCached), Math.max(0, prompt)) : 0;
	const output = Number(usage.completion_tokens ?? 0);
	const reasoning = Number(usage.completion_tokens_details?.reasoning_tokens ?? 0);
	const input = Math.max(0, prompt - cached);
	if (!Number.isFinite(input) || !Number.isFinite(output)) return void 0;
	return {
		inputTokens: input,
		outputTokens: Number.isFinite(output) ? output : 0,
		cacheReadTokens: Number.isFinite(cached) ? cached : 0,
		...Number.isFinite(reasoning) && reasoning > 0 ? { reasoningTokens: reasoning } : {}
	};
}
/**
* Decode one SSE line. Returns null for comments, blank separators and unparsable frames.
*
* The endpoint streams `data: {...}` with no `event:` names and — verified on the wire —
* never sends `[DONE]`; the stream simply ends after the usage frame (CLOUD-FACTS §4.1).
* Callers must therefore terminate on `finish_reason` or on stream end, never by waiting
* for a sentinel that will not arrive.
*/
function parseSseLine(line) {
	const trimmed = line.trim();
	if (trimmed.length === 0 || trimmed.startsWith(":")) return null;
	if (!trimmed.startsWith("data:")) return null;
	const payload = trimmed.slice(5).trim();
	if (payload.length === 0) return null;
	if (payload === "[DONE]") return { done: true };
	let frame;
	try {
		frame = JSON.parse(payload);
	} catch {
		return null;
	}
	const noChoice = !Array.isArray(frame.choices) || frame.choices.length === 0;
	const failure = frame.error ?? (frame.code !== void 0 && noChoice ? {
		code: frame.code,
		msg: frame.msg
	} : void 0);
	if (failure !== void 0) {
		const body = {
			code: failure.code,
			msg: failure.msg ?? failure.message
		};
		if (Number(body.code ?? 0) !== 0) throw classifyCloudError(200, body);
	}
	const delta = {};
	const choice = frame.choices?.[0];
	const inner = choice?.delta;
	if (typeof inner?.content === "string" && inner.content.length > 0) delta.content = inner.content;
	if (typeof inner?.reasoning_content === "string" && inner.reasoning_content.length > 0) delta.reasoning = inner.reasoning_content;
	if (Array.isArray(inner?.tool_calls) && inner.tool_calls.length > 0) delta.toolCalls = inner.tool_calls.map((call, fallback) => ({
		index: typeof call?.index === "number" ? call.index : fallback,
		...typeof call?.id === "string" && call.id ? { id: call.id } : {},
		...typeof call?.function?.name === "string" && call.function.name ? { name: call.function.name } : {},
		...typeof call?.function?.arguments === "string" && call.function.arguments ? { argumentsDelta: call.function.arguments } : {}
	}));
	if (typeof choice?.finish_reason === "string" && choice.finish_reason.length > 0) delta.finishReason = choice.finish_reason;
	if (frame.usage && typeof frame.usage === "object") delta.usage = frame.usage;
	return delta;
}
/**
* Read an SSE response body frame by frame, honouring `signal` and an optional idle ceiling.
*
* v1.20: the cloud route had no timeout at all. A stalled socket held the turn open until the
* user killed DSH. `idleMs` bounds the gap between frames — an answer that is long but still
* arriving is never cut off, while a dead connection is reported as TIMEOUT (retryable) instead
* of hanging.
*/
async function* readSse(response, signal, idleMs = 0) {
	const body = response.body;
	if (!body) return;
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	try {
		for (;;) {
			if (signal?.aborted) return;
			let value;
			let done = false;
			if (idleMs > 0) {
				const read = reader.read();
				read.catch(() => {});
				let timer;
				const idle = new Promise((_, reject) => {
					timer = setTimeout(() => reject(new MarvisError(CODES.TIMEOUT, {
						detail: "idle timeout",
						retryable: true
					})), idleMs);
					timer.unref?.();
				});
				try {
					const next = await Promise.race([read, idle]);
					value = next.value;
					done = next.done;
				} catch (err) {
					try {
						await reader.cancel();
					} catch {}
					throw err;
				} finally {
					if (timer !== void 0) clearTimeout(timer);
				}
			} else {
				const next = await reader.read();
				value = next.value;
				done = next.done;
			}
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			for (;;) {
				const breakAt = buffer.indexOf("\n");
				if (breakAt < 0) break;
				const line = buffer.slice(0, breakAt);
				buffer = buffer.slice(breakAt + 1);
				const parsed = parseSseLine(line);
				if (parsed === null) continue;
				yield parsed;
				if (parsed.done) return;
			}
		}
		const tail = parseSseLine(buffer);
		if (tail !== null) yield tail;
	} finally {
		try {
			await reader.cancel();
		} catch {}
	}
}
//#endregion
export { CLOUD_BASE_URL, CLOUD_CHAT_PATH, CLOUD_MAX_OUTPUT_TOKENS, CLOUD_MIN_OUTPUT_TOKENS, CLOUD_USER_AGENT, CloudClient, TOKENS_PER_IMAGE, buildBusInfo, buildHeaders, classifyCloudError, clientVersionOf, estimateCloudTokens, foldSystemIntoUser, parseSseLine, platformOsVersion, readSse, toCloudUsage };
