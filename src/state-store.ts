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
import { dirname, join } from 'node:path'

import { CODES, MarvisError } from './errors.js'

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
  statSync(path: string): { mtimeMs: number }
  unlinkSync(path: string): void
  writeSync(fd: number, data: string): number
}

const LOCK_RETRY_MS = 50
const LOCK_STALE_MS = 30000
const LOCK_TIMEOUT_MS = 5000

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface StateDirOptions {
  home?: string
  env?: Record<string, string | undefined>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

/**
 * Resolve the directory that owns the v0.2 state files.
 *
 * Precedence: `MARVIS_STATE_DIR` (explicit override used by tests/simulation) wins over
 * `<DSH_HOME>/marvis`; without DSH_HOME we fall back to `~/.dsh/marvis`.
 */
export function stateDir({ home = process.env.DSH_HOME, env = process.env }: StateDirOptions = {}): string {
  if (env && typeof env.MARVIS_STATE_DIR === 'string' && env.MARVIS_STATE_DIR.trim()) {
    return env.MARVIS_STATE_DIR
  }
  const root = typeof home === 'string' && home.trim() ? home : join(homedir(), '.dsh')
  return join(root, 'marvis')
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
    if (value === null || typeof value !== 'object') throw new Error('state root is not an object')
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
function lockStaleness(
  lockPath: string,
  { now, staleMs, fs }: LockIsStaleDeps,
): 'stale' | 'live' | 'unknown' {
  try {
    const stat = fs.statSync(lockPath)
    return now() - stat.mtimeMs > staleMs ? 'stale' : 'live'
  } catch (err) {
    // Provably absent: the holder finished between EEXIST and stat, so reclaiming is correct.
    if (isRecord(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return 'stale'
    // Present but unreadable (EPERM/EACCES/EBUSY), or an error we cannot interpret: it is being
    // touched by a live holder. Guessing "stale" here is what let two writers in.
    return 'unknown'
  }
}

interface LockOptions extends ReadWriteOptions {
  timeoutMs?: number
  staleMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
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
  const sleep = options.sleep ?? defaultSleep
  const fs = options.fs ?? fsDefault
  fs.mkdirSync(dirname(lockPath), { recursive: true })
  const startedAt = now()
  for (;;) {
    let fd: number | null = null
    let acquired = false
    try {
      fd = fs.openSync(lockPath, 'wx', 0o600)
      try {
        fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: now() }))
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
        const staleness = err.code === 'EEXIST' ? lockStaleness(lockPath, { now, staleMs, fs }) : 'live'
        if (staleness === 'stale') {
          try {
            fs.unlinkSync(lockPath)
          } catch {
            /* another process won the reclaim race */
          }
          continue
        }
        // 'live' and 'unknown' both wait. 'unknown' is the important one: the lock exists and we
        // could not read its age, so reclaiming would be a guess — and the guess that used to be
        // made here let two processes into the critical section at once.
        if (now() - startedAt > timeoutMs) {
          throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
        }
        await sleep(LOCK_RETRY_MS)
        continue
      }
      throw err
    }
    if (acquired) {
      try {
        return await fn()
      } finally {
        try {
          fs.unlinkSync(lockPath)
        } catch {
          /* already gone */
        }
      }
    }
  }
}

interface UpdateOptions extends LockOptions, WriteOptions {
  lockPath?: string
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
