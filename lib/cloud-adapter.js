import { CODES, MarvisError, toFailure } from "./errors.js";
import { checkBudgetFile, recordTurnUsage, usagePath } from "./usage.js";
import { readCredentials } from "./cloud-credentials.js";
import { updateAccountTokens } from "./cloud-accounts.js";
import { refreshToken, renewedExpiry, shouldRefresh } from "./cloud-refresh.js";
import { cloudSwitchableOn } from "./cloud-pool.js";
import { CLOUD_DEFAULT_MODEL_ID, CLOUD_MODELS, resolveCloudModel } from "./cloud-models.js";
import { CLOUD_MAX_OUTPUT_TOKENS, CloudClient, readSse, toCloudUsage } from "./cloud-client.js";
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
const LOCALE_NAME = {
	"zh-CN": "Marvis 云端（免客户端）",
	en: "Marvis Cloud (client-free)"
};
const LOCALE_DESC = {
	"zh-CN": "直接调用 Marvis 云端对话端点：不需要本地 Marvis 客户端运行，凭据与票据来自本机已登录的客户端。",
	en: "Calls the Marvis cloud chat endpoint directly: no local Marvis client needs to run; credentials and tickets come from a previous sign-in on this machine."
};
var CloudAdapter = class {
	#credentials;
	#client;
	#refresh;
	#locale;
	/** Local daily budget gate + usage ledger; absent when no config was injected (unit tests). */
	#config;
	#home;
	#onRenewalPersistError;
	#rotate;
	#onSwitch;
	#maxSwitches;
	/** Set while a call has switched away from the account in the vault. */
	#override = null;
	/** Last credential snapshot (diagnostics only). */
	#lastCredentials = null;
	constructor(options = {}) {
		this.#credentials = options.credentials ?? (() => readCredentials());
		this.#client = new CloudClient({
			credentials: () => this.#effectiveCredentials(),
			...options.fetchImpl ? { fetchImpl: options.fetchImpl } : {},
			...options.mint ? { mint: options.mint } : {}
		});
		this.#refresh = options.refresh ?? ((credentials) => refreshToken(credentials));
		this.#locale = options.locale ?? "en";
		this.#config = options.config;
		this.#home = options.home;
		this.#onRenewalPersistError = options.onRenewalPersistError;
		this.#rotate = options.rotate;
		this.#onSwitch = options.onSwitch;
		const configured = Number(options.maxSwitchesPerCall ?? options.config?.maxSwitchesPerCall);
		this.#maxSwitches = Number.isFinite(configured) ? Math.max(0, Math.min(5, Math.trunc(configured))) : 2;
	}
	providerInfo(provider) {
		return {
			id: provider,
			name: LOCALE_NAME[this.#locale],
			description: LOCALE_DESC[this.#locale]
		};
	}
	providerRetryPolicy() {}
	async listModels(provider) {
		return CLOUD_MODELS.map((model) => ({
			provider,
			id: model.id,
			name: model.name,
			description: model.description,
			context: { contextWindow: model.contextWindow },
			defaultMaxTokens: model.maxTokens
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
			defaultMaxTokens: resolved.maxTokens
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
	/** Convert DSH content blocks into OpenAI-shaped message content. */
	toCloudContent(blocks) {
		if (typeof blocks === "string") return {
			content: blocks,
			hasImage: false
		};
		if (!Array.isArray(blocks)) return {
			content: "",
			hasImage: false
		};
		const parts = [];
		let hasImage = false;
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
					const inner = this.toCloudContent(raw.content);
					parts.push({
						type: "text",
						text: inner.content
					});
					break;
				}
				case "image": {
					const data = raw.data ?? raw.source?.data ?? raw.image;
					const mime = raw.mimeType ?? raw.mediaType ?? raw.source?.media_type ?? "image/png";
					if (typeof data === "string" && data) {
						hasImage = true;
						const url = data.startsWith("data:") ? data : `data:${mime};base64,${data}`;
						parts.push({
							type: "image_url",
							image_url: { url }
						});
					}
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
			hasImage
		};
		if (parts.length === 1 && parts[0].type === "text") return {
			content: parts[0].text,
			hasImage
		};
		return {
			content: parts,
			hasImage
		};
	}
	/**
	* Assemble the OpenAI message list from DSH messages (+ optional system prompt).
	*
	* The endpoint refuses to host a `role:"system"` turn whose text looks like a persona
	* ("You are an AI agent ..." — which is exactly how DSH's own system prompt begins) and
	* rejects two system turns outright with `3000101 invalid parameter` (CLOUD-FACTS §18).
	* Both are request-shape problems, not auth problems, so we fold every system fragment into
	* the first user turn up front: deterministic, no wasted round trip, and the 4100406 retry
	* in cloud-client becomes a safety net rather than the primary path.
	*/
	toCloudMessages(options) {
		const out = [];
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
					const inner = this.toCloudContent(block.content);
					out.push({
						role: "tool",
						tool_call_id: typeof block.toolCallId === "string" ? block.toolCallId : "",
						content: typeof inner.content === "string" ? inner.content : JSON.stringify(inner.content)
					});
				}
				if (others.length === 0) continue;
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
				const { content: assistantText } = this.toCloudContent(textOnly);
				out.push({
					role: "assistant",
					content: typeof assistantText === "string" && assistantText.length > 0 ? assistantText : null,
					tool_calls: toolCalls
				});
				continue;
			}
			const { content } = this.toCloudContent(others.length > 0 ? others : blocks);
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
		return out;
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
	async recordUsage(usage) {
		if (!this.#config || !usage) return;
		try {
			await recordTurnUsage({
				file: usagePath({
					home: this.#home,
					config: this.#config
				}),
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
	#effectiveCredentials() {
		return this.#override ?? this.#credentials();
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
	async ensureFreshCredentials() {
		const credentials = this.#effectiveCredentials();
		this.#lastCredentials = credentials;
		if (!shouldRefresh(credentials)) return credentials;
		try {
			const result = await this.#refresh(credentials);
			if (result.ok) {
				const renewedExpiry$1 = renewedExpiry(credentials.expiresAt, result.expiresInSeconds);
				const updated = {
					...credentials,
					accessToken: result.accessToken || credentials.accessToken,
					expiresAt: renewedExpiry$1,
					savedAt: Date.now()
				};
				this.#lastCredentials = updated;
				this.#persistRenewal(updated);
				return updated;
			}
		} catch {}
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
	async *stream(options) {
		const locale = this.#locale;
		let finished = false;
		const clearOverride = () => {
			this.#override = null;
		};
		const finishError = function* (err) {
			if (finished) return;
			finished = true;
			clearOverride();
			const detail = toFailure(err, locale);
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
			credentials = await this.ensureFreshCredentials();
		} catch (err) {
			yield* finishError(err);
			return;
		}
		const messages = this.toCloudMessages(options);
		const tools = this.toCloudTools(options.tools);
		if (messages.some((m) => Array.isArray(m.content)) && !model.vision) {
			yield* finishError(new MarvisError(CODES.CONFIG, { detail: `model "${model.id}" does not accept images; use HY-Vision-2.0-instruct` }));
			return;
		}
		let response;
		try {
			let switches = 0;
			const tried = [credentials.openid];
			for (;;) try {
				const { headers } = this.#client.prepare(model.id);
				response = await this.#client.post({
					model: model.id,
					messages,
					...tools.length > 0 ? { tools } : {},
					maxTokens,
					...typeof options.temperature === "number" ? { temperature: options.temperature } : {},
					...options.signal ? { signal: options.signal } : {},
					stream: true
				}, headers);
				break;
			} catch (err) {
				if (!(err instanceof MarvisError && cloudSwitchableOn(err.code)) || switches >= this.#maxSwitches || !this.#rotate || options.signal?.aborted) throw err;
				const failed = credentials;
				const next = this.#rotate(failed, err, [...tried]);
				if (!next) throw err;
				if (tried.includes(next.openid)) throw err;
				tried.push(next.openid);
				switches += 1;
				this.#override = next;
				credentials = next;
				this.#lastCredentials = next;
				this.#onSwitch?.(failed, next, err);
				credentials = await this.ensureFreshCredentials();
			}
		} catch (err) {
			yield* finishError(err);
			return;
		}
		const contentType = response.headers.get("content-type") ?? "";
		const streaming = /event-stream|text\/plain/i.test(contentType);
		let payload;
		if (!streaming) {
			try {
				payload = await response.json();
			} catch (err) {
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
			if (reasoning) {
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
				await this.recordUsage(usage);
				yield {
					type: "usage",
					usage
				};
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
			for await (const frame of readSse(response, options.signal)) {
				sawFrame = true;
				if (frame.usage) usage = toCloudUsage(frame.usage) ?? usage;
				if (frame.reasoning) {
					reasoningParts.push(frame.reasoning);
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
				if (frame.finishReason) finishReason = frame.finishReason;
				if (frame.done) break;
			}
		} catch (err) {
			yield* closeBlocks();
			yield* finishError(err);
			return;
		}
		if (!sawFrame) {
			yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: "the stream produced no frames" }));
			return;
		}
		if (reasoningParts.length === 0 && textParts.length === 0 && calls.size === 0) {
			yield* closeBlocks();
			yield* finishError(new MarvisError(CODES.EMPTY_RESPONSE, { detail: "response had no content, reasoning or tool calls" }));
			return;
		}
		yield* closeBlocks();
		if (usage) {
			await this.recordUsage(usage);
			yield {
				type: "usage",
				usage
			};
		}
		const reason = calls.size > 0 || finishReason === "tool_calls" ? { kind: "tool-calls" } : finishReason === "length" ? { kind: "max-tokens" } : { kind: "stop" };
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
export { CLOUD_PROVIDER_ID, CloudAdapter, cloudModelIds };
