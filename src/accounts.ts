/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Multi-account store (`<stateDir>/accounts.json`, PLAN-v0.2 §2.8).
 *
 * Accounts are local Marvis gateway endpoints. The token is the only secret: it lives in
 * this 0600 state file and in memory, never in logs, docs or CLI output (`maskToken` is
 * applied by `list({mask:true})` and by every CLI renderer).
 *
 * Host policy: only `127.0.0.1` / `localhost`. A remote gateway is out of scope for v0.2 —
 * the plugin does not proxy Marvis credentials off-box and must not pretend to.
 *
 * Failover policy (enforced in `lib/adapter.js`): AUTH may rotate once (the bad account is
 * benched for 30 min); QUOTA does not rotate by default; RATE_LIMITED never rotates.
 *
 * Migrated verbatim from lib/accounts.js (v0.5.1) — behavior unchanged, types added.
 */
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

import { CODES, MarvisError } from './errors.js'
import { readState, stateDir, updateState } from './state-store.js'
import { maskToken } from './tokens.js'
import { isRecord } from './util.js'

export const ACCOUNTS_FILE = 'accounts.json'

/** How long an account whose credentials failed stays out of rotation (A06). */
export const AUTH_BENCH_MS = 30 * 60 * 1000

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

interface StoreOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  clock?: () => number
  /**
   * How long one read-modify-write may wait for the state lock file.
   *
   * Omitted in production: the 5 s default is the policy, and D130 pins it. It is lifted only by
   * tests that assert an invariant under artificial contention -- ten concurrent adds on a loaded
   * box measure the scheduler, not the lock, and a 5 s deadline turned that into a timeout after
   * 39 s of wall clock.
   */
  lockTimeoutMs?: number
}

interface LastError {
  code: string
  message: string
  at: string
}

interface WalletSnapshot {
  avail: number
  total: number
  used: number
  status: unknown
}

/** Full stored record (plaintext token; never exported without masking). */
interface AccountRecord {
  id: string
  label: string
  host: string
  port: number
  token: string
  tokenSource: string
  createdAt: string
  lastOkAt: string | null
  lastError: LastError | null
  wallet: WalletSnapshot | null
  benchedUntil: number
}

interface AccountState {
  version: number
  updatedAt: string
  activeId: string | null
  accounts: AccountRecord[]
}

/** Public view: every field of the record, with the token masked by default. */
type AccountView = AccountRecord

interface AddInput {
  label: string
  host: string
  port: number | string
  token: string
  tokenSource?: string
}

interface PickNextOptions {
  excludeIds?: string[]
  now?: number
}

interface ImportResult {
  added: number
  skipped: number
  failed: { label: string; reason: string }[]
  total: number
}

interface ImportRow {
  label?: unknown
  host?: unknown
  port?: unknown
  token?: unknown
  tokenSource?: unknown
}

interface ImportPayload {
  accounts?: unknown
}

function emptyState(now: number): AccountState {
  return { version: 1, updatedAt: new Date(now).toISOString(), activeId: null, accounts: [] }
}

function nowIso(now: number): string {
  return new Date(now).toISOString()
}

function normalizeHost(host: unknown): string {
  return String(host ?? '').trim().toLowerCase()
}

/** Narrow guard for a wallet-like object supplied to `markOk`. */
/** Narrow the error's `code`/`detail`/`message` fields read by `markError`/`importAll`. */
function errorFields(error: unknown): { code?: unknown; detail?: unknown; message?: unknown } {
  return isRecord(error) ? error : {}
}

export class AccountStore {
  declare home: string | undefined
  declare env: NodeJS.ProcessEnv
  declare clock: () => number
  declare lockTimeoutMs: number | undefined
  declare dir: string
  declare file: string

  constructor({ home, env = process.env, clock = Date.now, lockTimeoutMs }: StoreOptions = {}) {
    this.home = home
    this.env = env
    this.clock = clock
    this.lockTimeoutMs = lockTimeoutMs
    this.dir = stateDir({ home, env })
    this.file = join(this.dir, ACCOUNTS_FILE)
  }

  #read(): AccountState {
    const state = readState<AccountState>(this.file, emptyState(this.clock()))
    // A missing field is an older/emptier file; a field of the wrong type is a file we cannot
    // read. Treating the second as "no accounts" would be data loss, not tolerance: the next
    // write persists the empty list over whatever was there.
    if (state.accounts !== undefined && !Array.isArray(state.accounts)) {
      throw new MarvisError(CODES.STATE_CORRUPT, { detail: `${this.file}: accounts is not an array` })
    }
    if (!Array.isArray(state.accounts)) state.accounts = []
    return state
  }

  /**
   * Serialized read-modify-write under `<file>.lock`.
   */
  async #update(mutate: (state: AccountState) => AccountState): Promise<AccountState> {
    return updateState<AccountState>(
      this.file,
      emptyState(this.clock()),
      (state) => {
        if (state.accounts !== undefined && !Array.isArray(state.accounts)) {
          throw new MarvisError(CODES.STATE_CORRUPT, {
            detail: `${this.file}: accounts is not an array`,
          })
        }
        if (!Array.isArray(state.accounts)) state.accounts = []
        state.version = 1
        state.updatedAt = nowIso(this.clock())
        return mutate(state)
      },
      this.lockTimeoutMs === undefined ? {} : { timeoutMs: this.lockTimeoutMs },
    )
  }

  #view(account: AccountRecord, mask: boolean): AccountView {
    return { ...account, token: mask ? maskToken(account.token) : account.token }
  }

  /** Created order, token masked by default. */
  list({ mask = true }: { mask?: boolean } = {}): AccountView[] {
    return this.#read().accounts.map((account) => this.#view(account, mask))
  }

  /** Full active record (token included) or `null`. */
  active(): AccountRecord | null {
    const state = this.#read()
    return state.accounts.find((account) => account.id === state.activeId) ?? null
  }

  /** Resolve by id first, then by unique label. */
  #resolve(state: AccountState, ref: string): AccountRecord {
    const text = String(ref ?? '').trim()
    if (!text) throw new MarvisError(CODES.NO_ACCOUNT, { detail: 'empty account ref' })
    const byId = state.accounts.find((account) => account.id === text)
    if (byId) return byId
    const byLabel = state.accounts.filter((account) => account.label === text)
    if (byLabel.length === 1) return byLabel[0]!
    if (byLabel.length > 1) {
      throw new MarvisError(CODES.CONFIG, { detail: `ambiguous label ${text}; use the account id` })
    }
    throw new MarvisError(CODES.NO_ACCOUNT, { detail: `no account ${text}` })
  }

  async add({ label, host, port, token, tokenSource = 'manual' }: AddInput = {} as AddInput): Promise<AccountView> {
    const cleanLabel = String(label ?? '').trim()
    if (!cleanLabel) throw new MarvisError(CODES.CONFIG, { detail: 'label is required' })
    const cleanHost = normalizeHost(host)
    if (!LOCAL_HOSTS.has(cleanHost)) {
      throw new MarvisError(CODES.CONFIG, { detail: `host must be 127.0.0.1 or localhost (got ${cleanHost || 'empty'})` })
    }
    const cleanPort = Number(port)
    if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
      throw new MarvisError(CODES.CONFIG, { detail: `port must be 1-65535 (got ${port})` })
    }
    const cleanToken = String(token ?? '').trim()
    if (!cleanToken) throw new MarvisError(CODES.CONFIG, { detail: 'token is required (stdin only)' })

    let created: AccountRecord | null = null
    await this.#update((state) => {
      if (state.accounts.some((account) => account.label === cleanLabel)) {
        throw new MarvisError(CODES.CONFIG, { detail: `label ${cleanLabel} already exists` })
      }
      created = {
        id: `acc_${randomBytes(6).toString('hex')}`,
        label: cleanLabel,
        host: cleanHost,
        port: cleanPort,
        token: cleanToken,
        tokenSource: String(tokenSource || 'manual'),
        createdAt: nowIso(this.clock()),
        lastOkAt: null,
        lastError: null,
        wallet: null,
        benchedUntil: 0,
      }
      state.accounts.push(created)
      if (!state.activeId) state.activeId = created.id
      return state
    })
    return this.#view(created!, true)
  }

  /** Set the active account by id or unique label. */
  async use(ref: string): Promise<AccountView> {
    let chosen: AccountRecord | null = null
    await this.#update((state) => {
      chosen = this.#resolve(state, ref)
      state.activeId = chosen.id
      return state
    })
    return this.#view(chosen!, true)
  }

  /** Remove an account; the active account needs `force`. */
  async remove(ref: string, { force = false }: { force?: boolean } = {}): Promise<AccountView> {
    let removed: AccountRecord | null = null
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      if (state.activeId === account.id && !force) {
        throw new MarvisError(CODES.CONFIG, { detail: `account ${account.label} is active; remove needs --force` })
      }
      state.accounts = state.accounts.filter((entry) => entry.id !== account.id)
      if (state.activeId === account.id) state.activeId = null
      removed = account
      return state
    })
    return this.#view(removed!, true)
  }

  /**
   * Record a successful health/wallet probe.
   */
  async markOk(ref: string, wallet?: unknown): Promise<void> {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      account.lastOkAt = nowIso(this.clock())
      account.lastError = null
      account.benchedUntil = 0
      if (wallet && typeof wallet === 'object') {
        const w = wallet as Record<string, unknown>
        account.wallet = {
          avail: Number(w.avail ?? 0),
          total: Number(w.total ?? 0),
          used: Number(w.used ?? 0),
          status: w.status ?? null,
        }
      }
      return state
    })
  }

  /**
   * Record a failure. Never touches `lastOkAt` (A05) and never stores the token.
   */
  async markError(ref: string, error?: unknown): Promise<void> {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      const err = errorFields(error)
      account.lastError = {
        code: String(err.code ?? 'MARVIS_ERROR'),
        message: String(err.detail ?? err.message ?? '').slice(0, 200),
        at: nowIso(this.clock()),
      }
      return state
    })
  }

  /** Bench an account for `ms` milliseconds from now. */
  async bench(ref: string, ms: number): Promise<void> {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      account.benchedUntil = this.clock() + Math.max(0, Number(ms) || 0)
      return state
    })
  }

  /** Next account that is not benched and not excluded (A06 rotation candidate). */
  pickNext({ excludeIds = [], now = this.clock() }: PickNextOptions = {}): AccountRecord | null {
    const excluded = new Set(excludeIds)
    const state = this.#read()
    return (
      state.accounts.find(
        (account) => !excluded.has(account.id) && Number(account.benchedUntil || 0) <= now,
      ) ?? null
    )
  }

  /**
   * Portable snapshot of the pool. Tokens are omitted by default — an export that silently
   * carried credentials would be a leak waiting for a shared screenshot.
   */
  exportAll({ includeTokens = false }: { includeTokens?: boolean } = {}) {
    const state = this.#read()
    const active = state.accounts.find((account) => account.id === state.activeId) ?? null
    return {
      format: 'dsh-connect-marvis/accounts',
      version: 1,
      exportedAt: nowIso(this.clock()),
      activeLabel: active ? active.label : null,
      accounts: state.accounts.map((account) => {
        const base = {
          label: account.label,
          host: account.host,
          port: account.port,
          tokenSource: account.tokenSource ?? 'manual',
          lastOkAt: account.lastOkAt ?? null,
          lastError: account.lastError ?? null,
          wallet: account.wallet ?? null,
        }
        return includeTokens ? { ...base, token: account.token } : { ...base, tokenMasked: maskToken(account.token) }
      }),
    }
  }

  /**
   * Merge (or replace) a pool snapshot. Each row goes through the same validation as `add()`.
   */
  async importAll(payload: unknown, { mode = 'merge' }: { mode?: 'merge' | 'replace' } = {}): Promise<ImportResult> {
    const source = isRecord(payload) ? (payload as ImportPayload) : undefined
    const rows: unknown[] = Array.isArray(source?.accounts) ? (source!.accounts as unknown[]) : []
    if (!rows.length) throw new MarvisError(CODES.CONFIG, { detail: 'import payload has no accounts' })
    if (mode !== 'merge' && mode !== 'replace') {
      throw new MarvisError(CODES.CONFIG, { detail: `unknown import mode ${mode}` })
    }
    const result: ImportResult = { added: 0, skipped: 0, failed: [], total: rows.length }
    if (mode === 'replace') {
      await this.#update((state) => {
        state.accounts = []
        state.activeId = null
        return state
      })
    }
    for (const raw of rows) {
      const row: ImportRow = isRecord(raw) ? (raw as ImportRow) : {}
      const token = typeof row.token === 'string' ? row.token.trim() : ''
      const label = String(row.label ?? '').trim() || `imported-${result.added + result.skipped + 1}`
      if (!token) {
        result.skipped += 1
        result.failed.push({ label, reason: 'no token in export (re-export with tokens)' })
        continue
      }
      const existing = this.#read().accounts.find((account) => account.label === label)
      if (existing && mode === 'merge') {
        result.skipped += 1
        continue
      }
      try {
        await this.add({ label, host: row.host as string, port: row.port as number | string, token, tokenSource: 'import' })
        result.added += 1
      } catch (error) {
        const err = errorFields(error)
        result.failed.push({ label, reason: (err.detail ?? err.message ?? 'invalid row') as string })
      }
    }
    return result
  }
}

export default AccountStore
