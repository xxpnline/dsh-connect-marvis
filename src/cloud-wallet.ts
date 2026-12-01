/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Per-account credit readings from the cloud endpoint (v1.15).
 *
 * The vault only knows who is logged in, not how much each login has left. The cloud side
 * answers that at `POST /v3/marvis_get_wallet`, signed the same way the renewal endpoint is
 * (`md5(body + timestampMs + accessKey + nonce)`), and it answers per credential — which is
 * exactly what the cloud account panel needs: one number per row, not one global balance.
 *
 * Provenance: `cap/wallet.py` in the public MIT implementation
 * <https://github.com/yy158358/Marvis-proxy-public> at commit
 * `219056ee4372a983613437707e95dd141d32219a`. The payload's numbers arrive as STRINGS
 * (`"total_tokens": "10000000"`), so every field goes through a number parser.
 *
 * Rules here:
 *   1. One bad account never fails the batch — its row carries `ok: false` and a reason.
 *   2. Results are cached per token for `WALLET_TTL_MS`; the panel polls, the endpoint does not.
 *   3. Nothing but the openid tail, the numbers and the reason leaves this module.
 */
import { createHash } from 'node:crypto'
import {
  credentialsFromAccount,
  readCloudAccounts,
  tailOf,
  type CloudAccountRecord,
  type CloudAccountsOptions,
} from './cloud-accounts.js'
import { refreshAccessKey, refreshNonce } from './cloud-refresh.js'
import { safeMessage } from './web-routes-util.js'

/** The endpoint path; the host is the same one renewal uses. */
export const CLOUD_WALLET_PATH = '/v3/marvis_get_wallet'
export const CLOUD_WALLET_BASE = 'https://yybadaccess.3g.qq.com'
export const CLOUD_WALLET_BUSINESS_ID = 'marvis_client'
/** Sixty seconds, same as the reference implementation: the endpoint can take ten seconds. */
export const WALLET_TTL_MS = 60000

/**
 * How many credit reads may be in flight at once (v1.24.10).
 *
 * The sweep walks the whole vault. `Promise.all` over eight accounts opened eight authenticated
 * requests inside the same millisecond — from the same machine whose request density is what the
 * risk layer counts, and re-opened on every forced refresh (the panel's refresh button bypasses
 * the TTL cache). Two is the compromise: four rounds for eight accounts, but the first paint of
 * the overview still never waits more than two round trips.
 *
 * One would also bound the burst, and would make a cold overview take eight sequential round
 * trips; the endpoint answers a wallet read in well under a second, so two is enough to keep it
 * honest without making the panel feel broken.
 */
export const WALLET_CONCURRENCY = 2
/** Ceiling for one wallet call; the panel polls this route, so a hang cannot be left unbounded. */
export const WALLET_TIMEOUT_MS = 15000

/** The request body the endpoint expects; an empty object, sent verbatim into the signature. */
export function walletBody(): string {
  return '{}'
}

/** `md5(body + timestampMs + accessKey + nonce)` — lowercase hex. */
export function walletSignature(
  body: string,
  timestampMs: number,
  nonce: string,
  accessKey: string = refreshAccessKey(),
): string {
  return createHash('md5').update(`${body}${timestampMs}${accessKey}${nonce}`).digest('hex')
}

const LOGIN_TYPE_NUM: Record<string, string> = { QC: '1', WX: '2' }

export interface WalletCredentials {
  openid: string
  accessToken: string
  guid: string
  loginType: string
}

export function walletHeaders(
  credentials: WalletCredentials,
  timestampMs: number,
  nonce: string,
): Record<string, string> {
  const body = walletBody()
  return {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: '*/*',
    'Ual-Access-Businessid': CLOUD_WALLET_BUSINESS_ID,
    'Ual-Access-Timestamp': String(timestampMs),
    'Ual-Access-Nonce': nonce,
    'Ual-Access-Signature': walletSignature(body, timestampMs, nonce),
    'Ual-Access-Openid': credentials.openid,
    'Ual-Access-Access-Token': credentials.accessToken,
    'Ual-Access-Login-Type': LOGIN_TYPE_NUM[credentials.loginType] ?? '2',
    'Ual-Access-Guid': credentials.guid,
  }
}

/** One account's reading, as the panel shows it. */
export interface AccountWallet {
  openid: string
  tail: string
  ok: boolean
  total: number
  used: number
  avail: number
  frozen: number
  /** `used / total` as a percentage with one decimal, or null when total is zero. */
  percent: number | null
  /** The endpoint's own `status` field (1 = normal). */
  status: number | null
  reason: string
}

interface WalletPayload {
  code?: number | string
  msg?: string
  data?: {
    total_tokens?: unknown
    used_tokens?: unknown
    avail_tokens?: unknown
    frozen_tokens?: unknown
    status?: unknown
  }
}

function toNum(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

/** Turn a raw endpoint answer into one account's reading; never throws on shape. */
export function parseWalletResponse(payload: WalletPayload | null, credentials: WalletCredentials): AccountWallet {
  const base = { openid: credentials.openid, tail: tailOf(credentials.openid) }
  const code = toNum(payload?.code)
  if (!payload || code !== 0) {
    return {
      ...base,
      ok: false,
      total: 0,
      used: 0,
      avail: 0,
      frozen: 0,
      percent: null,
      status: null,
      reason: payload?.msg ? String(payload.msg) : `code=${payload?.code ?? 'none'}`,
    }
  }
  const data = payload.data ?? {}
  const total = toNum(data.total_tokens)
  const used = toNum(data.used_tokens)
  const avail = toNum(data.avail_tokens)
  const frozen = toNum(data.frozen_tokens)
  const status = data.status === undefined || data.status === null ? null : toNum(data.status)
  return {
    ...base,
    ok: true,
    total,
    used,
    avail,
    frozen,
    // `percent` drives the bar width in the panel. `used` can exceed `total` (a top-up the
    // endpoint has not applied yet reports avail from a different snapshot), and an unclamped
    // 180% turns into a bar twice the width of its track. Clamped like every other reading.
    percent: total > 0 ? Math.min(100, Math.max(0, Math.round((used * 1000) / total) / 10)) : null,
    status,
    reason: '',
  }
}

export interface WalletDeps {
  fetchImpl?: typeof fetch
  baseUrl?: string
  now?: () => number
  random?: () => number
}

/** Read one account's credits. Resolves to `ok: false` for transport and parse failures. */
export async function fetchAccountWallet(
  record: CloudAccountRecord,
  deps: WalletDeps = {},
): Promise<AccountWallet> {
  const credentials = credentialsFromAccount(record)
  const nowMs = Number((deps.now ?? Date.now)())
  const nonce = refreshNonce(deps.random ?? Math.random)
  const fetchImpl = deps.fetchImpl ?? fetch
  let text: string
  let httpStatus = 0
  try {
    const response = await fetchImpl(`${deps.baseUrl ?? CLOUD_WALLET_BASE}${CLOUD_WALLET_PATH}`, {
      method: 'POST',
      headers: walletHeaders(credentials, nowMs, nonce),
      body: walletBody(),
      // The endpoint normally answers in a second, but a hung wallet call used to hold the whole
      // `/marvis/cloud-wallets` route (and the panel poll behind it) open with no ceiling at all.
      signal: AbortSignal.timeout(WALLET_TIMEOUT_MS),
    })
    httpStatus = response.status
    text = await response.text()
  } catch (err) {
    return { ...parseWalletResponse(null, credentials), reason: safeMessage(err) }
  }
  if (httpStatus >= 400) {
    // A 500 with an HTML body used to be parsed as `code: undefined` and reported as "code=none",
    // which reads like a protocol surprise instead of "the server is down".
    return { ...parseWalletResponse(null, credentials), reason: `HTTP ${httpStatus}: ${text.slice(0, 80)}` }
  }
  let payload: WalletPayload | null = null
  try {
    payload = JSON.parse(text) as WalletPayload
  } catch {
    return { ...parseWalletResponse(null, credentials), reason: `not JSON: ${text.slice(0, 80)}` }
  }
  return parseWalletResponse(payload, credentials)
}

interface CacheEntry {
  at: number
  wallet: AccountWallet
  token: string
}

const CACHE = new Map<string, CacheEntry>()

/** Test seam: drop the process-wide cache between cases. */
export function resetWalletCache(): void {
  CACHE.clear()
}

export interface CloudWalletReport {
  ok: true
  checkedAt: number
  /** Which account the cloud provider would use right now. */
  active: string | null
  accounts: AccountWallet[]
}

export interface CloudWalletOptions extends CloudAccountsOptions, WalletDeps {
  /** Bypass the TTL cache (the panel's explicit refresh). */
  force?: boolean
  /**
   * Cache lifetime in ms. Defaults to `WALLET_TTL_MS`; v1.20.2 wires `config.usageRefreshMs`
   * here so the settings field stops being decorative (audit-docs F8).
   */
  ttlMs?: number
}

/**
 * Read every vaulted account's credits, in parallel, with a per-token TTL cache.
 *
 * The vault read is separate from the network reads so a corrupt vault reports as a read
 * error rather than as "every account is dead".
 */
export async function cloudWalletReport(options: CloudWalletOptions = {}): Promise<CloudWalletReport> {
  const state = readCloudAccounts(options)
  const nowMs = Number((options.now ?? Date.now)())
  const ttl = Number(options.ttlMs)
  const life = Number.isFinite(ttl) && ttl > 0 ? ttl : WALLET_TTL_MS
  const accounts = await mapWithLimit(state.accounts, WALLET_CONCURRENCY, async (record) => {
    const cached = CACHE.get(record.openid)
    if (!options.force && cached && cached.token === record.accessToken && nowMs - cached.at < life) {
      return cached.wallet
    }
    const wallet = await fetchAccountWallet(record, options)
    CACHE.set(record.openid, { at: nowMs, wallet, token: record.accessToken })
    return wallet
  })
  return { ok: true, checkedAt: nowMs, active: state.active, accounts }
}

/**
 * `Array.prototype.map` with a ceiling on how many promises are outstanding (v1.24.10).
 *
 * Order is preserved — the panel prints the vault's order, and an unordered result would make
 * two accounts swap rows between refreshes. A rejection propagates after the in-flight work
 * settles, so one bad account cannot leave the caller's process holding sockets open.
 */
export async function mapWithLimit<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const size = Math.max(1, Math.min(Math.floor(limit) || 1, items.length || 1))
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      // `noUncheckedIndexedAccess` makes `items[index]` `T | undefined` even though the bounds
      // check above proves it exists; read it once and narrow, rather than widening the signature.
      const item = items[index]
      if (item === undefined) return
      out[index] = await run(item, index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, () => worker()))
  return out
}
