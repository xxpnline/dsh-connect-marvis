import { isRecord } from "./util.js";
//#region src/flatten.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Flatten a DSH conversation into the single prompt Marvis `agent.run` accepts.
*
* Rules (PLAN §3):
*  - one user turn and no system prompt → the raw text, no role headers
*  - otherwise: system on top, then `## user` / `## assistant` / `## tool` sections
*  - tool calls/results degrade to text; reasoning blocks are dropped (never prompt material)
*  - images become `[图片]`/`[image]` placeholders; the switch only changes the wording
*  - over maxBytes: keep the newest tail and mark `[历史已截断]`
*/
const DEFAULT_MAX_BYTES = 48e3;
const TRUNCATED_MARK = "[历史已截断]";
const IMAGE_MARK = "[图片]";
function stringify(value) {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}
function blocksToText(blocks, { imageInput = false, locale = "en" } = {}) {
	if (typeof blocks === "string") return blocks;
	if (!Array.isArray(blocks)) return blocks == null ? "" : stringify(blocks);
	const parts = [];
	for (const block of blocks) {
		if (!isRecord(block)) continue;
		switch (block.type) {
			case "text":
				parts.push(block.text ?? "");
				break;
			case "image":
				parts.push(imageInput ? locale === "zh-CN" ? `${IMAGE_MARK}(图片输入开启)` : `${IMAGE_MARK}(image input on)` : IMAGE_MARK);
				break;
			case "tool-call":
			case "tool_call":
				parts.push(`[调用工具 ${block.name ?? block.toolName ?? "tool"}] ${stringify(block.arguments ?? block.args ?? {})}`);
				break;
			case "tool-result":
			case "tool_result":
				parts.push(`[工具结果] ${stringify(block.content ?? block.result ?? block.text ?? "")}`);
				break;
			case "reasoning": break;
			default: if (typeof block.text === "string") parts.push(block.text);
		}
	}
	return parts.join("");
}
function flatten({ system = "", messages = [], imageInput = false, maxBytes = DEFAULT_MAX_BYTES, locale = "en" } = {}) {
	const turns = Array.isArray(messages) ? messages : [];
	const single = turns.length === 1 && turns[0]?.role === "user" && !system;
	let prompt;
	if (single) prompt = blocksToText(turns[0].content, {
		imageInput,
		locale
	});
	else {
		const sections = [];
		if (system) sections.push(`## system\n${system}`);
		for (const turn of turns) {
			const role = turn?.role ?? "user";
			const body = blocksToText(turn?.content, {
				imageInput,
				locale
			});
			if (!body) continue;
			sections.push(`## ${role}\n${body}`);
		}
		prompt = sections.join("\n\n");
	}
	return truncate(prompt, maxBytes);
}
/** Keep the newest tail within maxBytes (UTF-8), prefixed with the truncation marker. */
function truncate(text, maxBytes = DEFAULT_MAX_BYTES) {
	if (typeof text !== "string") return "";
	if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
	const budget = Math.max(0, maxBytes - Buffer.byteLength("[历史已截断]\n", "utf8"));
	let acc = 0;
	let cut = text.length;
	while (cut > 0) {
		const code = text.charCodeAt(cut - 1);
		const width = code >= 56320 && code <= 57343 && cut >= 2 ? 2 : 1;
		const chunk = text.slice(cut - width, cut);
		const bytes = Buffer.byteLength(chunk, "utf8");
		if (acc + bytes > budget) break;
		acc += bytes;
		cut -= width;
	}
	return `${TRUNCATED_MARK}\n${text.slice(cut)}`;
}
//#endregion
export { blocksToText, flatten, truncate };
