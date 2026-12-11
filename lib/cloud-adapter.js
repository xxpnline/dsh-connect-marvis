import { CODES, MarvisError, cloudMessageFor, contextOverflowDetail, overflowAdvice, toFailure } from "./errors.js";
import { checkBudgetFile, recordTurnUsage, usagePath } from "./usage.js";
import { readCredentials } from "./cloud-credentials.js";
import { updateAccountTokens } from "./cloud-accounts.js";
import { refreshToken, renewedExpiry, shouldRefresh } from "./cloud-refresh.js";
import { cloudSwitchableOn } from "./cloud-pool.js";
import { CLOUD_DEFAULT_MODEL_ID, CLOUD_MODELS, resolveCloudModel } from "./cloud-models.js";
import { clearRiskGuard, noteRiskBlock, riskRemainingMs } from "./cloud-guard.js";
import { DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS, imageTargetFor } from "./cloud-images.js";
import { CLOUD_MAX_OUTPUT_TOKENS, CloudClient, TOKENS_PER_IMAGE, estimateCloudTokens, readSse, toCloudUsage } from "./cloud-client.js";
import { PaceAborted } from "./cloud-pace.js";
import "./context-rescue.js";
import { FOLD_CHUNK_FRACTION, FOLD_TARGET_FRACTION, applyFold, isSafeCut, isToolBalanced, oversizedIndexes, pinnedIndexes, summarizeInstruction } from "./local-fold.js";
//#region src/cloud-adapter.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* `marvis-cloud` provider: talk to Marvis's chat endpoint with the client closed.
*
* This is a SECOND provider next to `marvis` (docs/V1-CLIENT-ADJUDICATION.md-style ruling in
* PLAN-CLOUD-V2 §1): the local gateway adapter is untouched, so its frozen call order and
* its 1236 baseline tests are unaffected.
*
* Chunk contract is the same one `stream-map.ts` honours: indexes rise from 0, every
* `block-start` is closed by exactly one `block-end`, `usage` precedes `finish`, `finish`
* is last and its `reason` is an object.
*/
const CLOUD_PROVIDER_ID = "marvis-cloud";
/**
* The one place a catalogue entry becomes the descriptor DSH receives.
*
* `listModels` and `resolveModel` used to spell this object out twice; the two copies drifted
* once already (the `inputModalities` key existed in one and not the other, and the host then
* refused every image). One function means one answer.
*
* `inputModalities` is stated explicitly rather than omitted: DSH reads an absent value as
* UNKNOWN and refuses image input for an unknown route, so a model that can take pictures must
* say so before a single byte is sent (v1.20 audit).
*/
function modelDescriptor(provider, model) {
	return {
		provider,
		id: model.id,
		name: model.name,
		description: model.description,
		context: { contextWindow: model.contextWindow },
		defaultMaxTokens: model.maxTokens,
		inputModalities: model.vision ? ["text", "image"] : ["text"]
	};
}
/** Fallbacks matching `config.ts` DEFAULTS; kept here so a bare unit test still has a ceiling. */
const CLOUD_REQUEST_TIMEOUT_MS = 18e4;
const CLOUD_IDLE_TIMEOUT_MS = 6e4;
function positiveOr(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}
/** A fresh, empty context. One per `stream()` call. */
function newCallContext() {
	return {
		override: null,
		last: null
	};
}
const LOCALE_NAME = {
	"zh-CN": "Marvis 云端（免客户端）",
	en: "Marvis Cloud (client-free)"
};
/**
* How long a refused refresh is remembered, in milliseconds.
*
* A refresh that answers "no" (401, a revoked refresh token, or the risk layer refusing this
* machine) will answer "no" to the next turn too. Retrying it per turn adds one HTTPS request to
* every conversation on the one path whose refusal is triggered by request density — the
* 2026-12-01 block had eight dead accounts issuing an extra request per turn while already
* being throttled. `cloud-renewer.ts` learned this in v1.16; the per-turn path did not.
*
* Thirty minutes, not forever: a revoked token can be renewed by signing in again, and the
* console's "check sign-in" button should then work immediately rather than wait out a day.
*/
const REFRESH_COOLDOWN_MS = 1800 * 1e3;
/** Whether a recorded failure instant still suppresses another attempt. */
function refreshCoolingDown(failedAt, nowMs) {
	if (typeof failedAt !== "number" || !Number.isFinite(failedAt) || failedAt <= 0) return false;
	const elapsed = nowMs - failedAt;
	if (elapsed < 0) return false;
	return elapsed < REFRESH_COOLDOWN_MS;
}
const LOCALE_DESC = {
	"zh-CN": "直接调用 Marvis 云端对话端点：不需要本地 Marvis 客户端运行，凭据与票据来自本机已登录的客户端。",
	en: "Calls the Marvis cloud chat endpoint directly: no local Marvis client needs to run; credentials and tickets come from a previous sign-in on this machine."
};
var CloudAdapter = class {
	#credentials;
	/** Transport dependencies shared by every per-call client. */
	#clientDeps;
	#refresh;
	#locale;
	/** Local daily budget gate + usage ledger; absent when no config was injected (unit tests). */
	#config;
	#home;
	#onRenewalPersistError;
	#rotate;
	#switchableOn;
	#onSwitch;
	#quotaHint;
	#maxSwitches;
	#resolveImage;
	/** DSH's "show reasoning" preference; absent means the DSH default (false). */
	#showReasoning;
	#maxRetries;
	/** Host-side overflow rescue (v1.28.7). Undefined keeps the pre-rescue behaviour. */
	#resolveContextRescue;
	/** Live agent lookup, so a fold can re-derive the request from the smaller surface. */
	#resolveAgent;
	/** Whether the rescue may run; read per request so a settings write applies immediately. */
	#rescueEnabled;
	/**
	* v1.20: the cloud route ran without any timeout — a stalled socket held a turn open until
	* the user killed it. The same two numbers the gateway path honours (config.ts) now apply
	* here: a whole-request ceiling and an idle gap between frames.
	*/
	#requestTimeoutMs;
	#idleTimeoutMs;
	/**
	* v1.24.3: switch state is per CALL, not per adapter. One adapter serves every conversation in
	* the process, so an instance field meant conversation A's fallback account silently served
	* conversation B's next request — and whichever call finished first cleared the other's switch.
	*/
	/**
	* Machine-wide pacing gate (v1.24). The cloud endpoint's risk control counts the *machine*,
	* not the account (8 accounts, 4 models and 3 login types were all refused inside the same
	* minute), so one process-wide gate — not one per call — is the only shape that helps.
	*/
	#pace;
	#paceSettle;
	/** Told the machine-wide gate about a 429 so concurrent turns back off too. */
	#paceRateLimit;
	/** Observes a risk block so the console can show the last window, not just "right now". */
	#onRiskBlock;
	/** Observes recovery, which closes the recorded window. */
	#onRiskClear;
	/**
	* When the last refresh attempt was refused, per openid (v1.24.1). Keyed by account because a
	* dead account must not silence renewal for the healthy ones.
	*/
	#refreshFailedAt = /* @__PURE__ */ new Map();
	/**
	* Renewals currently in flight, keyed by openid (v1.24.3).
	*
	* Two conversations on the same account both read the same lease and both decide it is due.
	* Before this, both asked the refresh endpoint: two requests where one would do, on the path
	* whose refusal is triggered by density, and two replies that can disagree — the later write
	* then replacing a newer token with an older one. Sharing the promise makes the second caller
	* observe the first call's answer, including a refusal.
	*/
	#refreshInFlight = /* @__PURE__ */ new Map();
	/** Clock for the refresh cooldown; injectable so a test does not have to wait 30 minutes. */
	#now;
	constructor(options = {}) {
		this.#credentials = options.credentials ?? (() => readCredentials());
		this.#clientDeps = {
			...options.fetchImpl ? { fetchImpl: options.fetchImpl } : {},
			...options.mint ? { mint: options.mint } : {}
		};
		this.#refresh = options.refresh ?? ((credentials) => refreshToken(credentials));
		this.#now = options.now ?? Date.now;
		this.#locale = options.locale ?? "en";
		this.#config = options.config;
		this.#home = options.home;
		this.#onRenewalPersistError = options.onRenewalPersistError;
		this.#rotate = options.rotate;
		this.#switchableOn = options.switchableOn;
		this.#onSwitch = options.onSwitch;
		this.#quotaHint = options.quotaHint;
		const configured = Number(options.maxSwitchesPerCall ?? options.config?.maxSwitchesPerCall);
		this.#maxSwitches = Number.isFinite(configured) ? Math.max(0, Math.min(5, Math.trunc(configured))) : 2;
		this.#resolveImage = options.resolveImage;
		const reasoning = options.showReasoning ?? options.config?.showReasoning;
		this.#showReasoning = reasoning === true;
		const retries = Number(options.maxRetries ?? options.config?.maxRetries);
		this.#maxRetries = Number.isFinite(retries) && retries >= 0 ? Math.min(5, Math.floor(retries)) : 1;
		this.#resolveContextRescue = options.resolveContextRescue;
		this.#resolveAgent = options.resolveAgent;
		this.#rescueEnabled = options.rescueEnabled ?? (() => true);
		this.#requestTimeoutMs = positiveOr(options.config?.requestTimeoutMs, CLOUD_REQUEST_TIMEOUT_MS);
		this.#idleTimeoutMs = positiveOr(options.config?.idleTimeoutMs, CLOUD_IDLE_TIMEOUT_MS);
		this.#pace = options.pace;
		this.#paceSettle = options.paceSettle;
		this.#paceRateLimit = options.paceRateLimit;
		this.#onRiskBlock = options.onRiskBlock;
		this.#onRiskClear = options.onRiskClear;
	}
	providerInfo(provider) {
		return {
			id: provider,
			name: LOCALE_NAME[this.#locale],
			description: LOCALE_DESC[this.#locale]
		};
	}
	/**
	* DSH's retry gate only knows its own code vocabulary (`EMPTY_RESPONSE`, `RATE_LIMIT`,
	* `SERVER`, `TIMEOUT`, `TRANSPORT`). Our transport/超时/gateway codes were passed through
	* untouched, so a dropped socket — the single most common failure of this endpoint — was
	* never retried (v1.20 audit: 0 `llm/retry` events across 753 steps). Listing them here is
	* what makes a retry possible at all; the backoff shape is DSH's documented default.
	*/
	providerRetryPolicy() {
		return {
			mode: "normal",
			maxRetries: this.#maxRetries,
			retryableCodes: [
				"EMPTY_RESPONSE",
				"RATE_LIMIT",
				"SERVER",
				"TIMEOUT",
				"TRANSPORT",
				CODES.TRANSPORT,
				CODES.TIMEOUT,
				CODES.GATEWAY_ERROR,
				CODES.RISK_BLOCKED
			],
			initialDelayMs: 500,
			maxDelayMs: 1e4,
			jitterRatio: .1
		};
	}
	/**
	* Image pricing hook. The host calls this unconditionally from `token-meter`, automatic
	* compaction, spill policy and CUA — the base `LlmAdapter` defines it, so nothing checks that
	* a duck-typed adapter has it. Returning `undefined` is the documented "no separate image
	* pricing" answer and is what the base class returns.
	*/
	imageRequestPricing(_provider, model) {
		let vision = true;
		if (typeof model === "string" && model.length > 0) try {
			vision = resolveCloudModel(model).vision;
		} catch {
			vision = false;
		}
		if (!vision) return void 0;
		return { priceImages(images) {
			return images.map((image) => ({
				visualTokens: image?.offloaded === true ? 0 : TOKENS_PER_IMAGE,
				text: ""
			}));
		} };
	}
	/**
	* Image request sizing hook. Must answer the SAME projection the request serializer uses
	* (cloud-images `imageTargetFor`: aspect-preserving fit into 4_194_304 pixels, 1 MiB cap) —
	* the host derives screenshot coordinate mapping and its projection cache key from this
	* target, so answering "original size" while sending a shrunk image mis-maps every click
	* and re-encodes every turn (v1.25.0). Unknown dimensions keep the verbatim-read fallback.
	*/
	imageRequestTarget(_provider, _model, image) {
		const target = imageTargetFor(image, DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS);
		if (target) return target;
		return {
			width: image?.width ?? 0,
			height: image?.height ?? 0,
			maxBytes: image?.bytes ?? 0
		};
	}
	async listModels(provider) {
		return CLOUD_MODELS.map((model) => modelDescriptor(provider, model));
	}
	async resolveModel(provider, model) {
		return modelDescriptor(provider, resolveCloudModel(model));
	}
	async prepareCall(provider, model, _signal) {
		const resolved = await this.resolveModel(provider, model);
		return {
			model: resolved,
			stream: (options) => this.stream({
				...options,
				provider,
				model: resolved.id
			})
		};
	}
	/**
	* Convert DSH content blocks into OpenAI-shaped message content.
	*
	* `images` maps a durable `attachmentId` to bytes the caller already read from the host's
	* attachment service. A block carrying an unresolvable `attachment` is reported through
	* `droppedImage` instead of being silently skipped.
	*/
	toCloudContent(blocks, images, forwardToolImages = false) {
		if (typeof blocks === "string") return {
			content: blocks,
			hasImage: false,
			droppedImage: false
		};
		if (Array.isArray(blocks) && blocks.some((b) => b?.offloaded === true)) {
			const kept = blocks.filter((b) => b?.offloaded !== true);
			const inner = this.toCloudContent(kept, images, forwardToolImages);
			return {
				content: inner.content,
				hasImage: inner.hasImage,
				droppedImage: inner.droppedImage
			};
		}
		if (!Array.isArray(blocks)) return {
			content: "",
			hasImage: false,
			droppedImage: false
		};
		const parts = [];
		let hasImage = false;
		let droppedImage = false;
		for (const raw of blocks) {
			if (!raw || typeof raw !== "object") continue;
			switch (raw.type) {
				case "text":
					if (typeof raw.text === "string" && raw.text) parts.push({
						type: "text",
						text: raw.text
					});
					break;
				case "reasoning": break;
				case "tool-call":
					if (typeof raw.name === "string") parts.push({
						type: "text",
						text: `[tool call ${raw.name}] ${raw.arguments ?? ""}`
					});
					break;
				case "tool-result": {
					const inner = this.toCloudContent(raw.content, images, forwardToolImages);
					if (typeof inner.content === "string") parts.push({
						type: "text",
						text: inner.content
					});
					else parts.push(...inner.content);
					if (inner.hasImage) hasImage = true;
					if (inner.droppedImage) droppedImage = true;
					break;
				}
				case "image": {
					const ref = raw.attachment;
					const resolved = ref && typeof ref.attachmentId === "string" ? images?.get(ref.attachmentId) : void 0;
					const data = resolved?.data ?? raw.data ?? raw.source?.data ?? raw.image;
					const mime = resolved?.mediaType ?? raw.mimeType ?? raw.mediaType ?? raw.source?.media_type ?? ref?.mediaType ?? "image/png";
					if (typeof data === "string" && data) {
						hasImage = true;
						const url = data.startsWith("data:") ? data : `data:${mime};base64,${data}`;
						parts.push({
							type: "image_url",
							image_url: { url }
						});
					} else if (forwardToolImages) parts.push({
						type: "text",
						text: "[image produced by a tool — not forwarded]"
					});
					else droppedImage = true;
					break;
				}
				default: if (typeof raw.text === "string" && raw.text) parts.push({
					type: "text",
					text: raw.text
				});
			}
		}
		if (parts.length === 0) return {
			content: "",
			hasImage,
			droppedImage
		};
		if (parts.length === 1 && parts[0].type === "text") return {
			content: parts[0].text,
			hasImage,
			droppedImage
		};
		return {
			content: parts,
			hasImage,
			droppedImage
		};
	}
	/**
	* Assemble the OpenAI message list from DSH messages (+ optional system prompt).
	*
	* The endpoint refuses to host a `role:"system"` turn whose text looks like a persona
	* ("You are an AI agent ..." — which is exactly how DSH's own system prompt begins) and can
	* answer `4100406` instead of the answer (CLOUD-FACTS §18). That is a request-shape problem,
	* not auth, so we fold every system fragment into the first user turn up front: deterministic,
	* no wasted round trip, and the 4100406 retry in cloud-client becomes a safety net rather than
	* the primary path.
	*
	* (`3000101 invalid parameter` used to be documented here as "two system turns". Measured
	* 2026-12 against the live endpoint, it is the context-window refusal: 900039 prompt tokens
	* pass, 1.09M fail. See `estimateCloudTokens` and the guard in `#streamImpl`.)
	*/
	toCloudMessages(options, images) {
		return this.#buildMessages(options, images).messages;
	}
	/**
	* The real builder. Separate from `toCloudMessages` so the public, historically-array-returning
	* method keeps its shape for existing callers while the stream can also learn whether any
	* image actually survived conversion.
	*/
	#buildMessages(options, images) {
		let forwardToolImages = false;
		try {
			forwardToolImages = resolveCloudModel(options.model ?? "main-auto").vision;
		} catch {
			forwardToolImages = false;
		}
		const out = [];
		let hasImage = false;
		let droppedImage = false;
		const systems = [];
		const system = typeof options.system === "string" && options.system.length > 0 ? options.system : "";
		if (system) systems.push(system);
		const messages = Array.isArray(options.messages) ? options.messages : [];
		for (const message of messages) {
			const role = message?.role === "assistant" ? "assistant" : message?.role === "system" ? "system" : "user";
			const blocks = Array.isArray(message?.content) ? message.content : [];
			const toolResults = blocks.filter((b) => b?.type === "tool-result");
			const others = blocks.filter((b) => b?.type !== "tool-result");
			if (toolResults.length > 0) {
				for (const block of toolResults) {
					const inner = this.toCloudContent(block.content, images, forwardToolImages);
					out.push({
						role: "tool",
						tool_call_id: typeof block.toolCallId === "string" ? block.toolCallId : "",
						content: forwardToolImages && Array.isArray(inner.content) ? inner.content : this.#toolText(inner.content)
					});
				}
				if (others.length === 0) continue;
			}
			if (message?.role === "tool") {
				const { content: toolContent } = this.toCloudContent(blocks, images, forwardToolImages);
				out.push({
					role: "tool",
					tool_call_id: typeof message.toolCallId === "string" ? message.toolCallId : "",
					content: forwardToolImages && Array.isArray(toolContent) ? toolContent : this.#toolText(toolContent),
					...message.isError === true ? { is_error: true } : {}
				});
				continue;
			}
			const toolCalls = blocks.filter((b) => b?.type === "tool-call" && typeof b.id === "string" && typeof b.name === "string").map((b) => ({
				id: b.id,
				type: "function",
				function: {
					name: b.name,
					arguments: typeof b.arguments === "string" ? b.arguments : "{}"
				}
			}));
			if (role === "assistant" && toolCalls.length > 0) {
				const textOnly = others.filter((b) => b?.type !== "tool-call");
				const { content: assistantText } = this.toCloudContent(textOnly, images);
				out.push({
					role: "assistant",
					content: typeof assistantText === "string" && assistantText.length > 0 ? assistantText : null,
					tool_calls: toolCalls
				});
				continue;
			}
			const converted = this.toCloudContent(others.length > 0 ? others : blocks, images);
			const content = converted.content;
			if (converted.hasImage) hasImage = true;
			if (converted.droppedImage) droppedImage = true;
			if (role === "system") {
				const text = typeof content === "string" ? content : JSON.stringify(content);
				if (text.length > 0) systems.push(text);
				continue;
			}
			if (typeof content === "string" && content.length === 0 && role !== "assistant") continue;
			out.push({
				role,
				content
			});
		}
		if (systems.length > 0) this.#foldSystemPrefix(out, systems.join("\n\n"));
		return {
			messages: out,
			hasImage,
			droppedImage
		};
	}
	/**
	* A tool reply is a single string field in OpenAI, so an image produced by a tool cannot be
	* forwarded as a picture: it used to become `JSON.stringify` of the data URL, which ships the
	* base64 twice over (~388k tokens for a 1 MiB screenshot) and breaks the 44k window. Replace
	* it with a short marker and let the model ask for a different model if it needs to see it
	* (audit-images F2).
	*/
	#toolText(content) {
		if (typeof content === "string") return content;
		return content.map((part) => part.type === "text" ? part.text : "[image produced by a tool — not forwarded]").join("\n");
	}
	/** Prepend the collected system text to the first user turn (or create one). */
	#foldSystemPrefix(messages, prefix) {
		if (prefix.length === 0) return;
		const firstUser = messages.find((m) => m.role === "user");
		if (!firstUser) {
			messages.unshift({
				role: "user",
				content: prefix
			});
			return;
		}
		if (typeof firstUser.content === "string") {
			firstUser.content = firstUser.content.length > 0 ? `${prefix}\n\n${firstUser.content}` : prefix;
			return;
		}
		if (Array.isArray(firstUser.content)) {
			firstUser.content = [{
				type: "text",
				text: prefix
			}, ...firstUser.content];
			return;
		}
		firstUser.content = prefix;
	}
	/**
	* Read every durable image the message list references, through the host hook.
	*
	* DSH passes `{ type: 'image', attachment: { attachmentId } }` and nothing else — the bytes
	* live in the attachment store. Returning an empty map when no hook was supplied keeps unit
	* tests working and makes the "dropped image" path explicit rather than invisible.
	*/
	async #resolveImages(options, signal, cache) {
		const resolved = /* @__PURE__ */ new Map();
		if (!this.#resolveImage) return resolved;
		const messages = Array.isArray(options.messages) ? options.messages : [];
		const seen = /* @__PURE__ */ new Set();
		const resolveImage = this.#resolveImage;
		const visit = async (blocks) => {
			for (const block of blocks) {
				if (block?.type === "tool-result" && Array.isArray(block.content)) {
					await visit(block.content);
					continue;
				}
				if (block?.type !== "image") continue;
				const id = block.attachment?.attachmentId;
				if (typeof id !== "string" || !id || seen.has(id)) continue;
				seen.add(id);
				if (cache?.has(id) === true) {
					const cached = cache.get(id);
					if (cached) resolved.set(id, cached);
					continue;
				}
				try {
					const bytes = await resolveImage({
						...block.attachment,
						attachmentId: id
					}, signal);
					if (bytes && typeof bytes.data === "string" && bytes.data) {
						resolved.set(id, bytes);
						cache?.set(id, bytes);
					} else cache?.set(id, null);
				} catch {
					cache?.set(id, null);
				}
			}
		};
		for (const message of messages) await visit(Array.isArray(message?.content) ? message.content : []);
		return resolved;
	}
	/**
	* Classify a failure that happened while the body was being read.
	*
	* `#transportError` only wraps the fetch itself; everything after it (SSE parsing, the idle
	* watchdog, a socket that dies mid-frame) lands here. Anything that is already a `MarvisError`
	* is passed through untouched — the client produces those with the right code and retry flag.
	*/
	#streamFailure(err, options) {
		if (err instanceof MarvisError) return err;
		if (options.signal?.aborted === true) return new MarvisError(CODES.ABORTED, {
			detail: "the request was cancelled",
			retryable: false
		});
		const name = err?.name;
		if (name === "TimeoutError" || name === "AbortError") {
			const timedOut = name === "TimeoutError";
			return new MarvisError(timedOut ? CODES.TIMEOUT : CODES.ABORTED, {
				detail: timedOut ? "request timed out while reading the stream" : "the request was cancelled",
				retryable: timedOut,
				cause: err
			});
		}
		return err;
	}
	/** Resolve `promise`, or reject with TIMEOUT after `ms`. `MarvisError` only: see #transportError. */
	#withTimeout(promise, ms) {
		if (!(ms > 0)) return promise;
		let timer;
		const ceiling = new Promise((_, reject) => {
			timer = setTimeout(() => reject(new MarvisError(CODES.TIMEOUT, {
				detail: "request timeout",
				retryable: true
			})), ms);
			timer.unref?.();
		});
		promise.catch(() => {});
		return Promise.race([promise, ceiling]).finally(() => {
			if (timer !== void 0) clearTimeout(timer);
		});
	}
	/** DSH tool schemas → OpenAI `tools`. */
	toCloudTools(tools) {
		if (!Array.isArray(tools)) return [];
		const out = [];
		for (const tool of tools) {
			if (!tool || typeof tool.name !== "string" || !tool.name) continue;
			out.push({
				type: "function",
				function: {
					name: tool.name,
					...typeof tool.description === "string" ? { description: tool.description } : {},
					parameters: tool.parameters && typeof tool.parameters === "object" ? tool.parameters : {
						type: "object",
						properties: {}
					}
				}
			});
		}
		return out;
	}
	/**
	* Local daily budget gate. Same fail-closed semantics as the gateway path
	* (`src/adapter.ts` calls `checkBudgetFile` before opening any socket), so a cloud turn
	* cannot spend past the budget just because it does not go through the local gateway.
	*/
	async checkBudget() {
		if (!this.#config) return;
		await checkBudgetFile({
			home: this.#home,
			config: this.#config
		});
	}
	/** Add this turn's tokens to the shared usage ledger (`usage.json`). */
	async recordUsage(usage, ctx = newCallContext(), modelId) {
		if (!this.#config || !usage) return;
		try {
			await recordTurnUsage({
				file: usagePath({
					home: this.#home,
					config: this.#config
				}),
				...ctx.last?.openid ? { accountId: ctx.last.openid } : {},
				attribution: "marvis-cloud/" + (modelId ?? "main-auto"),
				tokens: {
					input: usage.inputTokens,
					cacheRead: usage.cacheReadTokens,
					output: usage.outputTokens
				}
			});
		} catch {}
	}
	/**
	* The credential the next request should use: a switched-to account wins over the vault's
	* active one for the rest of that call.
	*/
	/**
	* Build a client bound to one call's credential context.
	*
	* The alternative — one client with an instance-level "current override" — is what made two
	* concurrent conversations overwrite each other's account. A client is cheap (four field
	* assignments); correctness is not.
	*/
	#makeClient(ctx) {
		return new CloudClient({
			credentials: () => this.#effectiveCredentials(ctx),
			beforeRetry: async (signal) => {
				if (!this.#pace) return;
				const id = await this.#pace(signal);
				if (id !== null && this.#paceSettle) this.#paceSettle(id, true);
			},
			...this.#clientDeps
		});
	}
	#effectiveCredentials(ctx) {
		return ctx.override ?? this.#credentials();
	}
	/**
	* Renew when the advisory expiry says we are inside the refresh window.
	*
	* v0.9: a successful renewal is written back to the vault. Before this, only the in-memory
	* copy was updated, so the file kept the expiry it was imported with, the console kept saying
	* "expired" for an account that had just been renewed, and every restart began again from the
	* stale value — which is how an account that was merely unused died for good. Failure to
	* persist is logged and swallowed: renewal is still advisory, and a read-only state directory
	* must not turn a working turn into an error.
	*/
	async ensureFreshCredentials(ctx = newCallContext()) {
		const credentials = this.#effectiveCredentials(ctx);
		ctx.last = credentials;
		if (!shouldRefresh(credentials)) return credentials;
		if (refreshCoolingDown(this.#refreshFailedAt.get(credentials.openid), this.#now())) return credentials;
		try {
			const key = credentials.openid;
			let pending = this.#refreshInFlight.get(key);
			if (!pending) {
				if (this.#pace) try {
					const slot = await this.#pace(void 0);
					if (slot !== null && this.#paceSettle) this.#paceSettle(slot, true);
				} catch {}
				pending = this.#refresh(credentials);
				this.#refreshInFlight.set(key, pending);
				pending.catch(() => {}).then(() => this.#refreshInFlight.delete(key));
			}
			const result = await pending;
			if (result.ok) {
				this.#refreshFailedAt.delete(credentials.openid);
				const renewedExpiry$1 = renewedExpiry(credentials.expiresAt, result.expiresInSeconds);
				const leaseStart = renewedExpiry$1 > credentials.expiresAt ? Date.now() : credentials.savedAt;
				const updated = {
					...credentials,
					accessToken: result.accessToken || credentials.accessToken,
					expiresAt: renewedExpiry$1,
					savedAt: leaseStart
				};
				ctx.last = updated;
				this.#persistRenewal(updated);
				return updated;
			}
			this.#refreshFailedAt.set(credentials.openid, this.#now());
		} catch {
			this.#refreshFailedAt.set(credentials.openid, this.#now());
		}
		return credentials;
	}
	/**
	* Write a renewal back to the vault, but only when the credential actually came from it.
	* A live cookie-jar read has no vault row, and `updateAccountTokens` refuses unknown openids;
	* that refusal is the normal case, not an error worth surfacing.
	*/
	#persistRenewal(credentials) {
		try {
			updateAccountTokens(credentials.openid, {
				accessToken: credentials.accessToken,
				expiresAt: credentials.expiresAt,
				savedAt: credentials.savedAt
			}, {
				home: this.#home,
				env: process.env
			});
		} catch (err) {
			this.#onRenewalPersistError?.(err);
		}
	}
	/**
	* Try to make an over-window request fit by folding OLD history, before refusing the turn.
	*
	* Why this exists again (v1.28.7): v1.28.0 removed it believing billion-context handled
	* compression. Measured in billion-context's own code, its `ownsCompaction` returns false when
	* the model has no proxy-able HTTP `baseUrl` — and Marvis models have none — while its bundle
	* patch sets `compaction-basic.auto: false`. On a Marvis conversation both sides then fold
	* nothing, and every turn past the window is refused forever.
	*
	* It drives the HOST's compaction service through `compactRegion`, which stays mounted when
	* only the auto trigger is disabled. It never summarizes by itself and never trims on an
	* estimate: it runs only after a CONFIRMED overflow.
	*
	* @returns `folded` with the re-derived messages when the fold made room, otherwise `skipped`.
	*/
	async #foldHistory(options, _model, window, pressureTokens) {
		if (!this.#rescueEnabled()) return {
			kind: "skipped",
			reason: "disabled"
		};
		if (options.purpose === "compaction" || options.purpose === "fold-summary") return {
			kind: "skipped",
			reason: "nested"
		};
		const sessionId = options.sessionId;
		if (typeof sessionId !== "string" || sessionId === "") return {
			kind: "skipped",
			reason: "no-session"
		};
		const rescue = this.#resolveContextRescue?.();
		if (rescue) {
			let folded = false;
			try {
				folded = await rescue.rescue(sessionId, window, pressureTokens);
			} catch (error) {
				if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error;
				folded = false;
			}
			if (folded) {
				const session = (this.#resolveAgent?.(sessionId))?.session;
				const derive = session?.deriveMessages;
				if (typeof derive !== "function" || session === void 0) return {
					kind: "skipped",
					reason: "no-rederive"
				};
				const messages = derive.call(session);
				return Array.isArray(messages) ? {
					kind: "folded",
					messages
				} : {
					kind: "skipped",
					reason: "no-rederive"
				};
			}
		}
		return this.#foldLocally(options, window, pressureTokens);
	}
	/**
	* Summarize the oldest history until the request fits, using this adapter's own model call.
	*
	* Every bound is deliberate and mirrors the measured host design in `local-fold.ts`: the tail
	* keeps roughly the most recent third, a chunk covers at most 35% of the window, the loop stops
	* at 60% of the window, and a failed summary is skipped rather than aborting the whole rescue.
	*/
	async #foldLocally(options, window, pressureTokens) {
		const locale = this.#locale;
		let messages = options.messages;
		if (!Array.isArray(messages) || messages.length === 0) return {
			kind: "skipped",
			reason: "no-history"
		};
		const target = Math.floor(window * FOLD_TARGET_FRACTION);
		const chunkBudget = Math.floor(window * FOLD_CHUNK_FRACTION);
		if (oversizedIndexes(messages, chunkBudget, (slice) => this.#estimateOf(slice)).length > 0) return {
			kind: "skipped",
			reason: "oversized-message"
		};
		let rounds = 0;
		let before = pressureTokens;
		while (before > target && rounds < 24) {
			const pinned = pinnedIndexes(messages);
			let cut = -1;
			for (let index = 1; index < messages.length; index += 1) {
				if (pinned.has(index)) continue;
				if (!isSafeCut(messages, index)) continue;
				if (this.#estimateOf(messages.slice(0, index)) > chunkBudget) {
					if (index > 1) {
						cut = index;
						break;
					}
				}
			}
			if (cut < 0) {
				const half = Math.max(1, Math.floor(messages.length / 2));
				for (let back = half; back >= 1; back -= 1) {
					if (pinned.has(back)) continue;
					if (!isSafeCut(messages, back)) continue;
					cut = back;
					break;
				}
			}
			if (cut < 0) return {
				kind: "skipped",
				reason: "no-history"
			};
			if (cut >= messages.length) return {
				kind: "skipped",
				reason: "no-history"
			};
			messages.slice(0, cut);
			const toSummarize = messages.slice(0, cut);
			const keep = messages.slice(cut);
			if (!isToolBalanced(toSummarize) || !isToolBalanced(keep)) return {
				kind: "skipped",
				reason: "no-history"
			};
			let summary;
			try {
				summary = await this.#summarize(toSummarize, locale, options.signal, options.system);
			} catch (error) {
				if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error;
				return {
					kind: "skipped",
					reason: "summary-failed"
				};
			}
			messages = applyFold(summary, keep);
			rounds += 1;
			before = this.#estimateOf(messages);
		}
		if (rounds === 0) return {
			kind: "skipped",
			reason: "no-history"
		};
		return {
			kind: "folded",
			messages
		};
	}
	/** Local token estimate over a message list, using the same estimator the guard uses. */
	#estimateOf(messages) {
		const n = estimateCloudTokens(messages, []);
		return Number.isFinite(n) && n >= 0 ? n : Number.POSITIVE_INFINITY;
	}
	/**
	* Ask the routed model for one summary, with the same credential/pacing discipline as a
	* normal turn. Kept separate so the fold loop reads as a loop.
	*/
	async #summarize(messages, locale, signal, system) {
		const instruction = summarizeInstruction(locale);
		const request = [...messages, {
			role: "user",
			content: [{
				type: "text",
				text: instruction
			}]
		}];
		let text = "";
		let reasoning = "";
		for await (const chunk of this.stream({
			model: CLOUD_DEFAULT_MODEL_ID,
			purpose: "fold-summary",
			messages: request,
			...typeof system === "string" && system.length > 0 ? { system } : {},
			signal
		})) {
			if (chunk.type === "text-delta" && typeof chunk.text === "string") text += chunk.text;
			if (chunk.type === "reasoning-delta" && typeof chunk.text === "string") reasoning += chunk.text;
			if (chunk.type === "finish" && chunk.reason.kind === "error") throw new MarvisError(CODES.GATEWAY_ERROR, { detail: chunk.reason.failure?.message ?? "summary failed" });
		}
		const trimmed = text.trim() !== "" ? text.trim() : reasoning.trim();
		if (trimmed === "") throw new MarvisError(CODES.EMPTY_RESPONSE, { detail: "the summary came back empty" });
		return trimmed;
	}
	/**
	* A switched-to account must not outlive the call that switched. Every explicit exit path
	* already called `clearOverride()`, but a consumer that stops iterating early (DSH aborts a
	* turn, the UI cancels, a test breaks out of `for await`) never reaches them — and the next
	* request then ran on the wrong account. A wrapper is the only place that runs on *every*
	* exit, including an abandoned generator.
	*/
	async *stream(options) {
		yield* this.#streamImpl(options, newCallContext());
	}
	async *#streamImpl(options, ctx) {
		const locale = this.#locale;
		const client = this.#makeClient(ctx);
		let finished = false;
		const clearOverride = () => {
			ctx.override = null;
		};
		const quotaHint = this.#quotaHint;
		const paceRateLimit = this.#paceRateLimit;
		const finishError = function* (err) {
			if (finished) return;
			finished = true;
			clearOverride();
			if (err instanceof MarvisError && err.code === CODES.RATE_LIMITED && typeof err.retryAfterMs === "number" && paceRateLimit) try {
				paceRateLimit(err.retryAfterMs);
			} catch {}
			const detail = toFailure(err, locale);
			if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.message = cloudMessageFor(err.code, locale, err.detail);
			if (err instanceof MarvisError && err.code === CODES.QUOTA) {
				const hint = quotaHint ? quotaHint() : null;
				if (hint) detail.message = `${detail.message} ${hint}`;
			}
			if (err instanceof MarvisError && err.code !== CODES.ABORTED) detail.providerCode = err.code;
			yield {
				type: "finish",
				reason: err instanceof MarvisError && err.code === CODES.ABORTED ? {
					kind: "aborted",
					failure: detail
				} : {
					kind: "error",
					failure: detail
				}
			};
		};
		if (options.signal?.aborted) {
			yield* finishError(new MarvisError(CODES.ABORTED));
			return;
		}
		const guard = riskRemainingMs();
		if (guard > 0) {
			const seconds = Math.ceil(guard / 1e3);
			yield* finishError(new MarvisError(CODES.RISK_BLOCKED, {
				detail: `the endpoint refused requests with its risk-control code; backing off for another ${seconds}s`,
				retryAfterMs: guard
			}));
			return;
		}
		const requestedModel = options.model && options.model.length > 0 ? options.model : CLOUD_DEFAULT_MODEL_ID;
		let model;
		try {
			model = resolveCloudModel(requestedModel);
		} catch (err) {
			yield* finishError(err);
			return;
		}
		const maxTokens = Math.min(typeof options.maxTokens === "number" && options.maxTokens > 0 ? options.maxTokens : model.maxTokens, CLOUD_MAX_OUTPUT_TOKENS, model.maxTokens);
		try {
			await this.checkBudget();
		} catch (err) {
			yield* finishError(err);
			return;
		}
		let credentials;
		try {
			credentials = await this.ensureFreshCredentials(ctx);
		} catch (err) {
			yield* finishError(err);
			return;
		}
		const imageCache = /* @__PURE__ */ new Map();
		let rescueAttempted = false;
		let foldSkipReason = null;
		if (!(options.purpose === "compaction" || options.purpose === "fold-summary")) for (let foldRound = 0; foldRound < 24; foldRound += 1) {
			const preImages = await this.#resolveImages(options, options.signal, imageCache);
			const preTokens = estimateCloudTokens(this.#buildMessages(options, preImages).messages, this.toCloudTools(options.tools));
			if (preTokens + maxTokens <= model.contextWindow) break;
			const attemptFold = await this.#foldHistory(options, model, model.contextWindow, preTokens);
			if (attemptFold.kind !== "folded") {
				foldSkipReason = attemptFold.reason;
				break;
			}
			rescueAttempted = true;
			options = {
				...options,
				messages: attemptFold.messages
			};
		}
		{
			const images = await this.#resolveImages(options, options.signal, imageCache);
			const built = this.#buildMessages(options, images);
			const messages = built.messages;
			const tools = this.toCloudTools(options.tools);
			if (built.hasImage && !model.vision) {
				yield* finishError(new MarvisError(CODES.CONFIG, { detail: `model "${model.id}" does not accept images; use HY-Vision-2.0-instruct` }));
				return;
			}
			if (built.droppedImage) {
				yield* finishError(new MarvisError(CODES.CONFIG, { detail: "an image in this conversation could not be read from the attachment store, so it cannot be sent; re-attach it and try again" }));
				return;
			}
			const promptTokens = estimateCloudTokens(messages, tools);
			if (promptTokens + maxTokens > model.contextWindow) {
				yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, { detail: contextOverflowDetail({
					estimated: promptTokens,
					reserved: maxTokens,
					window: model.contextWindow,
					model: model.id
				}) + overflowAdvice(rescueAttempted, foldSkipReason) }));
				return;
			}
			let paceSlot = null;
			if (this.#pace) try {
				paceSlot = await this.#pace(options.signal);
			} catch (err) {
				yield* finishError(err instanceof PaceAborted ? new MarvisError(CODES.ABORTED) : err);
				return;
			}
			const requestTimeout = AbortSignal.timeout(this.#requestTimeoutMs);
			const requestSignal = options.signal ? AbortSignal.any([options.signal, requestTimeout]) : requestTimeout;
			let response;
			try {
				let switches = 0;
				const tried = [credentials.openid];
				for (;;) try {
					if (switches > 0 && this.#pace) try {
						paceSlot = await this.#pace(options.signal);
					} catch (err) {
						throw err instanceof PaceAborted ? new MarvisError(CODES.ABORTED) : err;
					}
					let prepared;
					try {
						prepared = client.prepare(model.id);
					} catch (err) {
						if (paceSlot !== null && this.#paceSettle) this.#paceSettle(paceSlot, false);
						paceSlot = null;
						throw err;
					}
					const { headers } = prepared;
					if (paceSlot !== null && this.#paceSettle) this.#paceSettle(paceSlot, true);
					paceSlot = null;
					response = await client.post({
						model: model.id,
						messages,
						...tools.length > 0 ? { tools } : {},
						maxTokens,
						...typeof options.temperature === "number" ? { temperature: options.temperature } : {},
						signal: requestSignal,
						stream: true
					}, headers);
					break;
				} catch (err) {
					if (err instanceof MarvisError && err.code === CODES.RISK_BLOCKED) {
						noteRiskBlock();
						this.#onRiskBlock?.(Date.now());
					}
					const decide = this.#switchableOn ?? cloudSwitchableOn;
					const switchable = err instanceof MarvisError && decide(err.code);
					const timedOut = err instanceof MarvisError && err.code === CODES.TIMEOUT;
					if (!switchable || timedOut || switches >= this.#maxSwitches || !this.#rotate || options.signal?.aborted) throw err;
					const failed = credentials;
					const next = this.#rotate(failed, err, [...tried]);
					if (!next) throw err;
					if (tried.includes(next.openid)) throw err;
					tried.push(next.openid);
					switches += 1;
					ctx.override = next;
					credentials = next;
					ctx.last = next;
					this.#onSwitch?.(failed, next, err);
					credentials = await this.ensureFreshCredentials(ctx);
				}
			} catch (err) {
				yield* finishError(err);
				return;
			}
			clearRiskGuard();
			this.#onRiskClear?.(Date.now());
			const contentType = response.headers.get("content-type") ?? "";
			const streaming = /event-stream|text\/plain/i.test(contentType);
			let payload;
			if (!streaming) {
				try {
					payload = await this.#withTimeout(response.json(), this.#requestTimeoutMs);
				} catch (err) {
					if (err instanceof MarvisError) {
						yield* finishError(err);
						return;
					}
					yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, {
						detail: "response was not valid JSON",
						cause: err
					}));
					return;
				}
				const choice = payload.choices?.[0];
				const reasoning = typeof choice?.message?.reasoning_content === "string" ? choice.message.reasoning_content : "";
				const text = typeof choice?.message?.content === "string" ? choice.message.content : "";
				const toolCalls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [];
				if (!text && !reasoning && toolCalls.length === 0) {
					yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: "response had no content, reasoning or tool calls" }));
					return;
				}
				let index = 0;
				if (reasoning && (this.#showReasoning || options.purpose === "fold-summary")) {
					const at = index++;
					yield {
						type: "block-start",
						index: at,
						blockType: "reasoning"
					};
					yield {
						type: "reasoning-delta",
						index: at,
						text: reasoning
					};
					yield {
						type: "block-end",
						index: at,
						block: {
							type: "reasoning",
							text: reasoning
						}
					};
				}
				if (text) {
					const at = index++;
					yield {
						type: "block-start",
						index: at,
						blockType: "text"
					};
					yield {
						type: "text-delta",
						index: at,
						text
					};
					yield {
						type: "block-end",
						index: at,
						block: {
							type: "text",
							text
						}
					};
				}
				for (const call of toolCalls) {
					const at = index++;
					const id = typeof call?.id === "string" && call.id ? call.id : `call_${at}`;
					const name = typeof call?.function?.name === "string" ? call.function.name : "";
					const args = typeof call?.function?.arguments === "string" ? call.function.arguments : "";
					yield {
						type: "block-start",
						index: at,
						blockType: "tool-call"
					};
					yield {
						type: "tool-call-delta",
						index: at,
						id,
						...name ? { name } : {},
						argumentsDelta: args
					};
					yield {
						type: "block-end",
						index: at,
						block: {
							type: "tool-call",
							id,
							name,
							arguments: args
						}
					};
				}
				const usage = toCloudUsage(payload.usage);
				if (usage) {
					yield {
						type: "usage",
						usage
					};
					this.recordUsage(usage, ctx, model.id);
				}
				const finishReason = String(choice?.finish_reason ?? "");
				const reason = toolCalls.length > 0 || finishReason === "tool_calls" ? { kind: "tool-calls" } : finishReason === "length" ? { kind: "max-tokens" } : { kind: "stop" };
				finished = true;
				clearOverride();
				yield {
					type: "finish",
					reason
				};
				return;
			}
			const reasoningParts = [];
			const textParts = [];
			const calls = /* @__PURE__ */ new Map();
			let openReasoningAt = -1;
			let openTextAt = -1;
			let nextIndex = 0;
			let finishReason = "";
			let usage;
			let sawFrame = false;
			let sawTerminator = false;
			const closeBlocks = function* () {
				if (openReasoningAt >= 0) {
					yield {
						type: "block-end",
						index: openReasoningAt,
						block: {
							type: "reasoning",
							text: reasoningParts.join("")
						}
					};
					openReasoningAt = -1;
				}
				if (openTextAt >= 0) {
					yield {
						type: "block-end",
						index: openTextAt,
						block: {
							type: "text",
							text: textParts.join("")
						}
					};
					openTextAt = -1;
				}
				for (const call of calls.values()) yield {
					type: "block-end",
					index: call.at,
					block: {
						type: "tool-call",
						id: call.id,
						name: call.name,
						arguments: call.args
					}
				};
				calls.clear();
			};
			try {
				for await (const frame of readSse(response, options.signal, this.#idleTimeoutMs)) {
					sawFrame = true;
					if (frame.usage) usage = toCloudUsage(frame.usage) ?? usage;
					if (frame.reasoning) {
						reasoningParts.push(frame.reasoning);
						if (this.#showReasoning || options.purpose === "fold-summary") {
							if (openReasoningAt < 0) {
								openReasoningAt = nextIndex++;
								yield {
									type: "block-start",
									index: openReasoningAt,
									blockType: "reasoning"
								};
							}
							yield {
								type: "reasoning-delta",
								index: openReasoningAt,
								text: frame.reasoning
							};
						}
					}
					if (frame.content) {
						textParts.push(frame.content);
						if (openTextAt < 0) {
							if (openReasoningAt >= 0) {
								yield {
									type: "block-end",
									index: openReasoningAt,
									block: {
										type: "reasoning",
										text: reasoningParts.join("")
									}
								};
								openReasoningAt = -1;
							}
							openTextAt = nextIndex++;
							yield {
								type: "block-start",
								index: openTextAt,
								blockType: "text"
							};
						}
						yield {
							type: "text-delta",
							index: openTextAt,
							text: frame.content
						};
					}
					if (frame.toolCalls) for (const delta of frame.toolCalls) {
						let call = calls.get(delta.index);
						if (!call) {
							if (openReasoningAt >= 0) {
								yield {
									type: "block-end",
									index: openReasoningAt,
									block: {
										type: "reasoning",
										text: reasoningParts.join("")
									}
								};
								openReasoningAt = -1;
							}
							if (openTextAt >= 0) {
								yield {
									type: "block-end",
									index: openTextAt,
									block: {
										type: "text",
										text: textParts.join("")
									}
								};
								openTextAt = -1;
							}
							call = {
								id: delta.id ?? `call_${nextIndex}`,
								name: "",
								args: "",
								at: nextIndex++
							};
							calls.set(delta.index, call);
							yield {
								type: "block-start",
								index: call.at,
								blockType: "tool-call"
							};
						}
						if (delta.id) call.id = delta.id;
						if (delta.name) call.name = delta.name;
						if (delta.argumentsDelta) call.args += delta.argumentsDelta;
						yield {
							type: "tool-call-delta",
							index: call.at,
							id: call.id,
							...delta.name ? { name: delta.name } : {},
							argumentsDelta: delta.argumentsDelta ?? ""
						};
					}
					if (frame.finishReason) {
						finishReason = frame.finishReason;
						sawTerminator = true;
					}
					if (frame.done) {
						sawTerminator = true;
						break;
					}
				}
			} catch (err) {
				yield* closeBlocks();
				yield* finishError(this.#streamFailure(err, options));
				return;
			}
			if (!sawFrame) {
				yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: "the stream produced no frames" }));
				return;
			}
			if (!sawTerminator) {
				yield* closeBlocks();
				yield* finishError(new MarvisError(CODES.TRANSPORT, {
					detail: "stream ended before finish_reason; the response may be truncated",
					retryable: true
				}));
				return;
			}
			if (reasoningParts.length === 0 && textParts.length === 0 && calls.size === 0) {
				yield* closeBlocks();
				yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: "response had no content, reasoning or tool calls" }));
				return;
			}
			const hadToolCalls = calls.size > 0;
			yield* closeBlocks();
			if (usage) {
				yield {
					type: "usage",
					usage
				};
				this.recordUsage(usage, ctx, model.id);
			}
			const reason = hadToolCalls || finishReason === "tool_calls" ? { kind: "tool-calls" } : finishReason === "length" || finishReason === "max-tokens" ? { kind: "max-tokens" } : { kind: "stop" };
			finished = true;
			clearOverride();
			yield {
				type: "finish",
				reason
			};
		}
	}
};
/** Test helper: the catalogue the adapter advertises. */
function cloudModelIds() {
	return CLOUD_MODELS.map((model) => model.id);
}
//#endregion
export { CLOUD_PROVIDER_ID, CloudAdapter, REFRESH_COOLDOWN_MS, cloudModelIds, newCallContext, refreshCoolingDown };
