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
 */
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

import { CODES, MarvisError } from './errors.js'
import { readState, stateDir, updateState } from './state-store.js'
import { maskToken } from './tokens.js'

export const ACCOUNTS_FILE = 'accounts.json'

/** How long an account whose credentials failed stays out of rotation (A06). */
export const AUTH_BENCH_MS = 30 * 60 * 1000

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

/** @param {number} now */
function emptyState(now) {
  return { version: 1, updatedAt: new Date(now).toISOString(), activeId: null, accounts: [] }
}

/** @param {number} now */
function nowIso(now) {
  return new Date(now).toISOString()
}

/** @param {string} host */
function normalizeHost(host) {
  return String(host ?? '').trim().toLowerCase()
}

export class AccountStore {
  /**
   * @param {{home?: string, env?: NodeJS.ProcessEnv, clock?: () => number}} [options]
   */
  constructor({ home, env = process.env, clock = Date.now } = {}) {
    this.home = home
    this.env = env
    this.clock = clock
    this.dir = stateDir({ home, env })
    this.file = join(this.dir, ACCOUNTS_FILE)
  }

  /** @returns {{version: number, updatedAt: string, activeId: string|null, accounts: any[]}} */
  #read() {
    const state = readState(this.file, emptyState(this.clock()))
    if (!Array.isArray(state.accounts)) state.accounts = []
    return state
  }

  /**
   * Serialized read-modify-write under `<file>.lock`.
   *
   * @param {(state: any) => any} mutate
   */
  async #update(mutate) {
    return updateState(this.file, emptyState(this.clock()), (state) => {
      if (!Array.isArray(state.accounts)) state.accounts = []
      state.version = 1
      state.updatedAt = nowIso(this.clock())
      return mutate(state)
    })
  }

  /** @param {any} account @param {boolean} mask */
  #view(account, mask) {
    return { ...account, token: mask ? maskToken(account.token) : account.token }
  }

  /**
   * @param {{mask?: boolean}} [options]
   * @returns {any[]} created order, token masked by default
   */
  list({ mask = true } = {}) {
    return this.#read().accounts.map((account) => this.#view(account, mask))
  }

  /** Full active record (token included) or `null`. */
  active() {
    const state = this.#read()
    return state.accounts.find((account) => account.id === state.activeId) ?? null
  }

  /** @param {string} ref id or label */
  #resolve(state, ref) {
    const text = String(ref ?? '').trim()
    if (!text) throw new MarvisError(CODES.NO_ACCOUNT, { detail: 'empty account ref' })
    const byId = state.accounts.find((account) => account.id === text)
    if (byId) return byId
    const byLabel = state.accounts.filter((account) => account.label === text)
    if (byLabel.length === 1) return byLabel[0]
    if (byLabel.length > 1) {
      throw new MarvisError(CODES.CONFIG, { detail: `ambiguous label ${text}; use the account id` })
    }
    throw new MarvisError(CODES.NO_ACCOUNT, { detail: `no account ${text}` })
  }

  /**
   * @param {{label: string, host: string, port: number|string, token: string, tokenSource?: string}} input
   */
  async add({ label, host, port, token, tokenSource = 'manual' } = {}) {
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

    let created = null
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
    return this.#view(created, true)
  }

  /**
   * @param {string} ref id or unique label
   * @param {{force?: boolean}} [options]
   */
  async use(ref) {
    let chosen = null
    await this.#update((state) => {
      chosen = this.#resolve(state, ref)
      state.activeId = chosen.id
      return state
    })
    return this.#view(chosen, true)
  }

  /**
   * @param {string} ref id or unique label
   * @param {{force?: boolean}} [options]
   */
  async remove(ref, { force = false } = {}) {
    let removed = null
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
    return this.#view(removed, true)
  }

  /**
   * Record a successful health/wallet probe.
   *
   * @param {string} ref
   * @param {any} [wallet]
   */
  async markOk(ref, wallet) {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      account.lastOkAt = nowIso(this.clock())
      account.lastError = null
      account.benchedUntil = 0
      if (wallet && typeof wallet === 'object') {
        account.wallet = {
          avail: Number(wallet.avail ?? 0),
          total: Number(wallet.total ?? 0),
          used: Number(wallet.used ?? 0),
          status: wallet.status ?? null,
        }
      }
      return state
    })
  }

  /**
   * Record a failure. Never touches `lastOkAt` (A05) and never stores the token.
   *
   * @param {string} ref
   * @param {any} error
   */
  async markError(ref, error) {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      account.lastError = {
        code: String(error?.code ?? 'MARVIS_ERROR'),
        message: String(error?.detail ?? error?.message ?? '').slice(0, 200),
        at: nowIso(this.clock()),
      }
      return state
    })
  }

  /**
   * @param {string} ref
   * @param {number} ms
   */
  async bench(ref, ms) {
    await this.#update((state) => {
      const account = this.#resolve(state, ref)
      account.benchedUntil = this.clock() + Math.max(0, Number(ms) || 0)
      return state
    })
  }

  /**
   * Next account that is not benched and not excluded (A06 rotation candidate).
   *
   * @param {{excludeIds?: string[], now?: number}} [options]
   * @returns {any|null} full record (token included) or null
   */
  pickNext({ excludeIds = [], now = this.clock() } = {}) {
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
   * carried credentials would be a leak waiting for a shared screenshot; the caller must ask
   * for them explicitly and the console warns before it does.
   *
   * @param {{includeTokens?: boolean}} [options]
   */
  exportAll({ includeTokens = false } = {}) {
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
   * Merge (or replace) a pool snapshot. Each row goes through the same validation as `add()`,
   * so a bad host or a ragged token is rejected row by row instead of half-importing silently.
   *
   * @param {any} payload
   * @param {{mode?: 'merge'|'replace'}} [options]
   * @returns {Promise<{added: number, skipped: number, failed: {label: string, reason: string}[], total: number}>}
   */
  async importAll(payload, { mode = 'merge' } = {}) {
    const rows = Array.isArray(payload?.accounts) ? payload.accounts : []
    if (!rows.length) throw new MarvisError(CODES.CONFIG, { detail: 'import payload has no accounts' })
    if (mode !== 'merge' && mode !== 'replace') {
      throw new MarvisError(CODES.CONFIG, { detail: `unknown import mode ${mode}` })
    }
    const result = { added: 0, skipped: 0, failed: [], total: rows.length }
    if (mode === 'replace') {
      await this.#update((state) => {
        state.accounts = []
        state.activeId = null
        return state
      })
    }
    for (const row of rows) {
      const token = typeof row?.token === 'string' ? row.token.trim() : ''
      const label = String(row?.label ?? '').trim() || `imported-${result.added + result.skipped + 1}`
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
        await this.add({ label, host: row?.host, port: row?.port, token, tokenSource: 'import' })
        result.added += 1
      } catch (error) {
        result.failed.push({ label, reason: error?.detail ?? error?.message ?? 'invalid row' })
      }
    }
    return result
  }
}

export default AccountStore
