/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The cloud half of the diagnostics list (v1.15).
 *
 * The local checks in `web-routes-console.ts` answer "is the Marvis gateway healthy", which
 * stopped being the question once the console became cloud-only: a machine with no Marvis
 * client installed at all is a perfectly healthy install. These six verdicts describe the
 * vault the cloud provider actually reads.
 *
 * Split out of `web-routes-console.ts` for the same reason `fs-probe.ts` was: that module sits
 * against the 500-line structure gate, and this is a self-contained read of one file.
 *
 * Nothing here touches the network, and nothing here returns a credential: the only fields
 * that leave are counts, a whole-day figure, and whether an account can renew itself.
 */
import { listAccounts, type CloudAccountView } from './cloud-accounts.js'

export interface CloudFacts {
  accounts: number
  usable: number
  /** The openid the vault says is in use, or null when nothing is selected. */
  active: string | null
  /** Accounts that expire within the renewal window and still have a refresh token. */
  renewing: number
  /** Accounts that expire soon and cannot renew themselves any more. */
  stranded: number
  /** Accounts that have already expired. */
  expired: number
  /** Whole days until the closest expiry, or null when the vault is empty. */
  nearestDays: number | null
  /**
   * Whether the ticket-signing addon was found.
   *
   * `null` means "not probed" (hand-built facts in tests): the verdict then stays quiet
   * instead of claiming a machine is broken.
   */
  addon: { found: boolean; version: string | null } | null
  /**
   * Milliseconds left on the local risk-control cooldown, or 0.
   *
   * v1.21: the endpoint occasionally refuses the whole machine (403 / 4100404) while the
   * accounts are fine. The adapter backs off instead of retrying, and the console has to say
   * so — otherwise a paused plugin looks like a broken one.
   */
  riskPausedMs: number
  /**
   * The last risk-control window, if one happened recently (v1.24).
   *
   * `riskPausedMs` answers "am I blocked right now"; this answers "did this machine just
   * spend five hours blocked". After the 2026-12-01 outage the console showed a clean green
   * tick and no history, so "it works now" and "it never broke" looked identical.
   *
   * `null` means "not probed" (hand-built facts in tests) and stays silent.
   */
  riskWindow: { minutes: number; open: boolean; startedAt: number; endedAt: number; count: number } | null
}

/** A verdict before the hint table is applied; the console turns it into a `Check`. */
export interface CloudVerdict {
  id: string
  level: 'ok' | 'warn' | 'fail'
  label: string
  labelEn: string
  detail: string
}

/** Accounts without a refresh token that expire within this window are called out. */
export const STRANDED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Read the vault and reduce it to counts and ages. Throws only when the file cannot be read. */
export function cloudFacts(options: { home: string; env: NodeJS.ProcessEnv; now: number }): CloudFacts {
  const nowMs = options.now
  const day = 24 * 60 * 60 * 1000
  const state = listAccounts({ home: options.home, env: options.env, now: () => nowMs })
  const rows = state.accounts
  // `expiresAt` is unix seconds (advisory upstream), so every comparison has to scale it.
  const expiryMs = (row: CloudAccountView): number | null => (Number(row.expiresAt) > 0 ? Number(row.expiresAt) * 1000 : null)
  let usable = 0
  let renewing = 0
  let stranded = 0
  let expired = 0
  let nearest: number | null = null
  for (const row of rows) {
    if (row.expired) expired += 1
    else usable += 1
    const at = expiryMs(row)
    if (row.expired || at === null) continue
    if (row.hasRefresh) renewing += 1
    else if (at - nowMs < STRANDED_WINDOW_MS) stranded += 1
    if (nearest === null || at < nearest) nearest = at
  }
  return {
    accounts: rows.length,
    usable,
    active: state.active,
    renewing,
    stranded,
    expired,
    nearestDays: nearest === null ? null : Math.max(0, Math.round((nearest - nowMs) / day)),
    // Left for the console to fill: this module never touches the addon loader, so a bare
    // vault read stays a pure file read (and the unit tests keep no native dependency).
    addon: null,
    riskPausedMs: 0,
    // Filled by the console, like `addon`: this module never reads the state directory, so a
    // bare facts build stays a pure vault read.
    riskWindow: null,
  }
}

/**
 * The six cloud verdicts. `cloud === null` means the vault read threw, which is itself a
 * finding: it must not degrade into "the vault looks fine".
 */
export function cloudVerdicts(facts: CloudFacts | null | undefined): CloudVerdict[] {
  // Callers that build `BuildFacts` by hand (tests, older embedders) may omit the field; an
  // absent vault read is the same finding as a failed one, never a silently clean vault.
  const cloud = facts ?? null
  const verdicts: CloudVerdict[] = []

  // v1.21: a cooldown is not a fault in the install, but it *is* why the next message will
  // fail, so it must not be buried in a log.
  if (cloud !== null && Number(cloud.riskPausedMs) > 0) {
    const seconds = Math.ceil(Number(cloud.riskPausedMs) / 1000)
    verdicts.push({
      id: 'cloud.risk',
      level: 'warn',
      label: '风控退避',
      labelEn: 'Risk backoff',
      detail: `云端以风控码拒绝了最近的请求，正在退避 ${seconds} 秒；这与账号无关，期间不会发出请求`,
    })
  }

  // v1.24: the same event, after the fact. A blocking window that has already ended is not a
  // fault — but it IS the explanation for a bad afternoon, and burying it makes the next one
  // impossible to recognise. Only shown when a window actually happened.
  if (cloud !== null && cloud.riskWindow) {
    const w = cloud.riskWindow
    const span = w.minutes >= 60
      ? `${Math.floor(w.minutes / 60)} 小时 ${w.minutes % 60} 分`
      : `${w.minutes} 分钟`
    verdicts.push({
      id: 'cloud.riskHistory',
      level: w.open ? 'warn' : 'ok',
      label: w.open ? '风控中' : '上次风控',
      labelEn: w.open ? 'Risk blocked' : 'Last risk block',
      detail: w.open
        ? `本次已被风控 ${span}（${w.count} 次拒绝），还没有成功过；不要连续重试`
        : `上次被风控持续 ${span}（${w.count} 次拒绝），之后已恢复正常`,
    })
  }

  // v1.20: the addon signs every ticket. A vault full of live accounts is worthless without it,
  // and until now nothing in the console looked for the file at all.
  if (cloud !== null && cloud.addon !== null && cloud.addon !== undefined) {
    verdicts.push(
      cloud.addon.found
        ? {
            id: 'cloud.addon',
            level: 'ok',
            label: '出票组件',
            labelEn: 'Ticket addon',
            detail: `已找到 beacon_napi.node${cloud.addon.version ? `（${cloud.addon.version}）` : ''}`,
          }
        : {
            id: 'cloud.addon',
            level: 'fail',
            label: '出票组件',
            labelEn: 'Ticket addon',
            detail: '没有找到 beacon_napi.node；云端请求会失败。装一次 Marvis 客户端，或用 MARVIS_BEACON_ADDON 指向它',
          },
    )
  }

  if (cloud === null) {
    verdicts.push({
      id: 'cloud.vault',
      level: 'fail',
      label: '云端金库',
      labelEn: 'Cloud vault',
      detail: '读取云端账号库失败；文件可能损坏，可在「云端账号」页重新导入',
    })
  } else if (cloud.accounts === 0) {
    verdicts.push({
      id: 'cloud.vault',
      level: 'warn',
      label: '云端金库',
      labelEn: 'Cloud vault',
      detail: '云端账号库是空的；用「QQ 登录」「微信登录」或从客户端导入一个账号',
    })
  } else {
    verdicts.push({
      id: 'cloud.vault',
      level: 'ok',
      label: '云端金库',
      labelEn: 'Cloud vault',
      detail: `云端账号库有 ${cloud.accounts} 个账号`,
    })
  }

  if (cloud === null) {
    verdicts.push({ id: 'cloud.usable', level: 'warn', label: '可用账号', labelEn: 'Usable accounts', detail: '云端账号库读取失败，无法判断可用账号' })
  } else if (cloud.usable === 0) {
    verdicts.push({
      id: 'cloud.usable',
      level: 'fail',
      label: '可用账号',
      labelEn: 'Usable accounts',
      detail: `${cloud.accounts} 个账号全部过期；重新登录其中一个即可恢复`,
    })
  } else {
    verdicts.push({
      id: 'cloud.usable',
      level: 'ok',
      label: '可用账号',
      labelEn: 'Usable accounts',
      detail: `${cloud.usable}/${cloud.accounts} 个账号仍可用（${cloud.expired} 个已过期）`,
    })
  }

  if (cloud === null) {
    verdicts.push({ id: 'cloud.renewal', level: 'warn', label: '续期窗口', labelEn: 'Renewal window', detail: '云端账号库读取失败，无法判断到期时间' })
  } else if (cloud.accounts === 0) {
    verdicts.push({ id: 'cloud.renewal', level: 'warn', label: '续期窗口', labelEn: 'Renewal window', detail: '还没有账号，续期无从谈起' })
  } else if (cloud.stranded > 0) {
    verdicts.push({
      id: 'cloud.renewal',
      level: 'warn',
      label: '续期窗口',
      labelEn: 'Renewal window',
      detail: `${cloud.stranded} 个账号 ${cloud.nearestDays ?? '?'} 天内到期且没有 refresh token，到期后只能重新登录`,
    })
  } else if (cloud.expired > 0) {
    verdicts.push({
      id: 'cloud.renewal',
      level: 'warn',
      label: '续期窗口',
      labelEn: 'Renewal window',
      detail: `${cloud.expired} 个账号已过期；其余最近的在 ${cloud.nearestDays ?? '?'} 天后到期`,
    })
  } else {
    verdicts.push({
      id: 'cloud.renewal',
      level: 'ok',
      label: '续期窗口',
      labelEn: 'Renewal window',
      detail: `最近的在 ${cloud.nearestDays ?? '?'} 天后到期，可自动续期`,
    })
  }

  if (cloud === null) {
    verdicts.push({ id: 'cloud.credits', level: 'warn', label: '云端积分', labelEn: 'Cloud credits', detail: '云端账号库读取失败，积分未读取' })
  } else if (cloud.usable === 0) {
    verdicts.push({ id: 'cloud.credits', level: 'warn', label: '云端积分', labelEn: 'Cloud credits', detail: '没有可用账号，积分无法读取' })
  } else {
    verdicts.push({
      id: 'cloud.credits',
      level: 'ok',
      label: '云端积分',
      labelEn: 'Cloud credits',
      detail: `${cloud.usable} 个可用账号的积分显示在「云端账号」页`,
    })
  }

  // Which account the next cloud request will use. A vault with accounts but no active one
  // still cannot answer, so this is a verdict of its own rather than a caption.
  if (cloud === null) {
    verdicts.push({ id: 'cloud.active', level: 'warn', label: '当前账号', labelEn: 'Active account', detail: '云端账号库读取失败，无法判断当前账号' })
  } else if (cloud.accounts === 0) {
    verdicts.push({ id: 'cloud.active', level: 'warn', label: '当前账号', labelEn: 'Active account', detail: '还没有账号可用' })
  } else if (!cloud.active) {
    verdicts.push({
      id: 'cloud.active',
      level: 'warn',
      label: '当前账号',
      labelEn: 'Active account',
      detail: `${cloud.accounts} 个账号里没有选中任何一个；在「云端账号」页点一行即可选定`,
    })
  } else {
    const tail = cloud.active.length > 4 ? cloud.active.slice(-4) : cloud.active
    verdicts.push({
      id: 'cloud.active',
      level: cloud.usable > 0 ? 'ok' : 'warn',
      label: '当前账号',
      labelEn: 'Active account',
      detail: `当前使用尾号 ${tail} 的账号`,
    })
  }

  return verdicts
}
