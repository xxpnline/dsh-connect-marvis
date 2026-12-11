//#region src/local-fold.ts
/** Share of the window one summary chunk may consume. */
const FOLD_CHUNK_FRACTION = .35;
/** Post-fold target: comfortably below the window the route allows. */
const FOLD_TARGET_FRACTION = .6;
/** The most recent history the fold always keeps, whatever it costs (bounded by the tail budget). */
const FOLD_TAIL_FRACTION = .35;
/**
* A single fold loop never summarizes more than this many chunks.
*
* v1.27.2: raised from 8. The ceiling exists to bound wasted work, but a session with a very
* large history needs one round per chunk of ~35% of the window, and 8 rounds cannot cover more
* than ~2.8 windows. Measured: session-0f202e0a held 4.36M tokens — over 12 windows — and every
* round folded a legal 126-message chunk while 4671 messages stayed behind, so 8 rounds ended
* with the request still too large.
*
* 24 rounds covers ~8.4 windows and still stops: a fold that makes no progress breaks out
* earlier via the progress guard, so a bigger ceiling cannot turn a broken fold into a loop.
*/
const FOLD_MAX_ROUNDS = 24;
/**
* Whether a cut immediately BEFORE `index` is safe.
*
* A cut splits the history into "summarized" and "kept". Two things must survive:
*
* 1. **Tool pairing.** A `tool` message answers an assistant `tool-call`. If the call is
*    summarized away but its result stays, the request is malformed: the endpoint rejects an
*    orphan tool message, and the fold would have caused the very failure it exists to avoid.
* 2. **A non-empty tail.** Cutting at the very end leaves nothing to answer.
*
* @param messages - the full message list.
* @param index - candidate cut position (messages before it are summarized).
* @returns whether cutting there is legal.
*/
function isSafeCut(messages, index) {
	if (index <= 0 || index >= messages.length) return false;
	return messages[index]?.role !== "tool";
}
/**
* Whether every tool reply in this slice is answered by a tool call that is ALSO in the slice.
*
* WHY THIS EXISTS (v1.27.0). Cutting only before a non-tool message is necessary and — on
* well-formed history — sufficient. Real DSH transcripts break the assumption behind it: the
* upstream REUSES tool call ids across a session. Measured over 799 archived sessions, 8 of them
* contain ids that appear three times (one call, two results), roughly 158 ids each.
*
* With a reused id, summarizing the FIRST occurrence away leaves the SECOND result naming a
* call that no longer exists in the request, and the gateway refuses the whole turn with
* "orphan tool message" (code 11111). That is exactly how 7 real sessions failed after a fold.
*
* So the cut rule cannot reason about ids at all. What matters is structure: in the resulting
* list, count the tool calls with a given id and the tool replies with it. A list where every id
* has at least as many calls as replies is well formed, whatever the ids repeat.
*
* @param messages - the exact list that would be sent.
* @returns true when no reply is orphaned.
*/
function isToolBalanced(messages) {
	const pending = /* @__PURE__ */ new Map();
	for (const message of messages) {
		if (message?.role === "assistant") {
			const blocks = Array.isArray(message.content) ? message.content : [];
			for (const block of blocks) if (block?.type === "tool-call" && typeof block.id === "string" && block.id !== "") pending.set(block.id, (pending.get(block.id) ?? 0) + 1);
			const wireCalls = message.tool_calls;
			if (Array.isArray(wireCalls)) {
				for (const call of wireCalls) if (typeof call?.id === "string" && call.id !== "") pending.set(call.id, (pending.get(call.id) ?? 0) + 1);
			}
			continue;
		}
		if (message?.role !== "tool") continue;
		const id = message.toolCallId ?? message.tool_call_id;
		if (typeof id !== "string" || id === "") return false;
		const open = pending.get(id) ?? 0;
		if (open <= 0) return false;
		pending.set(id, open - 1);
	}
	return true;
}
/**
* Plan one fold: which messages get summarized, and which are kept verbatim.
*
* The tail is the most recent history that fits `tailBudget`, extended backwards only across
* safe cuts. Nothing is planned when there is no safe boundary to cut at, or when the kept
* side would be empty — a fold that removes the user's current question is not a fold.
*
* @param messages - the request's message list.
* @param tailBudget - token budget the kept side aims to stay within.
* @param estimate - token estimate for a slice of messages.
* @returns the split, or null when this request cannot be folded.
*/
/**
* Messages that a fold must not summarize, because a tool call id inside them is REUSED later.
*
* Real DSH transcripts contain this: an assistant message issues `call_X`, a tool message answers
* it, and much later ANOTHER tool message answers the same id again (measured: 8 of 799 archived
* sessions, ~158 ids each; one id answered twice at index 1 and index 4597). The upstream accepts
* that shape as history, but it is not a well-formed pair, and summarizing the FIRST occurrence
* away leaves the second answering a call that no longer exists — the gateway then refuses the
* whole turn as an orphan tool message (code 11111).
*
* Such a call can never be summarized safely, so it is pinned: the fold keeps it verbatim and
* works around it.
*
* @param messages - the history being folded.
* @returns indexes of messages that must survive every fold.
*/
function pinnedIndexes(messages) {
	const occurrences = /* @__PURE__ */ new Map();
	messages.forEach((message, index) => {
		if (message?.role === "assistant" && Array.isArray(message.content)) {
			for (const block of message.content) if (block?.type === "tool-call" && typeof block.id === "string" && block.id !== "") {
				const list = occurrences.get(block.id) ?? [];
				list.push(index);
				occurrences.set(block.id, list);
			}
		}
		if (message?.role === "tool" && typeof message.toolCallId === "string" && message.toolCallId !== "") {
			const list = occurrences.get(message.toolCallId) ?? [];
			list.push(index);
			occurrences.set(message.toolCallId, list);
		}
	});
	const pinned = /* @__PURE__ */ new Set();
	for (const indexes of occurrences.values()) if (indexes.length > 2) for (const index of indexes) pinned.add(index);
	return pinned;
}
function planFold(messages, tailBudget, target, estimate) {
	if (messages.length < 2) return null;
	if (estimate(messages) <= target) return null;
	let cut = messages.length;
	for (let candidate = messages.length - 1; candidate >= 0; candidate -= 1) {
		if (!isSafeCut(messages, candidate)) continue;
		if (estimate(messages.slice(candidate)) > tailBudget) continue;
		cut = candidate;
		break;
	}
	if (cut <= 0 || cut >= messages.length) return null;
	let safeCut = cut;
	while (safeCut > 0) {
		if (isToolBalanced(messages.slice(safeCut))) break;
		safeCut -= 1;
	}
	if (safeCut <= 0 || safeCut >= messages.length) return null;
	const old = messages.slice(0, safeCut);
	const tail = messages.slice(safeCut);
	if (old.length === 0 || tail.length === 0) return null;
	if (!isToolBalanced(tail)) return null;
	return {
		old,
		tail
	};
}
/**
* Take the oldest chunk of `old` that fits `chunkBudget`, ending on a safe cut.
*
* Returns null when not even the first message can be taken (a single message larger than
* the chunk budget is a structural problem no fold can solve).
*
* @param old - messages still to be summarized.
* @param chunkBudget - token budget one summary may cover.
* @param estimate - token estimate for a slice of messages.
*/
function takeFoldChunk(old, chunkBudget, estimate) {
	if (old.length === 0) return null;
	let start = 0;
	while (start < old.length && isSummaryMessage(old[start])) start += 1;
	if (start >= old.length) return null;
	let take = 0;
	let accumulated = 0;
	for (let index = start; index < old.length; index += 1) {
		if (isSummaryMessage(old[index])) break;
		const cost = estimate([old[index]]);
		if (take > 0 && accumulated + cost > chunkBudget) break;
		accumulated += cost;
		take = index + 1;
		if (accumulated >= chunkBudget) break;
	}
	if (take >= old.length - start) return old.slice(start);
	const below = nearestLegalAtOrBefore(old, start + take);
	if (below !== null) return old.slice(0, below);
	const ceiling = chunkBudget * 2;
	for (let index = take + 1; index < old.length; index += 1) {
		if (!isSafeCut(old, index)) continue;
		const candidate = old.slice(0, index);
		if (estimate(candidate) > ceiling) return null;
		return candidate;
	}
	if (isSafeCut(old, old.length) || old.length === 0) return estimate(old) <= ceiling ? [...old] : null;
	return null;
}
/**
* Which messages the fold can never summarize away, because one of them alone busts the chunk
* budget.
*
* A single message bigger than a whole summary request is structural: no arrangement of
* summaries replaces it. The fold must leave it verbatim and shrink the REST, so a long session
* with one huge tool result still gets rescued instead of refused.
*
* @param old - the part of the history the fold would summarize.
* @param chunkBudget - token budget one summary request may cover.
* @param estimate - token estimate for a slice of messages.
* @returns indexes (into `old`) of messages too large to include in any chunk.
*/
function oversizedIndexes(old, chunkBudget, estimate) {
	const out = [];
	old.forEach((message, index) => {
		if (estimate([message]) > chunkBudget) out.push(index);
	});
	return out;
}
/** The nearest legal cut position at or before `from`, or null when there is none. */
function nearestLegalAtOrBefore(messages, from) {
	for (let index = Math.min(from, messages.length - 1); index > 0; index -= 1) if (isSafeCut(messages, index)) return index;
	return null;
}
/** The marker a summary message carries, so a later fold round can recognise it. */
const SUMMARY_MARK = "[较早对话的摘要";
/** The replacement message that stands in for a summarized span. */
function summaryMessage(text, label = "summary") {
	return {
		role: "user",
		content: [{
			type: "text",
			text: `${SUMMARY_MARK} · ${label}]
${text}`
		}]
	};
}
/** Whether this message is a fold summary rather than real conversation. */
function isSummaryMessage(message) {
	if (message?.role !== "user" || !Array.isArray(message.content)) return false;
	const first = message.content[0];
	return first?.type === "text" && typeof first.text === "string" && first.text.startsWith("[较早对话的摘要");
}
/** The instruction sent WITH one chunk when asking the model to condense it. */
function summarizeInstruction(locale = "zh-CN") {
	return locale === "zh-CN" ? "把上面这段较早的对话压缩成一段结构化摘要，供之后继续工作使用。保留：用户的目标与约束、已确认的结论与决定、已做过的改动（文件名/函数名）、未解决的错误与待办、关键数值与路径。注意上面大部分内容可能是工具返回的源码、日志或文件正文：这些只保留“哪个文件/命令、结论是什么”，不要复述源码或日志原文，不要贴代码块。删掉：寒暄、重复的推理过程、大段原文引用、已被推翻的方案。不要评价，不要补充新内容，只写摘要本身，控制在 1500 字以内。直接输出摘要正文，不要先解释你要怎么做。" : "Condense the earlier conversation above into one structured summary for later work. Keep: the user's goals and constraints, confirmed decisions, changes already made (file/function names), open errors and TODOs, key values and paths. Note that most of the material above is probably TOOL OUTPUT — source code, logs or file bodies. Keep only which file or command it was and what it established; never reproduce source, logs or code blocks. Drop: pleasantries, repeated reasoning, long verbatim quotes, superseded plans. Do not evaluate or add anything new; output only the summary, under 1200 words. Answer directly: do not explain what you are about to do.";
}
/**
* Rebuild a message list after one fold: the summary stands where the span used to be.
*
* @param summary - summary text the model produced.
* @param tail - messages kept verbatim.
*/
function applyFold(summary, tail, label) {
	return [summaryMessage(summary, label), ...tail];
}
//#endregion
export { FOLD_CHUNK_FRACTION, FOLD_MAX_ROUNDS, FOLD_TAIL_FRACTION, FOLD_TARGET_FRACTION, SUMMARY_MARK, applyFold, isSafeCut, isSummaryMessage, isToolBalanced, oversizedIndexes, pinnedIndexes, planFold, summarizeInstruction, summaryMessage, takeFoldChunk };
