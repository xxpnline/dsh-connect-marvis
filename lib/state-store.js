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

const LOCK_RETRY_MS = 50
const LOCK_STALE_MS = 30000
const LOCK_TIMEOUT_MS = 5000

/** @returns {Promise<void>} */
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Resolve the directory that owns the v0.2 state files.
 *
 * Precedence: `MARVIS_STATE_DIR` (explicit override used by tests/simulation) wins over
 * `<DSH_HOME>/marvis`; without DSH_HOME we fall back to `~/.dsh/marvis`.
 *
 * @param {{home?: string, env?: Record<string, string|undefined>}} [options]
 * @returns {string}
 */
export function stateDir({ home = process.env.DSH_HOME, env = process.env } = {}) {
  if (env && typeof env.MARVIS_STATE_DIR === 'string' && env.MARVIS_STATE_DIR.trim()) {
    return env.MARVIS_STATE_DIR
  }
  const root = typeof home === 'string' && home.trim() ? home : join(homedir(), '.dsh')
  return join(root, 'marvis')
}

/** @param {unknown} fallback */
function cloneFallback(fallback) {
  if (fallback === undefined || fallback === null) return fallback
  return JSON.parse(JSON.stringify(fallback))
}

/**
 * Read one JSON state file.
 *
 * A missing file is not an error (the caller gets a fresh copy of `fallback`); a file
 * that exists but is not valid JSON throws `MARVIS_STATE_CORRUPT`, which callers such
 * as the budget gate treat as fail-closed.
 *
 * @param {string} file
 * @param {unknown} fallback
 * @param {{fs?: typeof fsDefault}} [options]
 */
export function readState(file, fallback, options = {}) {
  const fs = options.fs ?? fsDefault
  if (!fs.existsSync(file)) return cloneFallback(fallback)
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: file, cause: err })
  }
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object') throw new Error('state root is not an object')
    return value
  } catch (err) {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: file, cause: err })
  }
}

/**
 * Atomically write one JSON state file.
 *
 * @param {string} file
 * @param {unknown} value
 * @param {{mode?: number, fs?: typeof fsDefault}} [options]
 * @returns {{path: string, mode: number, modeBestEffort: boolean}}
 */
export function writeState(file, value, options = {}) {
  const fs = options.fs ?? fsDefault
  const mode = options.mode ?? 0o600
  fs.mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  let fd = null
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

/**
 * @param {string} lockPath
 * @param {{now: () => number, staleMs: number, fs: typeof fsDefault}} deps
 */
function lockIsStale(lockPath, { now, staleMs, fs }) {
  try {
    const stat = fs.statSync(lockPath)
    return now() - stat.mtimeMs > staleMs
  } catch {
    // Vanished between EEXIST and stat: treat as stale so the retry can win.
    return true
  }
}

/**
 * Run `fn` while holding an exclusive lock file.
 *
 * The lock contains `{pid, at}` for diagnostics only; correctness comes from `wx`
 * (O_EXCL) creation. A lock older than `staleMs` is reclaimed so a crashed process
 * cannot wedge the plugin forever.
 *
 * @template T
 * @param {string} lockPath
 * @param {() => T|Promise<T>} fn
 * @param {{timeoutMs?: number, staleMs?: number, now?: () => number, sleep?: (ms: number) => Promise<void>, fs?: typeof fsDefault}} [options]
 * @returns {Promise<T>}
 */
export async function withStateLock(lockPath, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS
  const staleMs = options.staleMs ?? LOCK_STALE_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? defaultSleep
  const fs = options.fs ?? fsDefault
  fs.mkdirSync(dirname(lockPath), { recursive: true })
  const startedAt = now()
  for (;;) {
    let fd = null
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
      if (err && err.code === 'EEXIST') {
        if (lockIsStale(lockPath, { now, staleMs, fs })) {
          try {
            fs.unlinkSync(lockPath)
          } catch {
            /* another process won the reclaim race */
          }
          continue
        }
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

/**
 * Read-modify-write one state file under its lock.
 *
 * @template T
 * @param {string} file
 * @param {unknown} fallback
 * @param {(current: any) => T|Promise<T>} mutate
 * @param {{lockPath?: string, timeoutMs?: number, staleMs?: number, now?: () => number, sleep?: (ms: number) => Promise<void>, fs?: typeof fsDefault, mode?: number}} [options]
 * @returns {Promise<T>}
 */
export async function updateState(file, fallback, mutate, options = {}) {
  const lockPath = options.lockPath ?? `${file}.lock`
  return withStateLock(
    lockPath,
    async () => {
      const current = readState(file, fallback, { fs: options.fs })
      const next = await mutate(current)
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
