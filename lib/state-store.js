import { CODES, MarvisError } from "./errors.js";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
//#region src/state-store.ts
/**
* Cross-process state store for the v0.2 features (limiter / accounts / usage / budget).
*
* Everything lives under `stateDir()` and is JSON. Writes are atomic (same-directory
* temp file with mode 0600, fsync, then rename) and mutations are serialized by an
* exclusive lock file (`open(..., 'wx')`). The clock, sleep, and `node:fs` surface are
* injectable so the unit tests can drive every branch without touching wall time.
*/
const fsDefault = {
	chmodSync,
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeSync
};
const LOCK_RETRY_MS = 50;
const LOCK_STALE_MS = 3e4;
const LOCK_TIMEOUT_MS = 5e3;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function isRecord(value) {
	return Boolean(value) && typeof value === "object";
}
/**
* Resolve the directory that owns the v0.2 state files.
*
* Precedence: `MARVIS_STATE_DIR` (explicit override used by tests/simulation) wins over
* `<DSH_HOME>/marvis`; without DSH_HOME we fall back to `~/.dsh/marvis`.
*/
function stateDir({ home = process.env.DSH_HOME, env = process.env } = {}) {
	if (env && typeof env.MARVIS_STATE_DIR === "string" && env.MARVIS_STATE_DIR.trim()) return env.MARVIS_STATE_DIR;
	return join(typeof home === "string" && home.trim() ? home : join(homedir(), ".dsh"), "marvis");
}
function cloneFallback(fallback) {
	if (fallback === void 0 || fallback === null) return fallback;
	return JSON.parse(JSON.stringify(fallback));
}
/**
* Read one JSON state file.
*
* A missing file is not an error (the caller gets a fresh copy of `fallback`); a file
* that exists but is not valid JSON throws `MARVIS_STATE_CORRUPT`, which callers such
* as the budget gate treat as fail-closed.
*/
function readState(file, fallback, options = {}) {
	const fs = options.fs ?? fsDefault;
	if (!fs.existsSync(file)) return cloneFallback(fallback);
	let text;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (err) {
		throw new MarvisError(CODES.STATE_CORRUPT, {
			detail: file,
			cause: err
		});
	}
	try {
		const value = JSON.parse(text);
		if (value === null || typeof value !== "object") throw new Error("state root is not an object");
		return value;
	} catch (err) {
		throw new MarvisError(CODES.STATE_CORRUPT, {
			detail: file,
			cause: err
		});
	}
}
/** Atomically write one JSON state file. */
function writeState(file, value, options = {}) {
	const fs = options.fs ?? fsDefault;
	const mode = options.mode ?? 384;
	fs.mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	let fd = null;
	try {
		fd = fs.openSync(tmp, "wx", mode);
		fs.writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmp, file);
	} catch (err) {
		if (fd !== null) try {
			fs.closeSync(fd);
		} catch {}
		try {
			fs.unlinkSync(tmp);
		} catch {}
		throw err;
	}
	let modeBestEffort = process.platform === "win32";
	try {
		fs.chmodSync(file, mode);
	} catch {
		modeBestEffort = true;
	}
	return {
		path: file,
		mode,
		modeBestEffort
	};
}
/**
* Why a lock could not be stat'ed, and whether that means it is stale.
*
* Returns a tri-state on purpose. The old version returned `true` for every stat failure —
* "vanished between EEXIST and stat: treat as stale so the retry can win" — which is right for
* ENOENT and catastrophic for a sharing violation. On Windows, `statSync` on a lock another
* process is unlinking can fail with EPERM; the lock is alive and owned, but the caller believes
* it is stale, unlinks it, and a second process enters the critical section while the first is
* still inside. S01 caught the consequence: 120 increments, counter said 99.
*
*   'stale'   — the lock really is old (or provably gone): safe to reclaim.
*   'live'    — the lock exists and is not old: wait.
*   'unknown' — it exists but we cannot tell how old it is: do NOT reclaim. Reclaiming on a guess
*               is how you get two writers; waiting costs at most the lock timeout.
*/
function lockStaleness(lockPath, { now, staleMs, fs }) {
	try {
		const stat = fs.statSync(lockPath);
		return now() - stat.mtimeMs > staleMs ? "stale" : "live";
	} catch (err) {
		if (isRecord(err) && (err.code === "ENOENT" || err.code === "ENOTDIR")) return "stale";
		return "unknown";
	}
}
/**
* Run `fn` while holding an exclusive lock file.
*
* The lock contains `{pid, at}` for diagnostics only; correctness comes from `wx`
* (O_EXCL) creation. A lock older than `staleMs` is reclaimed so a crashed process
* cannot wedge the plugin forever.
*/
async function withStateLock(lockPath, fn, options = {}) {
	const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
	const staleMs = options.staleMs ?? LOCK_STALE_MS;
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? defaultSleep;
	const fs = options.fs ?? fsDefault;
	fs.mkdirSync(dirname(lockPath), { recursive: true });
	const startedAt = now();
	for (;;) {
		let fd = null;
		let acquired = false;
		try {
			fd = fs.openSync(lockPath, "wx", 384);
			try {
				fs.writeSync(fd, JSON.stringify({
					pid: process.pid,
					at: now()
				}));
			} finally {
				fs.closeSync(fd);
				fd = null;
			}
			acquired = true;
		} catch (err) {
			if (isRecord(err) && (err.code === "EEXIST" || err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY")) {
				if ((err.code === "EEXIST" ? lockStaleness(lockPath, {
					now,
					staleMs,
					fs
				}) : "live") === "stale") {
					try {
						fs.unlinkSync(lockPath);
					} catch {}
					continue;
				}
				if (now() - startedAt > timeoutMs) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
				await sleep(LOCK_RETRY_MS);
				continue;
			}
			throw err;
		}
		if (acquired) try {
			return await fn();
		} finally {
			try {
				fs.unlinkSync(lockPath);
			} catch {}
		}
	}
}
/** Read-modify-write one state file under its lock. */
async function updateState(file, fallback, mutate, options = {}) {
	return withStateLock(options.lockPath ?? `${file}.lock`, async () => {
		const next = await mutate(readState(file, fallback, { fs: options.fs }));
		writeState(file, next, {
			mode: options.mode,
			fs: options.fs
		});
		return next;
	}, options);
}
const STATE_DEFAULTS = Object.freeze({
	limiter: Object.freeze({
		version: 1,
		updatedAt: 0,
		accounts: {}
	}),
	accounts: Object.freeze({
		version: 1,
		updatedAt: 0,
		activeId: "acc_default",
		accounts: {}
	}),
	usage: Object.freeze({
		version: 1,
		updatedAt: 0,
		days: {},
		lastWallet: null,
		walletBaseline: null,
		budget: {
			date: "",
			usedTokens: 0
		}
	})
});
//#endregion
export { STATE_DEFAULTS, readState, stateDir, updateState, withStateLock, writeState };
