/**
 * Credit balance (`token.wallet`) and the pre-flight quota guard.
 *
 * Marvis returns all numbers as strings, and the ack payload is nested one level deeper
 * than `agent.run` (`data.data`). `openid` is an account identifier and is DROPPED here —
 * it must never reach a log, an error or the UI.
 *
 * Throttling: results are cached per endpoint for `quotaGuard.ttlMs` (default 60 s). A
 * cached read reuses the gateway-issued `requestId`, which is the observable proof that
 * no second socket was opened (docs/TEST-REPORT.md §MUST 7).
 */
import { CODES, MarvisError } from './errors.js'
import { Gateway } from './gateway.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const cache = new Map()

/** Persistent throttle so two separate CLI processes still share the 60 s window. */
function diskPath(home) {
  return join(home || process.env.DSH_HOME || join(homedir(), '.dsh'), 'marvis-wallet-cache.json')
}

function readDisk(home) {
  try {
    const file = diskPath(home)
    if (!existsSync(file)) return {}
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeDisk(home, key, entry) {
  try {
    const file = diskPath(home)
    mkdirSync(dirname(file), { recursive: true })
    const data = readDisk(home)
    data[key] = entry
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  } catch {
    /* cache is best-effort */
  }
}

/** @param {{host: string, port: number, token: string}} endpoint */
function keyOf({ host, port, token }) {
  return `${host}:${port}:${String(token).slice(0, 8)}`
}

/**
 * @param {{host?: string, port?: number, token: string, timeoutMs?: number,
 *          ttlMs?: number, force?: boolean, gatewayFactory?: Function}} input
 */
export async function getWallet({ host = '127.0.0.1', port = 10123, token, timeoutMs = 10000, ttlMs = 60000, force = false, gatewayFactory, home } = {}) {
  const key = keyOf({ host, port, token })
  const cached = cache.get(key)
  if (!force && cached && Date.now() - cached.at < ttlMs) {
    return { ...cached.wallet, cached: true, cachedAt: cached.at, requestId: cached.requestId }
  }
  if (!force) {
    const disk = readDisk(home)?.[key]
    if (disk && Date.now() - Number(disk.at ?? 0) < ttlMs) {
      cache.set(key, { wallet: disk.wallet, at: Number(disk.at), requestId: disk.requestId })
      return { ...disk.wallet, cached: true, cachedAt: Number(disk.at) || 0, requestId: disk.requestId }
    }
  }
  const makeGateway = gatewayFactory ?? ((options) => new Gateway(options))
  const gateway = makeGateway({ host, port, token, connectTimeoutMs: timeoutMs, ackTimeoutMs: timeoutMs })
  await gateway.connect()
  try {
    const { ack } = await gateway.request('token.wallet', {}, { timeoutMs })
    const raw = ack?.data ?? {}
    const wallet = normalizeWallet(raw)
    const entry = { wallet, at: Date.now(), requestId: ack?.request_id ?? null }
    cache.set(key, entry)
    writeDisk(home, key, entry)
    return { ...wallet, cached: false, requestId: entry.requestId }
  } finally {
    gateway.close()
  }
}

/**
 * Read-only view of the wallet cache (memory first, then disk). Never opens a socket.
 *
 * @param {{host?: string, port?: number, token?: string, home?: string, ttlMs?: number}} [input]
 * @returns {any|null} normalized wallet or null when unknown
 */
export function peekWalletCache({ host = '127.0.0.1', port = 10123, token, home, ttlMs = 0 } = {}) {
  if (!token) return null
  const key = keyOf({ host, port, token })
  const entry = cache.get(key) ?? readDisk(home)?.[key]
  if (!entry || !entry.wallet) return null
  if (ttlMs > 0 && Date.now() - Number(entry.at ?? 0) > ttlMs) return null
  return { ...entry.wallet, cached: true, cachedAt: Number(entry.at) || 0, requestId: entry.requestId ?? null }
}

/**
 * @param {Record<string, any>} raw
 */
export function normalizeWallet(raw = {}) {
  const toNumber = (value) => {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }
  return {
    avail: toNumber(raw.avail_tokens),
    total: toNumber(raw.total_tokens),
    used: toNumber(raw.used_tokens),
    frozen: toNumber(raw.frozen_tokens),
    saved: toNumber(raw.saved_tokens),
    status: Number(raw.status ?? 0) || 0,
  }
}

/**
 * Refuse the call before touching the gateway when the balance is under the threshold.
 * @param {{avail: number, minAvail?: number, locale?: 'en'|'zh-CN'}} input
 */
export function assertQuota({ avail, minAvail = 0 }) {
  if (Number.isFinite(minAvail) && minAvail > 0 && avail < minAvail) {
    throw new MarvisError(CODES.QUOTA, { detail: `avail=${avail} minAvail=${minAvail}` })
  }
}

/**
 * Derived wallet numbers shared by `stats`, `daily` and the model description (PLAN §2.9).
 *
 * `estimatedDaysLeft` only exists once at least two days were observed in the window —
 * extrapolating a week from a single busy day would be a made-up number, so it stays
 * `null` instead.
 *
 * @param {{avail: number, total: number, used: number}|null} wallet
 * @param {{avgDaily?: number, observedDays?: number, quotaLowPct?: number, now?: number}} [options]
 */
export function summarizeWallet(wallet, { avgDaily = 0, observedDays = 0, quotaLowPct = 5 } = {}) {
  if (!wallet || !Number.isFinite(Number(wallet.total)) || Number(wallet.total) <= 0) {
    return { remainingPct: null, estimatedDaysLeft: null, lowQuota: false }
  }
  const avail = Number(wallet.avail)
  const total = Number(wallet.total)
  const remainingPct = Math.round((avail / total) * 100 * 100) / 100
  const estimatedDaysLeft =
    observedDays >= 2 && Number.isFinite(avgDaily)
      ? Math.round((avail / Math.max(1, avgDaily)) * 100) / 100
      : null
  const threshold = Number.isFinite(Number(quotaLowPct)) ? Number(quotaLowPct) : 5
  return { remainingPct, estimatedDaysLeft, lowQuota: remainingPct < threshold }
}

/** Test helper: forget cached balances. */
export function resetWalletCache() {
  cache.clear()
}
