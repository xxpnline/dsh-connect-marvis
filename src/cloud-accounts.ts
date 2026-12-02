/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The cloud account vault: several Marvis logins kept on disk, one of them active.
 *
 * Why this exists (v0.8): reading the live cookie jar only ever exposes the account that the
 * Marvis desktop client is *currently* signed in as. Switching accounts inside the client
 * therefore silently changed who the plugin talked as, and a signed-out account left the
 * plugin with nothing. The vault keeps what the user actually logged in with, survives the
 * client being closed, and lets the console show who is who.
 *
 * ── What is stored, and what is not ────────────────────────────────────────────────
 * Access and refresh tokens are stored in clear text in `<stateDir>/cloud-accounts.json`
 * (`chmod 0600` is attempted and is a no-op on NTFS; the real boundary is the ACL on the
 * user's home directory). Nothing here is ever returned over HTTP: `maskAccount()` is the
 * only shape the routes publish, and it carries no token material at all.
 *
 * ── Login is verified by the server, not by the caller ─────────────────────────────
 * `exchangeCallback()` accepts the URL the browser landed on and does the token exchange
 * itself, with a non-following redirect policy: the credentials of this provider arrive as
 * `Set-Cookie` on a 302, so following the redirect would throw them away. A callback that
 * carries no usable `code` is rejected before any network call.
 *
 * The exchange is also picky about the device header: without a non-empty `Ual-Access-Guid`
 * the endpoint answers `-109 RC_PARAMS_INVALID` before it even looks at the code (measured
 * 2026-11-27), and a code that already reached the endpoint in a browser is spent, which is
 * why the QR flow keeps the callback host unreachable and comes here instead.
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { defaultCookieDb, readCredentials, type CloudCredentials } from './cloud-credentials.js'
import { decodeNickname } from './identity.js'
import { CODES, MarvisError } from './errors.js'
import { stateDir } from './state-store.js'
import { isRecord } from './util.js'

export const CLOUD_ACCOUNTS_FILE = 'cloud-accounts.json'
export const CLOUD_LOGIN_AUTHORIZE_QQ = 'https://graph.qq.com/oauth2.0/authorize'
export const CLOUD_LOGIN_AUTHORIZE_WX = 'https://open.weixin.qq.com/connect/qrconnect'
export const CLOUD_LOGIN_CALLBACK = 'https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth'
const QQ_APP_ID = '1903794758'
const WX_APP_ID = 'wxb650708317d56f88'
const LOGIN_TYPE_ID: Record<string, string> = { QC: '1', WX: '2' }

export interface CloudAccountRecord {
  openid: string
  /** User-facing name: the client nickname when we have one, else an editable label. */
  label: string
  loginType: string
  accessToken: string
  refreshToken: string
  guid: string
  /**
   * The device fingerprint the client sends in \`Ual-Access-MarvisExt\` (v1.22).
   *
   * Optional and only ever a copy of what the captured cookie said. Before this the record had no
   * such field and \`credentialsFromAccount()\` filled the slot with \`guid\`, which is a
   * different value: the live cookie on this machine carries a 36-char qimei and a different guid
   * at the same time. The endpoint did not reject the substitution (it did not reject anything
   * during the r54 block), so this is correctness debt rather than the fix for that incident — a
   * forged device id is exactly the kind of thing a classifier remembers.
   */
  qimei36?: string
  /** Unix seconds, advisory (the upstream accepts an expired token for a while). */
  expiresAt: number
  savedAt: number
}

export interface CloudAccountState {
  version: 1
  active: string | null
  accounts: CloudAccountRecord[]
}

export interface CloudAccountView {
  openid: string
  label: string
  tail: string
  loginType: string
  expiresAt: number
  savedAt: number
  expired: boolean
  hasRefresh: boolean
  active: boolean
}

export interface CloudAccountsOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  now?: () => number
}

export function cloudAccountsPath(options: CloudAccountsOptions = {}): string {
  return join(stateDir({ home: options.home, env: options.env }), CLOUD_ACCOUNTS_FILE)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/**
 * Strip the characters that cannot survive a trip through an HTTP header.
 *
 * Every value here ends up in one: `openid`, `accessToken`, `refreshToken` and `guid` are all
 * header values on the cloud request. undici silently drops a bare \`\n\`, but a \`\r\` or a
 * \`\r\n\` pair makes `Headers.append` throw `invalid header value` — a TypeError, which
 * `toFailure` folds into `MARVIS_INTERNAL`. That code is deliberately not retryable and not
 * switchable, so one malformed record poisons that account with an error that cannot name it,
 * cannot be retried and cannot be routed around, while the console lists it as healthy.
 *
 * Cleaning is the right answer rather than rejecting the record: the realistic way to get here
 * is a token pasted or read out of a file with its line ending still attached, and the token
 * without it is usually the correct one. A value that is nothing BUT whitespace stops being a
 * credential, which is what makes the caller drop the record.
 */
export function headerSafe(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, '')
    .trim()
}

function normalizeRecord(raw: unknown): CloudAccountRecord | null {
  if (!isRecord(raw)) return null
  const openid = headerSafe(raw.openid)
  const accessToken = headerSafe(raw.accessToken)
  if (!openid || !accessToken) return null
  return {
    openid,
    // The cookie carries the nickname URI-encoded, and vaults written before v0.9 kept the raw
    // form on disk; decode on read so both shapes render as the same name in the console.
    label: decodeNickname(str(raw.label)) || tailOf(openid),
    loginType: str(raw.loginType) === 'WX' ? 'WX' : 'QC',
    accessToken,
    refreshToken: headerSafe(raw.refreshToken),
    guid: headerSafe(raw.guid),
    // Empty means "this vault predates the field": leave it out rather than writing "" so the
    // credential builder can fall back on purpose and a re-import can fill it later.
    ...(headerSafe(raw.qimei36) ? { qimei36: headerSafe(raw.qimei36) } : {}),
    expiresAt: num(raw.expiresAt),
    savedAt: num(raw.savedAt),
  }
}

/**
 * Read the vault. A missing file is an empty vault (first run); a *damaged* one is an error.
 * Silently resetting it would delete tokens the user cannot re-derive without logging in
 * again, so this follows the same rule as `usage.json`: unreadable is not empty.
 */
export function readCloudAccounts(options: CloudAccountsOptions = {}): CloudAccountState {
  const file = cloudAccountsPath(options)
  if (!existsSync(file)) return { version: 1, active: null, accounts: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${CLOUD_ACCOUNTS_FILE} is not valid JSON` })
  }
  if (!isRecord(parsed)) throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${CLOUD_ACCOUNTS_FILE} root is not an object` })
  // Two shapes exist in the wild: the array this module writes, and an older object map keyed by
  // openid (that is what the first capture script produced). Read both; the next write normalises
  // to the array form. Silently dropping the map form would report "no accounts" over a file that
  // visibly lists two, which is the same class of lie as treating a corrupt file as empty.
  const rawAccounts = Array.isArray(parsed.accounts)
    ? parsed.accounts
    : isRecord(parsed.accounts)
      ? Object.values(parsed.accounts)
      : []
  const accounts: CloudAccountRecord[] = []
  for (const raw of rawAccounts) {
    const record = normalizeRecord(raw)
    if (record) accounts.push(record)
  }
  const active = str(parsed.active)
  return { version: 1, active: accounts.some((a) => a.openid === active) ? active : accounts[0]?.openid ?? null, accounts }
}

export function writeCloudAccounts(state: CloudAccountState, options: CloudAccountsOptions = {}): string {
  // A writer that can persist `undefined` is a corruptor: `JSON.stringify(undefined, null, 2)` is
  // `undefined`, so this used to leave a 10-byte file containing the word `undefined` — and the
  // next reader reports STATE_CORRUPT on a file the product itself wrote. Refuse instead.
  if (!isRecord(state) || !Array.isArray((state as { accounts?: unknown }).accounts)) {
    throw new MarvisError(CODES.CONFIG, { detail: `${CLOUD_ACCOUNTS_FILE} cannot be written without a state object` })
  }
  const file = cloudAccountsPath(options)
  mkdirSync(dirname(file), { recursive: true })
  // The staging name carries random bytes, not just the pid: two writers in the same process
  // (the renewal loop persists one account while the console renames another) would otherwise
  // open the *same* temp path, and the second rename would move a file the first already moved.
  const staging = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(staging, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(staging, file)
  } catch (err) {
    try {
      rmSync(staging, { force: true })
    } catch {
      /* best effort */
    }
    throw err
  }
  try {
    chmodSync(file, 0o600)
  } catch {
    /* NTFS: best effort only, see the module header */
  }
  return file
}

/** How long a vault mutation waits for another writer before giving up. */
const VAULT_LOCK_TIMEOUT_MS = 4_000

/** Poll interval while waiting for the vault lock. */
const VAULT_LOCK_POLL_MS = 15

function vaultSleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Serialise one vault mutation across processes.
 *
 * The vault is the only state file holding live credentials, and the first attempt at fixing the
 * lost-update bug used compare-and-retry on a content hash — which is not a lock. Two processes
 * can both read, both compare cleanly, and both rename; the test kept losing one account between
 * one and three runs in five. The failure mode is silent (one fewer account next launch), so it
 * has to be excluded structurally rather than made unlikely.
 *
 * `open(path, 'wx')` is the one primitive that is atomic across processes on both NTFS and POSIX.
 * A lock whose body names a pid that is provably gone is reclaimed by renaming it aside first, so
 * two reclaimers cannot both then create the lock.
 *
 * This is deliberately sync: every caller is already sync, and making them async would ripple
 * `await` through the route layer for a file that is written a few times per minute.
 */
function withVaultLock<T>(file: string, run: () => T): T {
  const lockPath = `${file}.lock`
  const deadline = Date.now() + VAULT_LOCK_TIMEOUT_MS
  let fd: number | null = null
  for (;;) {
    try {
      fd = openSync(lockPath, 'wx', 0o600)
      break
    } catch (err) {
      const contended = isRecord(err) && (err.code === 'EEXIST' || err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')
      if (!contended) throw err
      // A sharing violation means the holder is mid-unlink: it is leaving, not stale.
      if (err.code === 'EEXIST' && reclaimIfStale(lockPath)) continue
      if (Date.now() > deadline) {
        throw new MarvisError(CODES.STATE_LOCK_TIMEOUT, { detail: lockPath })
      }
      vaultSleepSync(VAULT_LOCK_POLL_MS)
    }
  }
  try {
    writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }))
  } catch {
    /* the lock file's content is advisory only; its existence is the lock */
  } finally {
    closeSync(fd)
  }
  try {
    return run()
  } finally {
    try {
      rmSync(lockPath, { force: true })
    } catch {
      /* a lock we cannot remove will be reclaimed as stale by the next writer */
    }
  }
}

/**
 * Remove a lock whose holder is provably gone.
 *
 * The rename-aside trick matters: if two waiters both decide the lock is stale and both call
 * `unlink`, the second one deletes the fresh lock the first just created, and two writers end up
 * inside the section. Renaming is atomic, so only one waiter can move that exact file.
 */
/**
 * Whether a pid is provably no longer running.
 *
 * `true` only on ESRCH — the kernel's own answer that no such process exists. Anything else
 * (EPERM: exists but is another user's; EINVAL: nonsense pid; an exception) is `undefined`,
 * which callers must treat as "still alive". Being wrong towards "alive" costs one wait cycle;
 * being wrong the other way costs two writers on the same vault.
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

/**
 * Take a lock away from a process that is demonstrably no longer there.
 *
 * v1.24.30 (R42): liveness is the proof, and age is no longer a precondition.
 *
 * R34 required both, on the theory that age protects against a fresh lock whose pid was reused by
 * a foreign process. That is backwards: a reused pid answers "alive", which keeps the lock, while
 * ESRCH can only be produced by an absent process. What the age test actually did was postpone
 * recovery by VAULT_LOCK_STALE_MS after a kill — 20 s, longer than the 4 s a writer is willing to
 * wait — so every vault write in the surviving process failed for those twenty seconds, and the
 * renewal that had just succeeded was dropped by `#persistRenewal`'s deliberate swallow.
 *
 * An unreadable or pid-less lock is still never reclaimed: it cannot be proven abandoned, and the
 * cost of guessing is silent corruption of the file that holds every token.
 */
function reclaimIfStale(lockPath: string): boolean {
  let pid: number | undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'))
    if (isRecord(parsed) && typeof parsed.pid === 'number') pid = parsed.pid
  } catch (err) {
    // Provably absent: the holder finished between the failed open and this read.
    if (isRecord(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return true
    // Otherwise the body cannot be read, so the holder cannot be proven gone.
  }
  if (pid === undefined || pid === process.pid || holderIsGone(pid) !== true) return false
  const aside = `${lockPath}.stale-${randomBytes(4).toString('hex')}`
  try {
    renameSync(lockPath, aside)
    rmSync(aside, { force: true })
    return true
  } catch {
    return false
  }
}

/**
 * Read-modify-write the vault under the cross-process lock.
 *
 * Every mutator routes through here. A missing lock file is created; a lock left by a killed
 * process is reclaimed once it is stale; a lock held by a live writer is waited out for up to
 * VAULT_LOCK_TIMEOUT_MS and then reported as STATE_LOCK_TIMEOUT — the same code the rest of the
 * state layer uses, so the console already knows how to phrase it.
 */
function mutateVaultSync<T>(options: CloudAccountsOptions, mutate: (state: CloudAccountState) => T): T {
  const file = cloudAccountsPath(options)
  mkdirSync(dirname(file), { recursive: true })
  return withVaultLock(file, () => {
    const state = readCloudAccounts(options)
    const result = mutate(state)
    writeCloudAccounts(state, options)
    return result
  })
}

export function tailOf(openid: string): string {
  const clean = openid.trim()
  if (clean.length <= 4) return clean
  return clean.slice(-4)
}

/**
 * Fields where an empty value means "this source does not know", not "the value became empty".
 *
 * A live cookie is allowed to omit its refresh token (documented in `cloud-credentials.ts`) and
 * its expiry. Before this merge, re-importing an account that was already in the vault replaced
 * a working refresh token with `''` and a real expiry with `0`. Nothing failed at import time —
 * the account simply died at its next access-token expiry, weeks later, with no line in any log
 * connecting the death to the import.
 *
 * This is not a freeze: a *non-empty* value from the capture always wins (R4c).
 */
const VAULT_INHERIT_WHEN_BLANK = Object.freeze(['refreshToken', 'expiresAt', 'savedAt', 'guid', 'qimei36'] as const)

/**
 * Merge a freshly captured record over the stored one.
 *
 * Two rules, both learned from real defects:
 *   1. a blank string / zero number in the capture inherits the stored value, so a partial
 *      capture cannot erase a credential;
 *   2. `savedAt` is the lease start that `shouldRefresh` measures the 50% window from, so a
 *      capture that does not genuinely carry a new issue time keeps the stored one. Overwriting
 *      it on every import re-arms the v0.9 bug where a 60-day lease is treated as fresh.
 */
function mergeAccount(stored: CloudAccountRecord, incoming: CloudAccountRecord): CloudAccountRecord {
  const merged: CloudAccountRecord = { ...stored, ...incoming }
  for (const field of VAULT_INHERIT_WHEN_BLANK) {
    const next = merged[field]
    const blank = next === undefined || next === '' || next === 0
    if (blank && stored[field] !== undefined && stored[field] !== '' && stored[field] !== 0) {
      ;(merged as unknown as Record<string, unknown>)[field] = stored[field]
    }
  }
  return merged
}

/**
 * How the vault file is actually protected on this machine.
 *
 * The write path asks for `0o600` and catches the failure, because Windows accepts `chmod` and
 * ignores it. That is the right call for writing — a state directory the user chose may be on a
 * filesystem that cannot express the bit, and refusing to save the tokens would be worse than
 * saving them. It is the wrong call for *reporting*: the console showed eight green accounts
 * while the file holding eight refresh tokens was readable by every local user.
 *
 * This projection is the reporting half. It never includes a token, an openid or a path — only
 * the mode, whether that mode is wider than owner-only, and whether the platform even honours
 * the bit. `enforced: false` means "do not read anything into `mode` here".
 */
export interface VaultExposure {
  exists: boolean
  /** Octal permission bits, or '' when the file does not exist. */
  mode: string
  /** True when the file is readable or writable by group/other (only meaningful when `enforced`). */
  wider: boolean
  /** True when exactly owner-only AND the platform enforces bits (see `enforced`). */
  ownerOnly: boolean
  /** False on Windows: the mode is recorded and ignored. Callers must not claim protection. */
  enforced: boolean
  /**
   * Why the numbers above should or should not be believed.
   *
   * `'ok'` — owner-only and enforced. `'wider-than-owner'` — POSIX says other users can read
   * it. `'unmeasured'` — the platform does not expose the bit (Windows: Node synthesises
   * `666` from the read-only attribute, so the number says nothing about the ACL). Reporting
   * `'unmeasured'` instead of a confident green tick is the entire point of this projection.
   */
  note: 'ok' | 'wider-than-owner' | 'unmeasured'
}

/** Read the vault's permission bits. Never throws, never returns a secret. */
export function vaultExposure(options: CloudAccountsOptions = {}): VaultExposure {
  const file = cloudAccountsPath(options)
  try {
    const stat = statSync(file)
    const mode = (Number(stat.mode) & 0o777).toString(8).padStart(3, '0')
    const enforced = process.platform !== 'win32'
    // Windows: `stat.mode` is synthesised from the read-only attribute, not from the ACL. Node
    // happily reports 666 for a file we created with 0600. Treating that as "world readable"
    // would cry wolf on every install; treating it as "600" would be the green tick this round
    // exists to remove. So the bits are reported, and flagged as unmeasured.
    const wider = enforced && (Number(stat.mode) & 0o077) !== 0
    const ownerOnly = enforced && !wider
    const note: VaultExposure['note'] = enforced ? (wider ? 'wider-than-owner' : 'ok') : 'unmeasured'
    return { exists: true, mode, wider, ownerOnly, enforced, note }
  } catch {
    return { exists: false, mode: '', wider: false, ownerOnly: false, enforced: process.platform !== 'win32', note: 'unmeasured' }
  }
}

export function maskAccount(record: CloudAccountRecord, activeOpenid: string | null, nowMs = Date.now()): CloudAccountView {
  return {
    openid: record.openid,
    label: record.label || tailOf(record.openid),
    tail: tailOf(record.openid),
    loginType: record.loginType,
    expiresAt: record.expiresAt,
    savedAt: record.savedAt,
    expired: record.expiresAt > 0 ? record.expiresAt * 1000 <= nowMs : false,
    hasRefresh: record.refreshToken.length > 0,
    active: record.openid === activeOpenid,
  }
}

export function listAccounts(options: CloudAccountsOptions = {}): { active: string | null; accounts: CloudAccountView[] } {
  const state = readCloudAccounts(options)
  const nowMs = (options.now ?? Date.now)()
  return { active: state.active, accounts: state.accounts.map((record) => maskAccount(record, state.active, nowMs)) }
}

/** Insert or replace one account; the first account becomes active. */
export function upsertAccount(record: CloudAccountRecord, options: CloudAccountsOptions = {}): CloudAccountState {
  return mutateVaultSync(options, (state) => {
    const index = state.accounts.findIndex((item) => item.openid === record.openid)
    const stored = index >= 0 ? state.accounts[index] : undefined
    if (stored) state.accounts[index] = mergeAccount(stored, record)
    else state.accounts.push(record)
    if (!state.active) state.active = record.openid
    return state
  })
}

export function removeAccount(openid: string, options: CloudAccountsOptions = {}): CloudAccountState {
  return mutateVaultSync(options, (state) => {
    const before = state.accounts.length
    state.accounts = state.accounts.filter((item) => item.openid !== openid)
    if (state.accounts.length === before) {
      throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` })
    }
    if (state.active === openid) state.active = state.accounts[0]?.openid ?? null
    return state
  })
}

export function selectAccount(openid: string, options: CloudAccountsOptions = {}): CloudAccountState {
  return mutateVaultSync(options, (state) => {
    if (!state.accounts.some((item) => item.openid === openid)) {
      throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` })
    }
    state.active = openid
    return state
  })
}

export function renameAccount(openid: string, label: string, options: CloudAccountsOptions = {}): CloudAccountState {
  const clean = label.trim().slice(0, 40)
  if (!clean) throw new MarvisError(CODES.CONFIG, { detail: 'a name cannot be empty' })
  return mutateVaultSync(options, (state) => {
    const record = state.accounts.find((item) => item.openid === openid)
    if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` })
    record.label = clean
    return state
  })
}

/**
 * Write a renewed token back to ONE account (v0.9).
 *
 * Renewal used to update an in-memory copy only, so the vault kept the expiry it was imported
 * with: the console showed an account as expired seconds after it had been renewed, and every
 * restart started over from the stale value. Only the fields the endpoint actually returned are
 * replaced — the openid is the key and is never rewritten.
 *
 * Returns the state as written, so a caller can answer with the fresh projection in one shot.
 */
export function updateAccountTokens(
  openid: string,
  patch: { accessToken?: string; refreshToken?: string; expiresAt?: number; savedAt?: number },
  options: CloudAccountsOptions = {},
): CloudAccountState {
  return mutateVaultSync(options, (state) => {
    const record = state.accounts.find((item) => item.openid === openid)
    if (!record) throw new MarvisError(CODES.CONFIG, { detail: `no such account: ${tailOf(openid)}` })
    if (headerSafe(patch.accessToken)) record.accessToken = headerSafe(patch.accessToken)
    if (headerSafe(patch.refreshToken)) record.refreshToken = headerSafe(patch.refreshToken)
    // `savedAt` is the issue time the renewal window is derived from, so a freshly granted lease
    // must move it too — otherwise the next start would measure the new expiry against the old
    // capture and conclude the lease is months long.
    if (typeof patch.savedAt === 'number' && Number.isFinite(patch.savedAt) && patch.savedAt > 0) {
      record.savedAt = Math.floor(patch.savedAt)
    }
    if (typeof patch.expiresAt === 'number' && Number.isFinite(patch.expiresAt) && patch.expiresAt > 0) {
      record.expiresAt = Math.floor(patch.expiresAt)
    }
    return state
  })
}

/** The account the plugin should talk as, or null when the vault is empty. */
export function activeAccount(options: CloudAccountsOptions = {}): CloudAccountRecord | null {
  const state = readCloudAccounts(options)
  if (!state.active) return null
  return state.accounts.find((item) => item.openid === state.active) ?? null
}

export function credentialsFromAccount(record: CloudAccountRecord, cookieDb = ''): CloudCredentials {
  return {
    accessToken: headerSafe(record.accessToken),
    openid: headerSafe(record.openid),
    guid: headerSafe(record.guid),
    // Never \`record.guid\`: those are two different identifiers, and the vault only lacks the
    // qimei when the record predates v1.22. Falling back is visible to the caller as the same
    // value, but at least it is a fallback and not a claim that the device id IS the guid.
    qimei36: headerSafe(record.qimei36) || headerSafe(record.guid),
    loginType: record.loginType,
    refreshToken: headerSafe(record.refreshToken),
    expiresAt: record.expiresAt,
    savedAt: record.savedAt,
    nickname: record.label,
    source: 'direct',
    cookieDb,
  }
}

/**
 * Import whatever the desktop client is signed in as right now.
 *
 * The client keeps the cookie database open while it runs (shared-lock: both a copy and a
 * read-only open fail with EBUSY), so this only works while it is closed — the route turns
 * that failure into a human sentence instead of a stack trace.
 */
export function importLiveAccount(options: CloudAccountsOptions = {}): CloudAccountView {
  // v1.24.21: read the jar the caller named. `readCredentials()` defaults to `defaultCookieDb()`,
  // which consults `process.env` — so a caller passing `env` (the HTTP route does, tests do, a
  // portable profile would) got the machine's real profile read anyway. Resolve the path from
  // `options.env` when it is present and let the no-argument default stand otherwise, so the
  // behaviour of every existing caller is unchanged.
  const credentials = readCredentials(options.env ? defaultCookieDb(options.env) : undefined)
  const nowMs = (options.now ?? Date.now)()
  const record: CloudAccountRecord = {
    openid: credentials.openid,
    label: decodeNickname(credentials.nickname) || tailOf(credentials.openid),
    loginType: credentials.loginType,
    accessToken: credentials.accessToken,
    refreshToken: credentials.refreshToken,
    guid: credentials.guid,
    // The live cookie is the only place the real device id exists; capture it now so a later
    // chat call does not have to substitute the guid. Optional: older cookie shapes omit it.
    ...(credentials.qimei36 ? { qimei36: credentials.qimei36 } : {}),
    expiresAt: credentials.expiresAt,
    savedAt: nowMs,
  }
  const state = upsertAccount(record, options)
  return maskAccount(record, state.active, nowMs)
}

export function authorizeUrl(loginType: string, state: string): string {
  const callback = `${CLOUD_LOGIN_CALLBACK}?login_type=${loginType === 'WX' ? 'WX' : 'QC'}`
  if (loginType === 'WX') {
    const query = new URLSearchParams({
      appid: WX_APP_ID,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'snsapi_login',
      state,
    })
    return `${CLOUD_LOGIN_AUTHORIZE_WX}?${query.toString()}#wechat_redirect`
  }
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: QQ_APP_ID,
    redirect_uri: callback,
    state,
    scope: 'snsapi_login',
  })
  return `${CLOUD_LOGIN_AUTHORIZE_QQ}?${query.toString()}`
}

/** Accept a full callback URL, a bare query string, or a naked code. */
export function parseCallback(text: string): { code: string; state: string } {
  const clean = (text ?? '').trim().replace(/^['"]|['"]$/g, '')
  if (!clean) return { code: '', state: '' }
  if (!clean.includes('code=')) {
    // A URL that carries no code is a landing page we cannot use; treating it as a naked code
    // would send the whole address upstream and come back as an opaque `-107`.
    if (clean.includes('://')) return { code: '', state: '' }
    return { code: clean, state: '' }
  }
  const query = clean.includes('?') ? clean.slice(clean.indexOf('?') + 1).split('#')[0] : clean.split('#')[0]
  const params = new URLSearchParams(query)
  return { code: params.get('code') ?? '', state: params.get('state') ?? '' }
}

function credentialsFromSetCookie(headers: Headers, loginType: string, fallbackGuid = ''): CloudAccountRecord | null {
  const jar: Record<string, string> = {}
  const raw = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  for (const line of raw) {
    const first = line.split(';', 1)[0] ?? ''
    const at = first.indexOf('=')
    if (at > 0) jar[first.slice(0, at).trim()] = first.slice(at + 1).trim()
  }
  const accessToken = jar.accesstoken ?? ''
  const openid = jar.openid ?? ''
  if (!accessToken || !openid) return null
  const expiresIn = Number(jar.expires_in ?? 0)
  return {
    openid,
    label: tailOf(openid),
    loginType: jar.logintype === '2' ? 'WX' : loginType === 'WX' ? 'WX' : 'QC',
    accessToken,
    refreshToken: jar.refreshtoken ?? '',
    guid: jar.guid || fallbackGuid,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Math.floor(Date.now() / 1000) + expiresIn : 0,
    savedAt: Date.now(),
  }
}

/**
 * Some deployments answer the exchange with the credentials in the body rather than in a
 * cookie jar (`{"user_info":{…}}`). Accept that shape too — the endpoint is the same one the
 * reference proxy talks to, and it has been seen both ways.
 */
function credentialsFromBody(body: unknown, loginType: string, guid: string): CloudAccountRecord | null {
  if (!isRecord(body)) return null
  const container = body.user_info ?? body.userInfo
  if (!isRecord(container)) return null
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = container[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
  }
  const accessToken = pick('access_token', 'accessToken')
  const openid = pick('openid', 'openId', 'open_id')
  if (!accessToken || !openid) return null
  const expiresIn = Number(container.expires_in ?? container.expiresIn ?? 0)
  return {
    openid,
    label: tailOf(openid),
    loginType: loginType === 'WX' ? 'WX' : 'QC',
    accessToken,
    refreshToken: pick('refresh_token', 'refreshToken'),
    guid: pick('guid') || guid,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Math.floor(Date.now() / 1000) + expiresIn : 0,
    savedAt: Date.now(),
  }
}

/**
 * Exchange the callback for credentials. `redirect: 'manual'` is mandatory: the tokens come
 * back as `Set-Cookie` on a 302, and a followed redirect discards them.
 *
 * `guid` is the device id the exchange is filed under. The endpoint rejects the call with
 * `-109 RC_PARAMS_INVALID` when the header is missing, before it looks at the code at all
 * (measured 2026-11-27), so a value is always sent; callers that started the round pass the
 * guid they generated, everyone else gets a fresh one.
 */
export async function exchangeCallback(input: {
  callback: string
  loginType?: string
  state?: string
  guid?: string
  fetchImpl?: typeof fetch
}): Promise<CloudAccountRecord> {
  const parsed = parseCallback(input.callback)
  if (!parsed.code) throw new MarvisError(CODES.CONFIG, { detail: 'the callback has no code in it' })
  const loginType = (input.loginType ?? 'QC') === 'WX' ? 'WX' : 'QC'
  const query = new URLSearchParams({ login_type: loginType, code: parsed.code })
  const state = parsed.state || input.state || ''
  if (state) query.set('state', state)
  const deviceGuid = (input.guid ?? '').trim() || randomBytes(16).toString('hex')
  const doFetch = input.fetchImpl ?? fetch
  const response = await doFetch(`${CLOUD_LOGIN_CALLBACK}?${query.toString()}`, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36',
      'Ual-Access-Guid': deviceGuid,
    },
  })
  const record = credentialsFromSetCookie(response.headers, loginType, deviceGuid)
  if (record) return record
  // Some deployments answer 200 with the credentials in the body instead of a cookie jar; the
  // proxy this was modelled on accepts both shapes, so we do too.
  let detail = `login rejected (HTTP ${response.status})`
  try {
    const raw = (await response.text()).slice(0, 2000)
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      body = null
    }
    const fromBody = credentialsFromBody(body, loginType, deviceGuid)
    if (fromBody) return fromBody
    const match = /"code"\s*:\s*(-?\d+)/.exec(raw)
    if (match) detail = `login rejected (code ${match[1]})`
  } catch {
    /* body already consumed or unreadable */
  }
  throw new MarvisError(CODES.AUTH, { detail })
}

export function loginTypeId(loginType: string): string {
  return LOGIN_TYPE_ID[loginType] ?? '1'
}

/**
 * Sweep staging files left behind by writers that are no longer running.
 *
 * A staging file is a byte-for-byte copy of the vault, tokens included, so one that survives a
 * crash is a credential leak sitting in the user's state directory. It is only ever debris,
 * though, when its writer is gone: a file owned by this process may belong to a write that is
 * happening right now (the renewal loop persists one account while the console renames another),
 * and deleting it would fail that write for no reason.
 *
 * Only the `.tmp-` shape is considered. Everything else in the directory — other state files, a
 * user's own backup — is left exactly where it is.
 *
 * Runs best-effort: a state directory we cannot enumerate must not fail the caller. It is called
 * at plugin start, where a crashed predecessor's leftovers are the common case.
 */
export function discardStaging(options: CloudAccountsOptions = {}): void {
  const file = cloudAccountsPath(options)
  const dir = dirname(file)
  const prefix = `${file.slice(dir.length + 1)}.tmp-`
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const ownPrefix = `${prefix}${process.pid}-`
  for (const name of names) {
    if (!name.startsWith(prefix)) continue
    // Our own live staging file is not debris. Matched on the pid segment only, because the
    // random suffix differs per write and says nothing about ownership.
    if (name.startsWith(ownPrefix)) continue
    try {
      rmSync(join(dir, name), { force: true })
    } catch {
      /* a handle still open on Windows: the next start sweeps it */
    }
  }
}
