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
/**
* How many contended attempts are retried without sleeping.
*
* The lock is a file, so a waiter only wins inside the few microseconds between the holder's
* `unlink` and its next `open('wx')`, while a holder cycle is ~13ms. Sleeping before every retry
* therefore samples that window with a 15ms timer and mostly misses it: with two processes and 300
* contested acquisitions the worst wait was 1754-2069ms, which is a starvation bug in its own right
* once the 5s timeout is under load.
*
* Measured (two processes, 150 increments each, same machine):
*   no spin   worst wait 1754ms, total 3839ms
*   spin 20   worst wait  510ms, total 2027ms
*   spin 50   worst wait   25ms, total 1956ms
*   spin 200  worst wait   22ms, total 1923ms
*
* 50 captures the win; beyond that it only burns CPU. After the spin budget the waiter sleeps, so a
* genuinely long-held lock still costs no CPU.
*/
const LOCK_SPIN_ATTEMPTS = 50;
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
function observeLock(lockPath, { now, staleMs, fs }) {
	let stat;
	try {
		const raw = fs.statSync(lockPath);
		stat = {
			ino: Number(raw.ino),
			mtimeMs: Number(raw.mtimeMs)
		};
	} catch (err) {
		if (isRecord(err) && (err.code === "ENOENT" || err.code === "ENOTDIR")) return { verdict: "gone" };
		return { verdict: "unknown" };
	}
	let token;
	let pid;
	try {
		const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8"));
		if (isRecord(parsed) && typeof parsed.token === "string") token = parsed.token;
		if (isRecord(parsed) && typeof parsed.pid === "number") pid = parsed.pid;
	} catch {}
	return {
		verdict: now() - stat.mtimeMs > staleMs ? "stale" : "live",
		stat,
		token,
		pid
	};
}
/**
* Is the process that wrote this lock still running?
*
* "staleMs" alone cannot decide that a lock is abandoned: a critical section can legitimately
* outlive it (fsync on a busy Windows machine, a large usage file, a paused process). Reclaiming
* such a lock hands the section to a second writer while the first is still inside, which is a
* silent lost update: measured 19 of 20 increments when a 35 s section outlived a 30 s deadline.
*
* true when the holder is provably gone (ESRCH), false when it is alive, undefined when the
* answer cannot be determined (a pid now belonging to someone else, a permission error).
*/
function holderIsGone(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return void 0;
	try {
		process.kill(pid, 0);
		return false;
	} catch (err) {
		if (isRecord(err) && err.code === "ESRCH") return true;
		return;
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
	let attempts = 0;
	const token = randomBytes(8).toString("hex");
	for (;;) {
		let fd = null;
		let acquired = false;
		try {
			fd = fs.openSync(lockPath, "wx", 384);
			try {
				const identity = {
					pid: process.pid,
					at: now(),
					token
				};
				fs.writeSync(fd, JSON.stringify(identity));
			} finally {
				fs.closeSync(fd);
				fd = null;
			}
			acquired = true;
		} catch (err) {
			if (isRecord(err) && (err.code === "EEXIST" || err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY")) {
				if (err.code === "EEXIST") {
					const observed = observeLock(lockPath, {
						now,
						staleMs,
						fs
					});
					const holderGone = observed.verdict === "stale" && observed.pid !== void 0 ? holderIsGone(observed.pid) : void 0;
					if (observed.verdict === "stale" && observed.stat && holderGone === true) {
						try {
							const current = fs.statSync(lockPath);
							if (Number(current.ino) === observed.stat.ino && Number(current.mtimeMs) === observed.stat.mtimeMs) fs.unlinkSync(lockPath);
						} catch {}
						if (now() - startedAt > timeoutMs) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
						continue;
					}
					if (observed.verdict === "gone") {
						if (now() - startedAt > timeoutMs) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
						continue;
					}
				}
				if (now() - startedAt > timeoutMs) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
				attempts += 1;
				if (attempts <= LOCK_SPIN_ATTEMPTS) continue;
				await sleep(LOCK_RETRY_MS);
				continue;
			}
			throw err;
		}
		if (acquired) try {
			return await fn();
		} finally {
			let ours = false;
			try {
				const identity = JSON.parse(fs.readFileSync(lockPath, "utf8"));
				ours = isRecord(identity) && identity.token === token;
			} catch {}
			if (ours) try {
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
