import { CODES, MarvisError, cloudMessageFor, contextFoldSkippedNote, contextFoldedNote, contextOverflowDetail, contextRescueFailedNote, contextWarningDetail, toFailure } from "./errors.js";
import { checkBudgetFile, recordTurnUsage, usagePath } from "./usage.js";
import { readCredentials } from "./cloud-credentials.js";
import { updateAccountTokens } from "./cloud-accounts.js";
import { refreshToken, renewedExpiry, shouldRefresh } from "./cloud-refresh.js";
import { cloudSwitchableOn } from "./cloud-pool.js";
import { CLOUD_DEFAULT_MODEL_ID, CLOUD_MODELS, resolveCloudModel } from "./cloud-models.js";
import { clearRiskGuard, noteRiskBlock, riskRemainingMs } from "./cloud-guard.js";
import "./context-rescue.js";
import { FOLD_CHUNK_FRACTION, FOLD_TAIL_FRACTION, FOLD_TARGET_FRACTION, applyFold, isSafeCut, isToolBalanced, planFold, summarizeInstruction, takeFoldChunk } from "./local-fold.js";
import { createReminderStore } from "./reminder-store.js";
import { DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS, imageTargetFor } from "./cloud-images.js";
import { CLOUD_MAX_OUTPUT_TOKENS, CloudClient, TOKENS_PER_IMAGE, estimateCloudTokens, readSse, toCloudUsage } from "./cloud-client.js";
import { PaceAborted } from "./cloud-pace.js";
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
/** Fallbacks matching `config.ts` DEFAULTS; kept here so a bare unit test still has a ceiling. */
const CLOUD_REQUEST_TIMEOUT_MS = 18e4;
const CLOUD_IDLE_TIMEOUT_MS = 6e4;
function positiveOr(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}
/**
* Stable conversation fingerprint for the near-window reminder (v1.24.42, playbook §6.2).
*
* Uses the first `user`/`system` message's text, capped at 200 chars — the same shape the other
* long-context providers use when the host cannot be relied on to pass a `sessionId`. Returns
* `null` when there is no text to key on; in that case the reminder is skipped rather than fired
* on every turn. Callers should prefer `options.sessionId` when present.
*/
function conversationFingerprint(messages) {
	for (const message of messages) {
		if (message.role !== "user" && message.role !== "system") continue;
		const content = message.content;
		let text = "";
		if (typeof content === "string") text = content;
		else if (Array.isArray(content)) {
			for (const part of content) if (part && part.type === "text" && typeof part.text === "string") text += part.text;
		}
		if (text.length === 0) continue;
		return `${message.role}:${text.slice(0, 200)}`;
	}
	return null;
}
/**
* How many leading messages of a foldable prefix must be kept verbatim.
*
* A message (or tool-call/result pair) that alone exceeds the chunk budget can never be
* summarized. Re-planning it produces the same split every round, so the caller must step past
* it and fold what follows. This returns the smallest prefix whose removal leaves something
* foldable, or 0 when even that does not help.
*/
function firstSkippablePrefix(old, chunkBudget, estimate) {
	for (let keep = 1; keep < old.length; keep += 1) {
		if (!isSafeCut(old, keep)) continue;
		const rest = old.slice(keep);
		if (rest.length === 0) return 0;
		if (estimate(rest) > chunkBudget) return keep;
	}
	return 0;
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
	/**
	* Near-window reminder (v1.24.35).
	*
	* 0 disables it. The production default is 0.85 (config.ts). A reminder after the window is
	* exceeded would be useless — the model cannot run — so this fires while the request still fits.
	*/
	#contextWarnRatio;
	/** Host-side overflow rescue (v1.25.0); undefined keeps the pre-rescue behaviour. */
	#resolveContextRescue;
	/** Live agent lookup for post-fold message re-derivation. */
	#resolveAgent;
	/** Whether the rescue may run at all; read live so a settings write applies next request. */
	#rescueEnabled;
	/**
	* One reminder per conversation, not per request.
	*
	* v1.24.42: keyed by `options.sessionId` when the host supplies one, otherwise by a stable
	* fingerprint of the conversation's first user/system turn (playbook §6.2). The cloud adapter
	* does not control whether DSH forwards `sessionId`; when it does not, a hard-only `sessionId`
	* gate made the near-window reminder silently never fire — a growing conversation hit the
	* context wall with no warning at all. A fingerprint degrades gracefully (a regenerated first
	* message may remind twice) which is strictly better than never reminding.
	*/
	#warnedSessions = /* @__PURE__ */ new Set();
	/**
	* Durable "already reminded" ledger (v1.26.6). The in-memory Set above is correct within one
	* process and forgets everything on restart, so a long conversation was nudged again after
	* every DSH restart. This one survives, and stores only a hash of the conversation key.
	*/
	#reminderStore = createReminderStore(() => ({
		home: this.#home,
		env: process.env,
		config: this.#config
	}));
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
		const warnRatio = Number(options.config?.contextWarnRatio ?? 0);
		this.#contextWarnRatio = Number.isFinite(warnRatio) ? Math.max(0, Math.min(.99, warnRatio)) : 0;
		this.#resolveContextRescue = options.resolveContextRescue;
		this.#resolveAgent = options.resolveAgent;
		this.#rescueEnabled = () => options.config?.contextRescue !== false;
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
		return CLOUD_MODELS.map((model) => ({
			provider,
			id: model.id,
			name: model.name,
			description: model.description,
			context: { contextWindow: model.contextWindow },
			defaultMaxTokens: model.maxTokens,
			inputModalities: model.vision ? ["text", "image"] : ["text"]
		}));
	}
	async resolveModel(provider, model) {
		const resolved = resolveCloudModel(model);
		return {
			provider,
			id: resolved.id,
			name: resolved.name,
			description: resolved.description,
			context: { contextWindow: resolved.contextWindow },
			defaultMaxTokens: resolved.maxTokens,
			inputModalities: resolved.vision ? ["text", "image"] : ["text"]
		};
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
	* Fold history for one CONFIRMED overflow, host rescue first, adapter-local fold second.
	*
	* v1.25.0 tried the host `compaction` service. That is correct where the service is on the
	* host plane, and inert where it is not: `dsh-web-app` disables the host-plane compaction
	* rows and re-mounts them inside each Agent preset's `isolate: { compaction: true }` scope,
	* and Cordis resolves a service through the READING context's isolation label — so a plugin
	* on the host plane gets `undefined` from `ctx.get('compaction')`, while `tokenMeter` and
	* `agents` (which stay host-plane) still resolve. Measured 2026-12-07: eight real sessions
	* hit CONTEXT_WINDOW_EXCEEDED with zero `compaction/start` events.
	*
	* So when the host rescue cannot run, v1.26.0 summarizes the oldest history ITSELF: one
	* bounded summarization request per chunk, through this same adapter, with
	* `purpose: 'fold-summary'` so the summarization request can never start a nested fold.
	* The result is the same substitution the host compaction transaction performs — one
	* summary message standing in for the oldest span — except it lives in this request only
	* and the durable history is left untouched.
	*
	* @returns the folded message list, or null when nothing could be folded.
	*/
	async #foldHistory(options, model, window, pressureTokens, signal) {
		if (!this.#rescueEnabled()) return {
			kind: "skipped",
			reason: "disabled"
		};
		if (options.purpose === "compaction" || options.purpose === "fold-summary") return {
			kind: "skipped",
			reason: "nested"
		};
		const sessionId = options.sessionId;
		if (typeof sessionId === "string" && sessionId !== "") {
			const rescue = this.#resolveContextRescue?.();
			if (rescue) try {
				if (await rescue.rescue(sessionId, window, pressureTokens)) {
					const rederived = this.#rederiveRequest(options);
					if (rederived) return {
						kind: "folded",
						messages: rederived.messages,
						folded: 1,
						report: {
							rounds: 1,
							messages: 0,
							before: pressureTokens,
							after: pressureTokens
						}
					};
				}
			} catch (error) {
				if (error instanceof MarvisError && error.code === CODES.ABORTED) throw error;
			}
		}
		const local = await this.#foldLocally(options, model, window, signal);
		if (local !== null && "messages" in local) return {
			kind: "folded",
			messages: local.messages,
			folded: local.folded,
			report: local.report
		};
		if (local !== null && "failure" in local) return {
			kind: "skipped",
			reason: "summary-failed"
		};
		return {
			kind: "skipped",
			reason: "no-history"
		};
	}
	/**
	* Summarize the oldest history until the request fits, chunk by chunk.
	*
	* Every bound is deliberate and mirrors the measured host design: the tail keeps roughly the
	* most recent third, each chunk covers at most 35% of the window, the loop stops at 60% of
	* the window or after {@link FOLD_MAX_ROUNDS} summaries, and a summary that fails is skipped
	* rather than aborting the whole rescue.
	*/
	/**
	* How much of the foldable prefix must be kept verbatim because summarizing it makes no
	* progress — the first index where folding the REST would actually shrink the request.
	*
	* @returns a positive count of messages to keep, or 0 when no such split exists.
	*/
	#firstSkippablePrefixLength(plan, chunkBudget, estimate) {
		return firstSkippablePrefix(plan.old, chunkBudget, estimate);
	}
	async #foldLocally(options, model, window, signal) {
		let messages = Array.isArray(options.messages) ? [...options.messages] : [];
		if (messages.length < 2) return null;
		const target = Math.floor(window * FOLD_TARGET_FRACTION);
		const tailBudget = Math.floor(window * FOLD_TAIL_FRACTION);
		const summaryCeiling = Math.min(8192, Math.max(1024, Math.floor(target * .02)));
		const instructionCost = estimateCloudTokens([{
			role: "user",
			content: [{
				type: "text",
				text: summarizeInstruction(this.#locale)
			}]
		}]);
		const chunkBudget = Math.max(summaryCeiling * 4, Math.floor(Math.min(window * FOLD_CHUNK_FRACTION, window - summaryCeiling - instructionCost - 1024)));
		const estimate = (slice) => estimateCloudTokens(this.#buildMessages({
			...options,
			messages: [...slice]
		}).messages);
		const originalEstimate = estimate(messages);
		let foldedMessages = 0;
		let folded = 0;
		for (let round = 0; round < 24; round += 1) {
			if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED);
			if (estimate(messages) <= target) break;
			const plan = planFold(messages, tailBudget, target, estimate);
			if (!plan) break;
			const chunk = takeFoldChunk(plan.old, chunkBudget, estimate);
			if (!chunk) break;
			const before = estimate(messages);
			if (before - estimate(applyFold("", [...plan.old.slice(chunk.length), ...plan.tail])) < Math.max(1024, Math.floor(before * .02))) {
				const skip = firstSkippablePrefix(plan.old, chunkBudget, estimate);
				if (skip <= 0) break;
				messages = [...plan.old.slice(0, skip), ...plan.tail];
				continue;
			}
			const summary = await this.#summarizeChunk({
				...options,
				messages: chunk
			}, model, summaryCeiling, signal);
			if (!summary) return { failure: "summary-failed" };
			const next = applyFold(summary, [...plan.old.slice(chunk.length), ...plan.tail], `${chunk.length} 条`);
			if (!isToolBalanced(next)) break;
			messages = next;
			foldedMessages += chunk.length;
			folded += 1;
		}
		if (folded === 0) return null;
		return {
			messages,
			folded,
			report: {
				rounds: folded,
				messages: foldedMessages,
				before: originalEstimate,
				after: estimate(messages)
			}
		};
	}
	/**
	* Ask the model to condense one chunk of history.
	*
	* Runs through this same adapter with `purpose: 'fold-summary'`, which is what stops the
	* summarization request from starting a nested fold. The response is collected as text only:
	* tool calls in a summary answer are not folded into the summary, because a summary is prose
	* by construction and a replayed call would be a fabricated one.
	*
	* @returns the summary text, or null when the request failed or produced nothing usable.
	*/
	async #summarizeChunk(chunkOptions, model, maxTokens, signal) {
		const instruction = {
			role: "user",
			content: [{
				type: "text",
				text: summarizeInstruction(this.#locale)
			}]
		};
		const parts = [];
		try {
			const textOnly = (chunkOptions.messages ?? []).map((message) => {
				const blocks = Array.isArray(message.content) ? message.content : null;
				if (blocks === null || !blocks.some((block) => block?.type === "image")) return message;
				const kept = blocks.map((block) => block?.type === "image" ? {
					type: "text",
					text: "[图片：摘要不包含图像内容]"
				} : block);
				return {
					...message,
					content: kept
				};
			});
			const stream = this.stream({
				...chunkOptions,
				messages: [...textOnly, instruction],
				tools: void 0,
				maxTokens,
				purpose: "fold-summary",
				...signal === void 0 ? {} : { signal }
			});
			for await (const event of stream) if (event.type === "text-delta") parts.push(event.text);
			else if (event.type === "finish") {
				if (event.reason.kind === "aborted") throw new MarvisError(CODES.ABORTED);
				if (event.reason.kind === "error") return null;
			}
		} catch {
			if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED);
			return null;
		}
		if (signal?.aborted === true) throw new MarvisError(CODES.ABORTED);
		const text = parts.join("").trim();
		return text.length > 0 ? text : null;
	}
	/**
	* Re-derive the request messages from the folded surface.
	*
	* `session.deriveMessages()` is the same derivation the agent loop itself uses to build a
	* request, so the rebuilt list is exactly what the host would send on its own retry —
	* compact-checkpoint summaries included, offloaded images projected. System prompt, tools,
	* model and sampling options are carried over unchanged from the original request.
	* Returns null when any piece is missing; the caller then reports the original overflow.
	*/
	#rederiveRequest(options) {
		const sessionId = options.sessionId;
		if (typeof sessionId !== "string" || sessionId === "") return null;
		const session = (this.#resolveAgent?.(sessionId))?.session;
		const derive = session?.deriveMessages;
		if (typeof derive !== "function") return null;
		try {
			const messages = derive.call(session);
			if (!Array.isArray(messages) || messages.length === 0) return null;
			return { messages };
		} catch {
			return null;
		}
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
	async recordUsage(usage, ctx = newCallContext()) {
		if (!this.#config || !usage) return;
		try {
			await recordTurnUsage({
				file: usagePath({
					home: this.#home,
					config: this.#config
				}),
				...ctx.last?.openid ? { accountId: ctx.last.openid } : {},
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
		let response;
		let rescueAttempted = false;
		let foldSkipReason = null;
		let foldReport = null;
		options.messages;
		const imageCache = /* @__PURE__ */ new Map();
		rescueLoop: for (let attempt = 0;; attempt += 1) {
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
				const attemptFold = attempt < 24 ? await this.#foldHistory(options, model, model.contextWindow, promptTokens, options.signal) : {
					kind: "skipped",
					reason: "no-history"
				};
				if (attemptFold.kind === "folded") {
					rescueAttempted = true;
					foldReport = attemptFold.report;
					options = {
						...options,
						messages: attemptFold.messages
					};
					continue rescueLoop;
				}
				foldSkipReason = attemptFold.reason;
				yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, { detail: contextOverflowDetail({
					estimated: promptTokens,
					reserved: maxTokens,
					window: model.contextWindow,
					model: model.id
				}) + (rescueAttempted ? ` ${contextRescueFailedNote()}。` : foldSkipReason ? ` ${contextFoldSkippedNote(foldSkipReason)}。` : "") }));
				return;
			}
			if (foldReport !== null) {
				if (!isToolBalanced(messages)) return void (yield* finishError(new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, { detail: contextOverflowDetail({
					estimated: promptTokens,
					reserved: maxTokens,
					window: model.contextWindow,
					model: model.id
				}) + ` ${contextRescueFailedNote()}。` })));
				this.#foldSystemPrefix(messages, contextFoldedNote(foldReport));
				foldReport = null;
			}
			const fingerprint = conversationFingerprint(messages);
			const warnKey = options.sessionId || (fingerprint ? `fingerprint:${fingerprint}` : null);
			if (this.#contextWarnRatio > 0 && warnKey && !this.#warnedSessions.has(warnKey) && !this.#reminderStore.has(warnKey) && promptTokens >= this.#contextWarnRatio * model.contextWindow && promptTokens + 256 + maxTokens <= model.contextWindow) {
				this.#warnedSessions.add(warnKey);
				this.#reminderStore.mark(warnKey);
				if (this.#warnedSessions.size > 500) {
					const oldest = this.#warnedSessions.values().next().value;
					if (oldest !== void 0) this.#warnedSessions.delete(oldest);
				}
				this.#foldSystemPrefix(messages, contextWarningDetail({
					estimated: promptTokens,
					window: model.contextWindow,
					model: model.id,
					ratio: this.#contextWarnRatio
				}));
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
				if (err instanceof MarvisError && err.code === CODES.CONTEXT_WINDOW_EXCEEDED && attempt < 24) {
					const attemptFold = await this.#foldHistory(options, model, model.contextWindow, promptTokens, options.signal);
					if (attemptFold.kind === "folded") {
						rescueAttempted = true;
						foldReport = attemptFold.report;
						options = {
							...options,
							messages: attemptFold.messages
						};
						continue rescueLoop;
					}
					foldSkipReason = attemptFold.reason;
					if (rescueAttempted) err = new MarvisError(CODES.CONTEXT_WINDOW_EXCEEDED, {
						detail: `${err.detail} ${contextRescueFailedNote()}。`,
						status: err.status,
						raw: err.raw
					});
				}
				yield* finishError(err);
				return;
			}
			break;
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
			if (reasoning && this.#showReasoning) {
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
				this.recordUsage(usage, ctx);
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
					if (this.#showReasoning) {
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
			this.recordUsage(usage, ctx);
		}
		const reason = hadToolCalls || finishReason === "tool_calls" ? { kind: "tool-calls" } : finishReason === "length" || finishReason === "max-tokens" ? { kind: "max-tokens" } : { kind: "stop" };
		finished = true;
		clearOverride();
		yield {
			type: "finish",
			reason
		};
	}
};
/** Test helper: the catalogue the adapter advertises. */
function cloudModelIds() {
	return CLOUD_MODELS.map((model) => model.id);
}
//#endregion
export { CLOUD_PROVIDER_ID, CloudAdapter, REFRESH_COOLDOWN_MS, cloudModelIds, firstSkippablePrefix, newCallContext, refreshCoolingDown };
