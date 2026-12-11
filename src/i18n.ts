/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * i18n: zh-CN / en dictionaries + locale resolution.
 *
 * Priority (documented in docs/INSTALL.md):
 *   1. explicit `--lang zh|en` (CLI)
 *   2. `config.locale` when it is not `auto` (`zh-CN`|`en`)
 *   3. DSH user settings `locale.preference` (`zh`|`en`) read from `<DSH_HOME>/settings.json`
 *   4. `Intl.DateTimeFormat().resolvedOptions().locale` — `zh*` → zh-CN, everything else → en
 *
 * DSH has no `DSH_LOCALE` environment variable; we never read one.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isRecord } from './util.js'

export const LOCALES = Object.freeze(['zh-CN', 'en'])

type Locale = 'zh-CN' | 'en'

/** Narrow an arbitrary string to the two supported locales, without changing the membership test. */
function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value)
}

const DICT = {
  'zh-CN': {
    providerName: 'Marvis（本机管家）',
    providerDescription: '本机 Marvis gateway：省心组合 + 积分额度',
    defaultModelName: '省心组合（本机 gateway）',
    defaultModelDescription: '由本机 Marvis gateway 自动选择模型；与云端「省心组合（自动路由）」是同一条自动路由。',
    quotaDescription: '余额 {avail}/{total} credits（已用 {used}）',
    doctorOk: 'Marvis provider 正常',
    doctorFailed: 'Marvis provider 检查失败',
    walletOk: '额度读取成功',
    loginHint: '请先启动 Marvis，并确认 9222 调试端口可用；随后可运行 `dsh-connect-marvis login` 自动发现 token。',
    tokenMasked: 'token 已获取：{mask}（来源 {source}）',
    usageHint: '用法：dsh-connect-marvis <doctor|wallet|models|login|identity|accounts|stats|daily|version> [--json] [--lang zh|en]',
    identityLabel: '账号：',
    identityTypeLabel: '登录方式：',
    identityOpenidLabel: 'openid：',
    identityExpiresLabel: 'token 到期：',
    identityNoNickname: '（未设置昵称）',
    identityLoggedOut: '本机 Marvis 已启动，但当前没有登录账号。请先在 Marvis 客户端登录。',
    identityUnavailable: '读不到本机登录态（{reason}）。若 Marvis 未运行，请先启动它；若要自动识别账号，需要以 --remote-debugging-port=9222 启动。',
    unknownCommand: '未知命令：{cmd}',
    cdpBroken: 'CDP 不可用（{detail}）',
    gatewayBroken: 'gateway 不可用（{detail}）',
    modelsOk: '模型目录读取成功（{count} 个）',
    accountsEmpty: '暂无账号（先运行 accounts add）',
    accountsAdded: '已添加账号 {label}',
    accountsActive: '当前账号 {label}',
    accountsRemoved: '已删除账号 {label}',
    accountsTestOk: '账号 {label} 正常',
    statsOk: '额度与用量',
    dailyCreated: '已生成当日快照',
    dailyExists: '当日快照已存在（未覆盖）',
    statsSource: '数据来源 {source}，近 {days} 天 {last7} tokens',
    checkinUnsupported: '每日签到：Marvis 无签到接口',
  },
  en: {
    providerName: 'Marvis (local assistant)',
    providerDescription: 'Local Marvis gateway: smart mix + credit balance',
    defaultModelName: 'Smart mix (local gateway)',
    // Round 2 (reviewer F4): the cloud catalogue names are hard-coded Chinese and do not follow
    // the locale, so quoting an English slot name here sent English users looking for a row that
    // does not exist. The sentence now names the row by what it DOES, which is true in both
    // languages, instead of quoting a string that only exists in one of them.
    defaultModelDescription: 'The local Marvis gateway picks the model; the cloud provider has the same auto-route as its default slot.',
    quotaDescription: 'Balance {avail}/{total} credits (used {used})',
    doctorOk: 'Marvis provider is healthy',
    doctorFailed: 'Marvis provider check failed',
    walletOk: 'Wallet read successfully',
    loginHint: 'Start Marvis, keep CDP on port 9222, then run `dsh-connect-marvis login` to discover the token.',
    tokenMasked: 'token acquired: {mask} (source {source})',
    usageHint: 'Usage: dsh-connect-marvis <doctor|wallet|models|login|identity|accounts|stats|daily|version> [--json] [--lang zh|en]',
    identityLabel: 'Account: ',
    identityTypeLabel: 'Sign-in: ',
    identityOpenidLabel: 'openid: ',
    identityExpiresLabel: 'Token expires: ',
    identityNoNickname: '(no nickname)',
    identityLoggedOut: 'Marvis is running but no account is signed in. Sign in inside the Marvis app first.',
    identityUnavailable: 'Cannot read the local sign-in state ({reason}). Start Marvis, and launch it with --remote-debugging-port=9222 if you want automatic account detection.',
    unknownCommand: 'Unknown command: {cmd}',
    cdpBroken: 'CDP unavailable ({detail})',
    gatewayBroken: 'gateway unavailable ({detail})',
    modelsOk: 'Model directory read ({count} entries)',
    accountsEmpty: 'No accounts yet (run accounts add)',
    accountsAdded: 'Account {label} added',
    accountsActive: 'Active account {label}',
    accountsRemoved: 'Account {label} removed',
    accountsTestOk: 'Account {label} is healthy',
    statsOk: 'Usage and credits',
    dailyCreated: 'Daily snapshot created',
    dailyExists: 'Daily snapshot already exists (not overwritten)',
    statsSource: 'source {source}, last {days} days: {last7} tokens',
    checkinUnsupported: 'Daily check-in: Marvis has no sign-in API',
  },
}

type Dictionary = (typeof DICT)['en']
type MessageKey = keyof Dictionary

export function t(locale: string, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const lang: Locale = isLocale(locale) ? locale : 'en'
  const template = DICT[lang][key] ?? key
  return template.replace(/\{(\w+)\}/g, (_match: string, name: string) => (name in vars ? String(vars[name]) : `{${name}}`))
}

/**
 * Read DSH's own locale preference from `<home>/settings.json` (`locale.preference`).
 * Read-only and fully guarded: a missing/unreadable file simply yields undefined.
 */
export function localeFromSettings(home: string | undefined): Locale | undefined {
  if (!home) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'))
    const obj = isRecord(parsed) ? parsed : undefined
    const nested = obj && isRecord(obj.locale) ? obj.locale : undefined
    const value = nested?.preference ?? obj?.['locale.preference']
    if (value === 'zh') return 'zh-CN'
    if (value === 'en') return 'en'
  } catch {
    /* no settings file, or not JSON: fall through */
  }
  return undefined
}

export function localeFromIntl(intlLocale: string | undefined): Locale {
  return /^zh\b|^zh[-_]/i.test(intlLocale ?? '') ? 'zh-CN' : 'en'
}

interface ResolveLocaleInput {
  lang?: string
  configLocale?: string
  home?: string
  intlLocale?: string
}

/**
 * Resolve the effective locale using the documented precedence.
 */
export function resolveLocale({ lang, configLocale, home, intlLocale }: ResolveLocaleInput = {}): Locale {
  if (lang === 'zh') return 'zh-CN'
  if (lang === 'en') return 'en'
  if (configLocale === 'zh' || configLocale === 'zh-CN') return 'zh-CN'
  if (configLocale === 'en') return 'en'
  const fromSettings = localeFromSettings(home)
  if (fromSettings) return fromSettings
  return localeFromIntl(intlLocale ?? new Intl.DateTimeFormat().resolvedOptions().locale)
}
