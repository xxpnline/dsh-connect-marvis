/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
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
import { isRecord } from './util.js'

interface NormalizedWallet {
  avail: number
  total: number
  used: number
  frozen: number
  saved: number
  status: number
}

interface CacheEntry {
  wallet: NormalizedWallet
  at: number
  requestId: string | null
}

interface DiskEntry {
  wallet?: unknown
  at?: unknown
  requestId?: unknown
  [key: string]: unknown
}

interface Endpoint {
  host: string
  port: number
  token?: string
}

interface GatewayCtorOptions {
  host?: string
  port?: number
  token: string
  connectTimeoutMs?: number
  ackTimeoutMs?: number
}

/** Structural surface borrowed from Gateway so injected fakes (FakeGateway) stay assignable. */
interface WalletGateway {
  connect(): Promise<unknown>
  request(event: string, payload: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<unknown>
  close(): void
}

type WalletGatewayFactory = (options: GatewayCtorOptions) => WalletGateway

interface GetWalletInput {
  host?: string
  port?: number
  token?: string
  timeoutMs?: number
  ttlMs?: number
  force?: boolean
  gatewayFactory?: WalletGatewayFactory
  home?: string
}

interface WalletView extends NormalizedWallet {
  cached: boolean
  cachedAt?: number
  requestId: string | null
}

interface PeekInput {
  host?: string
  port?: number
  token?: string
  home?: string
  ttlMs?: number
}

interface AckShape {
  data?: unknown
  request_id?: unknown
  [key: string]: unknown
}

interface RequestResult {
  ack?: AckShape
  [key: string]: unknown
}

const cache = new Map<string, CacheEntry>()

/** Persistent throttle so two separate CLI processes still share the 60 s window. */
function diskPath(home?: string): string {
  return join(home || process.env.DSH_HOME || join(homedir(), '.dsh'), 'marvis-wallet-cache.json')
}

function readDisk(home?: string): Record<string, unknown> {
  try {
    const file = diskPath(home)
    if (!existsSync(file)) return {}
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeDisk(home: string | undefined, key: string, entry: CacheEntry): void {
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

function keyOf({ host, port, token }: Endpoint): string {
  return `${host}:${port}:${String(token).slice(0, 8)}`
}

export async function getWallet({ host = '127.0.0.1', port = 10123, token, timeoutMs = 10000, ttlMs = 60000, force = false, gatewayFactory, home }: GetWalletInput = {}): Promise<WalletView> {
  const key = keyOf({ host, port, token })
  const cached = cache.get(key)
  if (!force && cached && Date.now() - cached.at < ttlMs) {
    return { ...cached.wallet, cached: true, cachedAt: cached.at, requestId: cached.requestId }
  }
  if (!force) {
    const diskRaw = readDisk(home)[key]
    const disk = isRecord(diskRaw) ? (diskRaw as DiskEntry) : undefined
    if (disk && Date.now() - Number(disk.at ?? 0) < ttlMs) {
      const at = Number(disk.at)
      const wallet = (isRecord(disk.wallet) ? disk.wallet : {}) as unknown as NormalizedWallet
      const requestId = disk.requestId as string | null
      cache.set(key, { wallet, at, requestId })
      return { ...wallet, cached: true, cachedAt: at || 0, requestId }
    }
  }
  const makeGateway: WalletGatewayFactory = gatewayFactory ?? ((options) => new Gateway(options))
  const gateway = makeGateway({ host, port, token: token!, connectTimeoutMs: timeoutMs, ackTimeoutMs: timeoutMs })
  await gateway.connect()
  try {
    const response: unknown = await gateway.request('token.wallet', {}, { timeoutMs })
    const ack: AckShape = isRecord(response) ? (isRecord(response.ack) ? (response.ack as AckShape) : {}) : {}
    const raw: Record<string, unknown> = isRecord(ack.data) ? ack.data : {}
    const wallet = normalizeWallet(raw)
    const entry: CacheEntry = { wallet, at: Date.now(), requestId: typeof ack.request_id === 'string' ? ack.request_id : null }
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
 * @returns normalized wallet or null when unknown
 */
export function peekWalletCache({ host = '127.0.0.1', port = 10123, token, home, ttlMs = 0 }: PeekInput = {}): WalletView | null {
  if (!token) return null
  const key = keyOf({ host, port, token })
  const raw = cache.get(key) ?? readDisk(home)[key]
  const entry = isRecord(raw) ? (raw as DiskEntry) : undefined
  if (!entry || !entry.wallet) return null
  if (ttlMs > 0 && Date.now() - Number(entry.at ?? 0) > ttlMs) return null
  const wallet = (isRecord(entry.wallet) ? entry.wallet : {}) as unknown as NormalizedWallet
  return { ...wallet, cached: true, cachedAt: Number(entry.at) || 0, requestId: typeof entry.requestId === 'string' ? entry.requestId : null }
}

export function normalizeWallet(raw: Record<string, unknown> = {}): NormalizedWallet {
  const toNumber = (value: unknown): number => {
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
 */
export function assertQuota({ avail, minAvail = 0 }: { avail: number; minAvail?: number; locale?: 'en' | 'zh-CN' }): void {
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
 */
export function summarizeWallet(wallet: { avail: number; total: number; used: number } | null, { avgDaily = 0, observedDays = 0, quotaLowPct = 5 }: { avgDaily?: number; observedDays?: number; quotaLowPct?: number; now?: number } = {}): { remainingPct: number | null; estimatedDaysLeft: number | null; lowQuota: boolean } {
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
export function resetWalletCache(): void {
  cache.clear()
}
