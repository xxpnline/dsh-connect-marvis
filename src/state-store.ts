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

import {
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
  writeSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { CODES, MarvisError } from './errors.js'
import { isRecord } from './util.js'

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
  writeSync,
}

/**
 * Minimal structural surface of `node:fs` actually consumed by this module.
 * Every member has the same runtime shape as its `node:fs` counterpart, so the
 * test spies (which implement only these methods) remain assignable.
 */
interface FsLike {
  chmodSync(path: string, mode: number): void
  closeSync(fd: number): void
  existsSync(path: string): boolean
  fsyncSync(fd: number): void
  mkdirSync(path: string, options: { recursive: boolean }): void
  openSync(path: string, flags: string, mode?: number): number
  readFileSync(path: string, encoding: BufferEncoding): string
  renameSync(oldPath: string, newPath: string): void
  statSync(path: string): { mtimeMs: number; ino: number }
  unlinkSync(path: string): void
  writeSync(fd: number, data: string): number
}

const LOCK_RETRY_MS = 50
const LOCK_STALE_MS = 30000
const LOCK_TIMEOUT_MS = 5000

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
const monotonicNow = (): number => performance.now()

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
const LOCK_SPIN_ATTEMPTS = 50

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface StateDirOptions {
  home?: string
  env?: Record<string, string | undefined>
}

/**
 * The directory the user asked for in the config, when one is in force.
 *
 * Module-level on purpose: the six identity modules are reached through `stateDir()` from
 * dozens of call sites that never see the config object, and threading a parameter through all
 * of them would leave the next new file with the same hole. A DSH process serves one profile,
 * so there is exactly one answer per process; `resetConfiguredStateDir()` exists for tests.
 */
let configuredStateDir: string | undefined

/** Install (or clear, with `undefined`) the config's `stateDir` for this process. */
export function setConfiguredStateDir(dir: unknown): void {
  configuredStateDir = typeof dir === 'string' && dir.trim() ? dir.trim() : undefined
}

/** Forget the config override; tests call this between cases. */
export function resetConfiguredStateDir(): void {
  configuredStateDir = undefined
}

/**
 * Resolve the directory that owns the v0.2 state files.
 *
 * Precedence: `MARVIS_STATE_DIR` (explicit override used by tests/simulation) wins over the
 * config's `stateDir`, which wins over `<DSH_HOME>/marvis`; without DSH_HOME we fall back to
 * `~/.dsh/marvis`.
 */
export function stateDir({ home, env = process.env }: StateDirOptions = {}): string {
  if (env && typeof env.MARVIS_STATE_DIR === 'string' && env.MARVIS_STATE_DIR.trim()) {
    return env.MARVIS_STATE_DIR
  }
  // v1.20.2 (audit-docs F1): the configured directory used to lose to *any* explicit `home`,
  // and every plugin caller passes one (`dshHome()` is never empty). So `config.stateDir`
  // moved the usage/budget/limiter files and nothing else: the vault, the pool policy, the
  // activity log and the model catalogue stayed in the old spot, silently.
  //
  // Precedence now: MARVIS_STATE_DIR > config.stateDir > a caller-supplied root > DSH_HOME.
  // A caller that deliberately scopes *another* profile still keeps its say — that is what the
  // tests and any "read that other install" path rely on.
  const explicit = typeof home === 'string' && home.trim() ? home.trim() : ''
  if (configuredStateDir !== undefined) {
    if (explicit && resolve(explicit) !== resolve(defaultStateRoot())) return join(explicit, 'marvis')
    return configuredStateDir
  }
  if (explicit) return join(explicit, 'marvis')
  return join(defaultStateRoot(), 'marvis')
}

/** The root a caller gets when it has no opinion: DSH_HOME, else ~/.dsh. */
function defaultStateRoot(): string {
  return typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
}

function cloneFallback<T>(fallback: T): T {
  if (fallback === undefined || fallback === null) return fallback
  return JSON.parse(JSON.stringify(fallback)) as T
}

interface ReadWriteOptions {
  fs?: FsLike
}

interface WriteOptions extends ReadWriteOptions {
  mode?: number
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
export function readState<T>(file: string, fallback: T, options: ReadWriteOptions = {}): T {
  const fs = options.fs ?? fsDefault
  if (!fs.existsSync(file)) return cloneFallback(fallback)
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: file, cause: err })
  }
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('state root is not a plain object')
    return value as T
  } catch (err) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: file, cause: err })
  }
}

interface WriteStateResult {
  path: string
  mode: number
  modeBestEffort: boolean
}

/** Atomically write one JSON state file. */
export function writeState(file: string, value: unknown, options: WriteOptions = {}): WriteStateResult {
  const fs = options.fs ?? fsDefault
  const mode = options.mode ?? 0o600
  fs.mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  let fd: number | null = null
  try {
    fd = fs.openSync(tmp, 'wx', mode)
    fs.writeSync(fd, `${JSON.stringify(value, null, 2)}\n`)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, file)
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        /* best effort */
      }
    }
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* best effort */
    }
    throw err
  }
  let modeBestEffort = process.platform === 'win32'
  try {
    fs.chmodSync(file, mode)
  } catch {
    modeBestEffort = true
  }
  return { path: file, mode, modeBestEffort }
}

interface LockIsStaleDeps {
  now: () => number
  staleMs: number
  fs: FsLike
}

/**
 * What the lock file looks like right now, and whether that means it can be reclaimed.
 *
 * Returns a four-way verdict on purpose. The original returned `true` for every stat failure —
 * "vanished between EEXIST and stat: treat as stale so the retry can win" — which collapsed two
 * very different situations into one action (`unlink`), and that action is what broke S01.
 *
 *   'stale'   — the lock exists AND is old: safe to reclaim, after proving it is still that file.
 *   'live'    — the lock exists and is not old: wait.
 *   'gone'    — the lock provably is not there: somebody released it between `open('wx')` and the
 *               stat. Just retry the open — do NOT unlink, because a third process may already
 *               have created a fresh lock at that path. Unlinking on 'gone' is how a live lock gets
 *               deleted and two writers end up inside the critical section at once.
 *   'unknown' — it exists but we cannot tell how old it is: do NOT reclaim. Reclaiming on a guess
 *               is how you get two writers; waiting costs at most the lock timeout.
 */
type LockVerdict = 'stale' | 'live' | 'gone' | 'unknown'

/**
 * The identity a lock holder writes into its own lock file.
 *
 * Without it, releasing a lock is "unlink(lockPath)", which deletes whatever happens to be at
 * that path, including a lock another process created after reclaiming ours as stale. That is a
 * lost update with no error and no warning: a third writer walks straight into a critical
 * section the second one still occupies. Measured here as 18 of 20 concurrent increments.
 *
 * "token" is random per acquisition, so identity is exact rather than "same pid, same mtime".
 */
interface LockIdentity {
  pid: number
  at: number
  token: string
}

interface LockObservation {
  verdict: LockVerdict
  /** Present for 'stale' and 'live': the identity of the file the verdict was derived from. */
  stat?: { ino: number; mtimeMs: number }
  /** The holder token written inside the file, when it could be read. */
  token?: string
  /** The pid the holder wrote into the file, when it could be read. */
  pid?: number
}

function observeLock(lockPath: string, { now, staleMs, fs }: LockIsStaleDeps): LockObservation {
  let stat: { ino: number; mtimeMs: number }
  try {
    const raw = fs.statSync(lockPath)
    stat = { ino: Number(raw.ino), mtimeMs: Number(raw.mtimeMs) }
  } catch (err) {
    // Provably absent: the holder finished between EEXIST and stat.
    if (isRecord(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return { verdict: 'gone' }
    // Present but unreadable (EPERM/EACCES/EBUSY), or an error we cannot interpret: it is being
    // touched by a live holder. Guessing "stale" here is what let two writers in.
    return { verdict: 'unknown' }
  }
  let token: string | undefined
  let pid: number | undefined
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
    if (isRecord(parsed) && typeof parsed.token === 'string') token = parsed.token
    if (isRecord(parsed) && typeof parsed.pid === 'number') pid = parsed.pid
  } catch {
    // A lock written by an older build has no token; that only makes the reclaim path stricter.
  }
  return { verdict: now() - stat.mtimeMs > staleMs ? 'stale' : 'live', stat, token, pid }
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
function holderIsGone(pid: number): boolean | undefined {
  if (!Number.isInteger(pid) || pid <= 0) return undefined
  try {
    process.kill(pid, 0)
    return false
  } catch (err) {
    if (isRecord(err) && err.code === 'ESRCH') return true
    return undefined
  }
}

interface LockOptions extends ReadWriteOptions {
  timeoutMs?: number
  staleMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Monotonic milliseconds; defaults to `performance.now()`. Injected only by tests. */
  mono?: () => number
}

/**
 * Run `fn` while holding an exclusive lock file.
 *
 * The lock contains `{pid, at}` for diagnostics only; correctness comes from `wx`
 * (O_EXCL) creation. A lock older than `staleMs` is reclaimed so a crashed process
 * cannot wedge the plugin forever.
 */
export async function withStateLock<T>(lockPath: string, fn: () => T | Promise<T>, options: LockOptions = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS
  const staleMs = options.staleMs ?? LOCK_STALE_MS
  const now = options.now ?? Date.now
  const mono = options.mono ?? monotonicNow
  const sleep = options.sleep ?? defaultSleep
  const fs = options.fs ?? fsDefault
  fs.mkdirSync(dirname(lockPath), { recursive: true })
  // Computed once, from the monotonic clock: see the JSDoc on monotonicNow for why this is not
  // `now() + timeoutMs`, and why `startedAt` no longer exists at all.
  const deadlineAt = mono() + timeoutMs
  let attempts = 0
  // This acquisition owns the lock only if the file at that path still carries this token. The
  // release path below compares it before unlinking; without that comparison A finishing can
  // delete the lock B created after reclaiming A as stale, and C then enters alongside B.
  const token = randomBytes(8).toString('hex')
  for (;;) {
    let fd: number | null = null
    let acquired = false
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600)
      try {
        const identity: LockIdentity = { pid: process.pid, at: now(), token }
        fs.writeSync(fd, JSON.stringify(identity))
      } finally {
        fs.closeSync(fd)
        fd = null
      }
      acquired = true
    } catch (err) {
      // Contention has two shapes on Windows.
      //
      // `EEXIST` is the ordinary one: the lock file is there. Reclaim it if it is stale, otherwise
      // wait for the holder to finish.
      //
      // `EPERM` / `EACCES` / `EBUSY` is the one that used to crash. While one process is unlinking a
      // lock it just released, the directory entry can still exist for a moment, so O_EXCL correctly
      // refuses — but the surfaced reason is a sharing violation, not "already exists". Measured here
      // with four processes racing open('wx')+unlink: 165 EPERM in 9,944 contended opens. The old
      // code only recognised EEXIST, so those opens threw a raw EPERM out of `withStateLock` and the
      // caller saw a spurious failure instead of a retry.
      //
      // These codes must NOT take the reclaim path: the lock is being released right now and is not
      // stale, so unlinking it would delete a lock the departing holder is still responsible for.
      // They wait and retry, which is exactly right because the holder is on its way out.
      const contended =
        isRecord(err) && (err.code === 'EEXIST' || err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')
      if (contended) {
        // Only an EEXIST open tells us there is a file to reason about. A sharing violation means
        // the holder is mid-unlink: the lock is not stale, it is leaving. Wait for it.
        if (err.code === 'EEXIST') {
          const observed = observeLock(lockPath, { now, staleMs, fs })
          // v1.24.30 (R42): a pid that answers ESRCH is proof on its own.
          //
          // The stale-mtime test used to be a precondition, which made the 30 s window a *floor*
          // on recovery: every waiter gives up after 5 s, so a lock left by a killed process
          // rejected every write for the following 25 s even though its owner was provably gone.
          // Age cannot add to that proof — a reused pid answers "alive" and keeps the lock either
          // way — so it is no longer required. An unreadable or pid-less lock is still waited out:
          // it cannot be proven abandoned, and guessing is what let two writers in.
          const holderGone = observed.pid !== undefined ? holderIsGone(observed.pid) : undefined
          if (observed.stat && holderGone === true) {
            // Reclaim, but only if the file is still the one that was judged stale. Between the
            // stat and the unlink another process may have reclaimed it and created a fresh lock;
            // deleting that one would put two writers inside the critical section.
            try {
              const current = fs.statSync(lockPath)
              if (Number(current.ino) === observed.stat.ino && Number(current.mtimeMs) === observed.stat.mtimeMs) {
                fs.unlinkSync(lockPath)
              }
            } catch {
              /* another process won the reclaim race, or the file is already gone */
            }
            // A lock that keeps being judged stale and keeps changing identity would spin here
            // forever without ever reaching the wait branch below, so the deadline is enforced on
            // this path too.
            if (mono() > deadlineAt) {
              throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
            }
            continue
          }
          // 'gone': the lock was released between the failed open and the stat. Retrying the open is
          // the whole fix — do NOT unlink here. Unlinking on 'gone' can delete a fresh lock that a
          // third process created in the meantime, and two writers then share the section. This was
          // the residual hole after the tri-state fix: S01 still lost updates (92 of 100).
          if (observed.verdict === 'gone') {
            // Under heavy contention "exists at open, gone at stat" can repeat indefinitely. The
            // retry is free, but it is still a loop, so it gets the same deadline as the rest.
            if (mono() > deadlineAt) {
              throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
            }
            continue
          }
        }
        // 'live' and 'unknown' both wait. 'unknown' is the important one: the lock exists and we
        // could not read its age, so reclaiming would be a guess — and the guess used to be
        // made here let two processes into the critical section at once.
        if (mono() > deadlineAt) {
          throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
        }
        attempts += 1
        // Spin through the first few retries before paying for a timer: the holder's window between
        // unlink and the next open is microseconds wide, so sleeping on every retry samples it and
        // mostly misses. See LOCK_SPIN_ATTEMPTS for the measurements this budget comes from.
        if (attempts <= LOCK_SPIN_ATTEMPTS) continue
        await sleep(LOCK_RETRY_MS)
        continue
      }
      throw err
    }
    if (acquired) {
      try {
        return await fn()
      } finally {
        // Remove the lock only if it is still the one this acquisition created.
        //
        // `unlink(lockPath)` deletes whatever is at that path right now. If the caller held the
        // lock past staleMs, another writer may have judged it abandoned, replaced it, and be
        // inside the section; blind unlink then lets a third writer in beside it. Reading the
        // token back is the only way to tell "my lock" from "a lock at my path".
        //
        // A failed read is not proof of ownership either: it means "cannot tell". The two mistakes
        // are not equally bad — leaving our own lock behind costs the next writer one visible
        // STATE_LOCK_TIMEOUT, while deleting a stranger's lock costs a silent lost update. So an
        // unreadable file is treated as not ours.
        let ours = false
        try {
          const identity: unknown = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
          ours = isRecord(identity) && identity.token === token
        } catch {
          /* cannot tell whose lock this is; do not delete it */
        }
        if (ours) {
          try {
            fs.unlinkSync(lockPath)
          } catch {
            /* already gone */
          }
        }
      }
    }
  }
}

interface UpdateOptions extends LockOptions, WriteOptions {
  lockPath?: string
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
export function withStateLockSync<T>(
  lockPath: string,
  run: () => T,
  options: { timeoutMs?: number; staleMs?: number; pollMs?: number } = {},
): T {
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS
  // `staleMs` is still accepted so existing callers keep compiling, but it no longer gates a
  // reclaim: v1.24.30 made liveness the only proof of abandonment (see `reclaimLock`).
  const pollMs = options.pollMs ?? 10
  fsDefault.mkdirSync(dirname(lockPath), { recursive: true })
  const deadline = Date.now() + timeoutMs
  const token = randomBytes(8).toString('hex')
  for (;;) {
    let fd: number | null = null
    try {
      fd = fsDefault.openSync(lockPath, 'wx', 0o600)
      try {
        fsDefault.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }))
      } finally {
        fsDefault.closeSync(fd)
        fd = null
      }
      break
    } catch (err) {
      const code = isRecord(err) ? err.code : undefined
      const contended = code === 'EEXIST' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
      if (!contended) throw err
      // Only an EEXIST open tells us there is a file to reason about; a sharing violation means
      // the holder is mid-unlink and is leaving, so it just waits.
      if (code === 'EEXIST' && reclaimLock(lockPath)) continue
      if (Date.now() > deadline) throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
      blockingSleep(pollMs)
    }
  }
  try {
    return run()
  } finally {
    // Delete only our own lock: see the long comment on the async release path. Leaving our lock
    // behind costs the next writer one visible timeout; deleting a stranger's costs a lost update.
    let ours = false
    try {
      const identity: unknown = JSON.parse(fsDefault.readFileSync(lockPath, 'utf8'))
      ours = isRecord(identity) && identity.token === token
    } catch {
      /* cannot tell whose lock this is; do not delete it */
    }
    if (ours) {
      try {
        fsDefault.unlinkSync(lockPath)
      } catch {
        /* already gone */
      }
    }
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
export function reclaimLock(lockPath: string): boolean {
  let pid: number | undefined
  try {
    const parsed: unknown = JSON.parse(fsDefault.readFileSync(lockPath, 'utf8'))
    if (isRecord(parsed) && typeof parsed.pid === 'number') pid = parsed.pid
  } catch (err) {
    // Provably absent: the holder finished between the failed open and this read.
    if (isRecord(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return true
    // Otherwise: cannot prove the holder is gone.
  }
  if (pid === undefined || pid === process.pid || holderIsGone(pid) !== true) return false
  const aside = `${lockPath}.stale-${randomBytes(4).toString('hex')}`
  try {
    fsDefault.renameSync(lockPath, aside)
    fsDefault.unlinkSync(aside)
    return true
  } catch {
    return false
  }
}

/** Block the thread. `Atomics.wait` on a throwaway buffer is the only portable way in Node. */
function blockingSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Read-modify-write one state file under its lock. */
export async function updateState<T>(
  file: string,
  fallback: T,
  mutate: (current: T) => T | Promise<T>,
  options: UpdateOptions = {},
): Promise<T> {
  const lockPath = options.lockPath ?? `${file}.lock`
  return withStateLock(
    lockPath,
    async () => {
      const current = readState(file, fallback, { fs: options.fs })
      const next = await mutate(current as T)
      writeState(file, next, { mode: options.mode, fs: options.fs })
      return next
    },
    options,
  )
}

export const STATE_DEFAULTS = Object.freeze({
  limiter: Object.freeze({ version: 1, updatedAt: 0, accounts: {} }),
  accounts: Object.freeze({ version: 1, updatedAt: 0, activeId: 'acc_default', accounts: {} }),
  usage: Object.freeze({ version: 1, updatedAt: 0, days: {}, lastWallet: null, walletBaseline: null, budget: { date: '', usedTokens: 0 } }),
})
