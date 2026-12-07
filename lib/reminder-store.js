import { readState, stateDir, writeState } from "./state-store.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
//#region src/reminder-store.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Durable "this conversation has already been reminded" marks (v1.26.6).
*
* WHY. The near-window reminder must fire ONCE per conversation. It was deduped by an
* in-memory Set on the adapter, which is correct for the process and wrong across one: every
* DSH restart forgot which conversations had been reminded, and a long session was nudged
* again on its next message. Measured: same session id, fresh adapter → reminded again.
*
* Scope note, stated rather than hidden: this stores a HASH of the conversation key, never the
* key itself and never any message text. The key is already either the host's session id or a
* fingerprint of the first message, so nothing new is disclosed — but a hash means the file
* cannot be read back into a transcript either.
*
* Failure policy: best effort. A reminder is a courtesy, so an unreadable or unwritable state
* file must never fail a turn; the in-memory Set still bounds repeats within the process.
*
* @module dsh-connect-marvis/reminder-store
*/
/** How many conversations are remembered. Old marks fall off oldest-first. */
const REMINDER_MARKS_MAX = 500;
function emptyState() {
	return {
		version: 1,
		marks: {}
	};
}
/** The file this module owns under the configured state directory. */
function reminderMarksPath(options = {}) {
	return join(options.config?.stateDir || stateDir({
		home: options.home,
		env: options.env
	}), "context-reminders.json");
}
/** One-way mark for a conversation key; the key itself never touches the disk. */
function reminderMarkOf(key) {
	return createHash("sha256").update(key).digest("hex").slice(0, 32);
}
/**
* Create the durable reminder ledger.
*
* @param options - state location; resolved per call so a settings change is picked up.
* @returns a handle with `has` and `mark`, both of which never throw.
*/
function createReminderStore(options) {
	return {
		has(key) {
			try {
				const mark = reminderMarkOf(key);
				return typeof readState(reminderMarksPath(options()), emptyState())?.marks?.[mark] === "number";
			} catch {
				return false;
			}
		},
		mark(key) {
			try {
				const path = reminderMarksPath(options());
				let state;
				try {
					state = readState(path, emptyState());
				} catch {
					state = emptyState();
				}
				const marks = { ...state?.marks ?? {} };
				marks[reminderMarkOf(key)] = Date.now();
				const keys = Object.keys(marks);
				if (keys.length > 500) for (const stale of keys.slice(0, keys.length - 500)) delete marks[stale];
				writeState(path, {
					version: 1,
					marks
				});
			} catch {}
		}
	};
}
//#endregion
export { REMINDER_MARKS_MAX, createReminderStore, reminderMarkOf, reminderMarksPath };
