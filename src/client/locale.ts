/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/** Locale singleton + COPY surface from lib/client.js:340-380 and :1932-1937. */
import { COPY_ZH } from './copy-zh.js'
import { COPY_EN } from './copy-en.js'
import { isRecord } from './types.js'

export interface Copy {
  [key: string]: string
  nav: string
  title: string
  subtitle: string
  refresh: string
  refreshing: string
  connection: string
  ready: string
  noToken: string
  auth: string
  unreachable: string
  agentNotReady: string
  unknown: string
  insufficient: string
  noData: string
  snapshot: string
  snapshotEmpty: string
  effortUnavailable: string
  effortMissing: string
  justNow: string
  minutesAgo: string
  hoursAgo: string
  daysAgo: string
  usageEmpty: string
  poolPolicySaved: string
  actionOk: string
  actionFailed: string
  batchResult: string
  importResult: string
  exportDone: string
  redetectResult: string
  pillTooltip: string
}

export interface LocaleService {
  getLocale(): unknown
  [key: string]: unknown
}

export const COPY: { zh: Copy; en: Copy } = { zh: COPY_ZH, en: COPY_EN }

export let hostLocale: LocaleService | null = null

export function setHostLocale(v: LocaleService | null): void {
  hostLocale = v
}

export function readLocaleService(ctx: unknown): LocaleService | null {
  try {
    if (isRecord(ctx) && typeof ctx.get === 'function') {
      const service = ctx.get('locale')
      if (isRecord(service) && typeof service.getLocale === 'function') {
        return service as LocaleService
      }
    }
  } catch (error) {
    /* optional service; absent in tests and in shells without it */
  }
  return null
}

export function hostLanguage(): string {
  try {
    if (hostLocale && typeof hostLocale.getLocale === 'function') {
      const snapshot = hostLocale.getLocale()
      if (isRecord(snapshot) && typeof snapshot.active === 'string' && snapshot.active) return snapshot.active
    }
  } catch (error) {
    /* fall through */
  }
  try {
    if (typeof navigator !== 'undefined' && navigator && navigator.language) return String(navigator.language)
    if (typeof document !== 'undefined' && document && document.documentElement && document.documentElement.lang) {
      return String(document.documentElement.lang)
    }
  } catch (error) {
    /* fall through */
  }
  return 'en'
}

export function localeId(): 'zh' | 'en' {
  return String(hostLanguage()).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
}

export function copy(): Copy {
  return COPY[localeId()]
}

/** __test surface (lib/client.js:1932-1937) — inline logic moved verbatim. */
export function copyKeys(locale: unknown): string[] {
  return Object.keys(COPY[locale === 'zh' ? 'zh' : 'en']).sort()
}

export function copyValue(locale: unknown, key: string): string | undefined {
  return COPY[locale === 'zh' ? 'zh' : 'en'][key]
}
