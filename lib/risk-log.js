import { isRecord } from "./util.js";
import { readState, stateDir, updateState } from "./state-store.js";
import { join } from "node:path";
//#region src/risk-log.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Durable risk-control history (v1.24).
*
* v1.21 added a *process-local* cooldown (`cloud-guard.ts`) with no disk state on purpose: a
* persisted "you are blocked" outlives the block, and the endpoint's window is measured in
* hours, so a stale flag would keep the plugin quiet long after the endpoint was happy again.
*
* That decision left a gap the user hit directly: after a 5-hour-35-minute block the console
* showed a clean green tick with no trace of the outage, so "it works now" and "it never broke"
* looked identical. v1.24 keeps the cooldown in memory and persists only the *history* — when
* the first refusal came, when the last one came, and when a success closed the window.
*
* The read side is advisory: a damaged file is treated as "no history", never as a block.
*/
/** Once a window is this old, it stops being news and the console drops the line. */
const RISK_HISTORY_WINDOW_MS = 10080 * 60 * 1e3;
function emptyRiskLog() {
	return {
		version: 1,
		window: null,
		updatedAt: 0
	};
}
function positive(value) {
	const num = Number(value);
	return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}
/** Read a persisted log, tolerating absent or damaged files. */
function normalizeRiskLog(raw) {
	const source = isRecord(raw) ? raw : {};
	const window = isRecord(source.window) ? {
		startedAt: positive(source.window.startedAt),
		lastAt: positive(source.window.lastAt),
		endedAt: positive(source.window.endedAt),
		count: positive(source.window.count)
	} : null;
	return {
		version: 1,
		window: window !== null && window.startedAt > 0 ? window : null,
		updatedAt: positive(source.updatedAt)
	};
}
/** Record one refusal. Extends an open window; starts a new one after a closed window. */
function openRiskWindow(state, now) {
	const current = normalizeRiskLog(state);
	return {
		version: 1,
		window: current.window !== null && current.window.endedAt === 0 ? {
			...current.window,
			lastAt: now,
			count: current.window.count + 1
		} : {
			startedAt: now,
			lastAt: now,
			endedAt: 0,
			count: 1
		},
		updatedAt: now
	};
}
/**
* Record one success.
*
* Only closes a window that is still open; a success with no open window writes nothing, so a
* healthy machine does not churn the file on every turn.
*/
function closeRiskWindow(state, now) {
	const current = normalizeRiskLog(state);
	if (current.window === null || current.window.endedAt !== 0) return null;
	return {
		version: 1,
		window: {
			...current.window,
			endedAt: now
		},
		updatedAt: now
	};
}
/** Reduce a window to the few numbers the console renders. */
function riskWindowView(state, now) {
	const current = normalizeRiskLog(state);
	if (current.window === null) return null;
	const window = current.window;
	const open = window.endedAt === 0;
	const until = open ? now : window.endedAt;
	return {
		minutes: Math.max(1, Math.round((until - window.startedAt) / 6e4)),
		open,
		startedAt: window.startedAt,
		endedAt: window.endedAt,
		count: window.count
	};
}
/** Whether a window is recent enough to be worth showing. */
function riskWindowFresh(state, now) {
	const current = normalizeRiskLog(state);
	if (current.window === null) return false;
	return now - (current.window.endedAt === 0 ? now : current.window.endedAt) <= RISK_HISTORY_WINDOW_MS;
}
/**
* The view the console should render, or null when the record is too old to be a finding.
*
* v1.24.7. `riskWindowFresh` answered the freshness question but nothing asked it, so a window
* from any date in the past rendered as "上次风控". Splitting the two questions was the mistake:
* "is this still worth reporting" and "what should be reported" have exactly one right answer
* between them, and it belongs in one function.
*
* An OPEN window is always reported regardless of age — it is happening now, and a machine
* blocked for weeks is the last thing that should read as "nothing to report".
*/
function freshRiskWindow(state, now) {
	if (!riskWindowFresh(state, now)) return null;
	return riskWindowView(state, now);
}
/** Where the history lives. */
function riskLogPath(options = {}) {
	return join(stateDir({
		home: options.home,
		env: options.env
	}), "risk-log.json");
}
/** Read the log; a damaged file reads as "no history". */
function readRiskLog(options = {}) {
	const path = riskLogPath(options);
	try {
		return normalizeRiskLog(readState(path, emptyRiskLog()));
	} catch {
		return emptyRiskLog();
	}
}
/**
* Append a refusal to the log.
*
* Never throws: a read-only state directory must not turn a risk block into a second, unrelated
* failure on top of it. The caller is already producing an error the user can act on.
*/
async function noteRiskInLog(options = {}) {
	const now = options.now ?? Date.now();
	const path = riskLogPath(options);
	try {
		let produced = emptyRiskLog();
		await updateState(path, emptyRiskLog(), (current) => {
			produced = openRiskWindow(current, now);
			return produced;
		});
		return produced;
	} catch {
		return emptyRiskLog();
	}
}
/**
* Close the window on the first success after a block.
*
* Returns the closed state, or null when there was nothing to close. Never throws, for the same
* reason as `noteRiskInLog`.
*
* Reads before writing: a healthy machine calls this after every single cloud answer, and
* `updateState` always writes — a no-op turn must not rewrite the file (the disk is a shared
* resource, and this route runs several times a minute during an agent loop).
*/
async function noteRiskRecovered(options = {}) {
	const now = options.now ?? Date.now();
	const path = riskLogPath(options);
	const current = readRiskLog(options);
	if (current.window === null || current.window.endedAt !== 0) return null;
	try {
		let closed = null;
		await updateState(path, emptyRiskLog(), (stored) => {
			const next = closeRiskWindow(stored, now);
			if (next === null) return normalizeRiskLog(stored);
			closed = next;
			return next;
		});
		return closed;
	} catch {
		return null;
	}
}
//#endregion
export { RISK_HISTORY_WINDOW_MS, closeRiskWindow, emptyRiskLog, freshRiskWindow, normalizeRiskLog, noteRiskInLog, noteRiskRecovered, openRiskWindow, readRiskLog, riskLogPath, riskWindowFresh, riskWindowView };
