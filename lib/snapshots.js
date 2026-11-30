import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { readState, stateDir, withStateLock, writeState } from "./state-store.js";
import { dayKey } from "./usage.js";
import { join } from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
//#region src/snapshots.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
/**
* Daily balance snapshots (`snapshots.json`).
*
* One point per local day, written at most once: the UI polls `/summary` and must not
* rewrite the same day's row on every refresh. Reads never create the file — the
* `daily/*.json` migration is read-only (PLAN `:356`).
*
* Migrated verbatim from lib/snapshots.js — behavior unchanged, types added.
*/
const SNAPSHOTS_FILE = "snapshots.json";
function snapshotsPath({ home, config, env = process.env } = {}) {
	return join(config?.stateDir || stateDir({
		home,
		env
	}), SNAPSHOTS_FILE);
}
function emptySnapshots() {
	return {
		version: 1,
		updatedAt: 0,
		days: {}
	};
}
/**
* Read `snapshots.json`, refusing a day table that is present and the wrong shape.
*
* A missing `days` is an older or empty file and becomes `{}`. A `days` that is present and wrong
* is not the same thing: `recordSnapshot` writes this file whole, so reading it as "no snapshots"
* would replace whatever it still holds on the next write. Readers therefore throw, and the write
* that would have happened does not happen.
*/
function readSnapshots(file) {
	const state = readState(file, emptySnapshots());
	const days = state.days;
	if (days === void 0) return {
		...state,
		days: {}
	};
	if (!days || typeof days !== "object" || Array.isArray(days)) throw new MarvisError(CODES.STATE_CORRUPT, { detail: "snapshots.json: days is not an object" });
	return state;
}
function toPoint(point, date) {
	const p = isRecord(point) ? point : void 0;
	const avail = Number(p?.avail) || 0;
	const total = Number(p?.total) || 0;
	return {
		date,
		avail,
		total,
		used: Number(p?.used) || 0,
		frozen: Number(p?.frozen) || 0,
		remainingPct: total > 0 ? Math.round(avail / total * 100 * 100) / 100 : null,
		createdAt: p?.createdAt ?? null
	};
}
/** Read-only migration from `daily/*.json`; never writes `snapshots.json`. */
function readDailyPoints({ home, config, env, start, end }) {
	const dir = join(config?.stateDir || stateDir({
		home,
		env
	}), "daily");
	if (!existsSync(dir)) return [];
	const points = [];
	for (const name of readdirSync(dir)) {
		const match = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
		if (!match) continue;
		const date = match[1];
		if (date < start || date > end) continue;
		try {
			const raw = JSON.parse(readFileSync(join(dir, name), "utf8"));
			const r = isRecord(raw) ? raw : void 0;
			if (r?.date && r.date !== date) continue;
			const wallet = r?.wallet;
			points.push(toPoint({
				...isRecord(wallet) ? wallet : {},
				createdAt: r?.generatedAt ?? null
			}, date));
		} catch {}
	}
	return points;
}
/**
* Points inside the window, oldest first. No zero-filled days: the caller decides how
* to render gaps (PLAN `:356`).
*/
function readSnapshotPoints({ home, config, env = process.env, days = 7, now = Date.now() } = {}) {
	const span = Math.max(1, Math.min(30, Math.floor(Number(days) || 7)));
	const end = dayKey(now);
	const start = (/* @__PURE__ */ new Date(Date.parse(`${end}T00:00:00.000Z`) - (span - 1) * 864e5)).toISOString().slice(0, 10);
	const file = snapshotsPath({
		home,
		config,
		env
	});
	if (!existsSync(file)) {
		const points = readDailyPoints({
			home,
			config,
			env,
			start,
			end
		}).sort((a, b) => a.date < b.date ? -1 : 1);
		return {
			points,
			source: points.length ? "daily-migration" : "none"
		};
	}
	const state = readSnapshots(file);
	const points = Object.entries(state.days).filter(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= start && date <= end).map(([date, point]) => toPoint(point, date)).sort((a, b) => a.date < b.date ? -1 : 1);
	return {
		points,
		source: points.length ? "snapshots" : "none"
	};
}
/**
* Record today's point exactly once. Same-day calls are a no-op (file mtime unchanged).
*/
async function recordSnapshot({ home, config, env = process.env, wallet, now = Date.now() } = {}) {
	const file = snapshotsPath({
		home,
		config,
		env
	});
	const date = dayKey(now);
	const point = toPoint(wallet, date);
	return withStateLock(`${file}.lock`, async () => {
		if (existsSync(file)) {
			const state = readSnapshots(file);
			const existing = state.days[date];
			if (existing) return {
				created: false,
				point: existing,
				path: file
			};
			state.days[date] = {
				...point,
				createdAt: new Date(now).toISOString()
			};
			state.updatedAt = now;
			writeState(file, state);
			return {
				created: true,
				point: state.days[date],
				path: file
			};
		}
		const state = emptySnapshots();
		state.days[date] = {
			...point,
			createdAt: new Date(now).toISOString()
		};
		state.updatedAt = now;
		writeState(file, state);
		return {
			created: true,
			point: state.days[date],
			path: file
		};
	});
}
//#endregion
export { SNAPSHOTS_FILE, emptySnapshots, readSnapshotPoints, readSnapshots, recordSnapshot, snapshotsPath };
