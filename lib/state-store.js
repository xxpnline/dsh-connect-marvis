import { CODES, MarvisError } from "./errors.js";
import { isRecord } from "./util.js";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir } from "node:os";
//#region src/state-store.ts
/**
* dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
*
* Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
*/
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
* The deadline is measured on a monotonic clock, never on `Date.now()`.
*
* This is not a style preference. A release-candidate gate run reported a call that passed
* `timeoutMs: 120000` giving up after 7.1 s with MARVIS_STATE_LOCK_TIMEOUT. A 120 s deadline
* cannot expire in 7.1 s of wall clock, so the only mechanism consistent with that report is the
* wall clock itself jumping forward while the call waited (Windows corrects time during NTP sync,
* and this box had been under load for hours). A forward jump also breaks the opposite style of
* caller that measures elapsed time by subtraction, and a backward jump lets a wait run past any
* deadline at all.
*
* So there are two clocks here, on purpose: `now` stays wall clock because the staleness check
* compares it against a file mtime and the lock identity records a human-readable `at`; the
* deadline uses `mono`, which only ever moves forward. Nothing else may use `mono` for timestamps,
* and nothing may compare file mtimes against it.
*/
const monotonicNow = () => performance.now();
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
/**
* The directory the user asked for in the config, when one is in force.
*
* Module-level on purpose: the six identity modules are reached through `stateDir()` from
* dozens of call sites that never see the config object, and threading a parameter through all
* of them would leave the next new file with the same hole. A DSH process serves one profile,
* so there is exactly one answer per process; `resetConfiguredStateDir()` exists for tests.
*/
let configuredStateDir;
/** Install (or clear, with `undefined`) the config's `stateDir` for this process. */
function setConfiguredStateDir(dir) {
	configuredStateDir = typeof dir === "string" && dir.trim() ? dir.trim() : void 0;
}
/** Forget the config override; tests call this between cases. */
function resetConfiguredStateDir() {
	configuredStateDir = void 0;
}
/**
* Resolve the directory that owns the v0.2 state files.
*
* Precedence: `MARVIS_STATE_DIR` (explicit override used by tests/simulation) wins over the
* config's `stateDir`, which wins over `<DSH_HOME>/marvis`; without DSH_HOME we fall back to
* `~/.dsh/marvis`.
*/
function stateDir({ home, env = process.env } = {}) {
	if (env && typeof env.MARVIS_STATE_DIR === "string" && env.MARVIS_STATE_DIR.trim()) return env.MARVIS_STATE_DIR;
	const explicit = typeof home === "string" && home.trim() ? home.trim() : "";
	if (configuredStateDir !== void 0) {
		if (explicit && resolve(explicit) !== resolve(defaultStateRoot())) return join(explicit, "marvis");
		return configuredStateDir;
	}
	if (explicit) return join(explicit, "marvis");
	return join(defaultStateRoot(), "marvis");
}
/** The root a caller gets when it has no opinion: DSH_HOME, else ~/.dsh. */
function defaultStateRoot() {
	return typeof process.env.DSH_HOME === "string" && process.env.DSH_HOME.trim() ? process.env.DSH_HOME : join(homedir(), ".dsh");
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
*
* A root that is a JSON array is refused for the same reason. An array is a non-null object,
* so the first version of this check let `[1,2]` through: the budget gate then read "no
* budget, nothing spent" out of it and opened, and the next write put a fresh state object
* back in its place. One damaged root became a silent reset of the day's accounting. The
* refusal is what makes "the gate fails closed" true at the file boundary rather than only
* at the field boundary.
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
		if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("state root is not a plain object");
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
	const mono = options.mono ?? monotonicNow;
	const sleep = options.sleep ?? defaultSleep;
	const fs = options.fs ?? fsDefault;
	fs.mkdirSync(dirname(lockPath), { recursive: true });
	const deadlineAt = mono() + timeoutMs;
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
					const holderGone = observed.pid !== void 0 ? holderIsGone(observed.pid) : void 0;
					if (observed.stat && holderGone === true) {
						try {
							const current = fs.statSync(lockPath);
							if (Number(current.ino) === observed.stat.ino && Number(current.mtimeMs) === observed.stat.mtimeMs) fs.unlinkSync(lockPath);
						} catch {}
						if (mono() > deadlineAt) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
						continue;
					}
					if (observed.verdict === "gone") {
						if (mono() > deadlineAt) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
						continue;
					}
				}
				if (mono() > deadlineAt) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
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
/**
* The blocking twin of `withStateLock`, for callers that cannot await.
*
* Most of the state layer is async because the caller is async anyway. Two writers are not:
* the vault (`cloud-accounts.ts`) and the bench table (`cloud-pool.ts`) are called from
* synchronous paths — a rotate decision inside a stream, a console read — where threading a
* promise would push `await` out through the router for no behavioural gain. They used to each
* grow their own copy of an O_EXCL lock, which is the kind of duplication that drifts.
*
* Same primitive, same reasoning: `open(path, 'wx')` is atomic on both NTFS and POSIX, the
* rename-aside reclaim is what stops two waiters from deleting the lock each other just made,
* and the deadline is measured on `Date.now()` here because a blocking loop cannot sample a
* monotonic clock while it is blocked.
*
* `run` must not throw across an await: there is none. A throwing body still releases the lock.
*/
function withStateLockSync(lockPath, run, options = {}) {
	const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
	const pollMs = options.pollMs ?? 10;
	fsDefault.mkdirSync(dirname(lockPath), { recursive: true });
	const deadline = Date.now() + timeoutMs;
	const token = randomBytes(8).toString("hex");
	for (;;) {
		let fd = null;
		try {
			fd = fsDefault.openSync(lockPath, "wx", 384);
			try {
				fsDefault.writeSync(fd, JSON.stringify({
					pid: process.pid,
					at: Date.now(),
					token
				}));
			} finally {
				fsDefault.closeSync(fd);
				fd = null;
			}
			break;
		} catch (err) {
			const code = isRecord(err) ? err.code : void 0;
			if (!(code === "EEXIST" || code === "EPERM" || code === "EACCES" || code === "EBUSY")) throw err;
			if (code === "EEXIST" && reclaimLock(lockPath)) continue;
			if (Date.now() > deadline) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath });
			blockingSleep(pollMs);
		}
	}
	try {
		return run();
	} finally {
		let ours = false;
		try {
			const identity = JSON.parse(fsDefault.readFileSync(lockPath, "utf8"));
			ours = isRecord(identity) && identity.token === token;
		} catch {}
		if (ours) try {
			fsDefault.unlinkSync(lockPath);
		} catch {}
	}
}
/**
* Rename-aside reclaim: only one waiter can move that exact file, so none deletes a fresh lock.
*
* v1.24.30 (R42): the proof is liveness, not age. An old mtime with a live holder was already
* rejected (that rule stands: a slow writer keeps its lock), but requiring *both* had a cost the
* 5 s waiter budget could not absorb — after a kill, every writer in the surviving processes threw
* `MARVIS_STATE_LOCK_TIMEOUT` until the 30 s window elapsed, so a turn could be refused and a
* renewal could be dropped. A pid that answers ESRCH is proof the creator is gone, and a reused
* pid answers "alive" instead, so age adds nothing to the decision.
*
* A lock whose body cannot be read, or carries no pid, is never reclaimed: it cannot be proven
* abandoned, and the cost of guessing is two writers on the same state file.
*/
/**
* Reclaim a lock file whose holder is provably gone.
*
* v1.24.31: this is the **only** reclaim implementation. `cloud-accounts.ts` used to carry a
* byte-for-byte copy of it, which is exactly how R42 shipped a rule to two of three call sites
* and left the third waiting twenty seconds. The vault now imports this function.
*
* "Provably gone" means the body names a pid and `process.kill(pid, 0)` answers ESRCH. A live
* pid is never reclaimed, however old the file is: age proves nothing in that direction (a
* reused pid answers alive, so the lock would be kept anyway), and both waiters give up long
* before the age thresholds used to be satisfied. A body that cannot be read leaves the holder
* unproven, so the lock stays.
*
* @returns true when the lock was moved aside (the caller should retry its open).
*/
function reclaimLock(lockPath) {
	let pid;
	try {
		const parsed = JSON.parse(fsDefault.readFileSync(lockPath, "utf8"));
		if (isRecord(parsed) && typeof parsed.pid === "number") pid = parsed.pid;
	} catch (err) {
		if (isRecord(err) && (err.code === "ENOENT" || err.code === "ENOTDIR")) return true;
	}
	if (pid === void 0 || pid === process.pid || holderIsGone(pid) !== true) return false;
	const aside = `${lockPath}.stale-${randomBytes(4).toString("hex")}`;
	try {
		fsDefault.renameSync(lockPath, aside);
		fsDefault.unlinkSync(aside);
		return true;
	} catch {
		return false;
	}
}
/** Block the thread. `Atomics.wait` on a throwaway buffer is the only portable way in Node. */
function blockingSleep(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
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
export { STATE_DEFAULTS, readState, reclaimLock, resetConfiguredStateDir, setConfiguredStateDir, stateDir, updateState, withStateLock, withStateLockSync, writeState };
