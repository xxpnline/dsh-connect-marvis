/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
import * as React from 'react'
import { Card } from '../ui.js'
import { UsageTrend, ProgressBar } from '../charts.js'
import { formatBalance, formatText } from '../format.js'
import { localeId } from '../locale.js'
import { activeSelection, isMarvisProvider, liveSelection, modelCardHint } from '../selection.js'

type Text = Record<string, string>

interface Selection {
  provider?: string
  model?: string | null
  reasoningEffort?: string | null
  source?: string
}
interface Budget {
  usedTokens?: unknown
  remainingTokens?: unknown
  over?: unknown
  dailyTokens?: unknown
  /** v1.18: no local cap — the accounts' credits are the ceiling. */
  unlimited?: unknown
  inputTokens?: unknown
  outputTokens?: unknown
  cachedTokens?: unknown
  ledgerTokens?: unknown
}
interface CloudView {
  accounts?: unknown
  usable?: unknown
  active?: unknown
}
interface Credits {
  ok?: unknown
  avail?: unknown
  total?: unknown
  used?: unknown
  percent?: unknown
}
interface Summary {
  budget?: Budget
  cloud?: CloudView
  selection?: Selection
}
interface HealthCheck {
  id?: string
  label?: string
  labelEn?: string
  level?: string
  detail?: string
}
interface CloudCatalogue {
  defaultModel?: unknown
  models?: Array<{ id?: unknown; name?: unknown; default?: unknown }>
}
interface OverviewData {
  summary?: Summary
  usage?: unknown
  cloudWallets?: { accounts?: Array<{ ok?: unknown; avail?: unknown; total?: unknown; percent?: unknown }> }
  /**
   * The `/marvis/models` payload. The summary only echoes what the URL asked for, so the
   * model card needs the catalogue to say which model the cloud provider would answer with.
   */
  models?: { cloud?: CloudCatalogue }
  /** `/marvis/diagnostics` already answers "is anything wrong" — the overview just echoes it. */
  diagnostics?: { summary?: { ok?: number; warn?: number; fail?: number }; checks?: HealthCheck[] }
}
interface OverviewTabProps {
  text: unknown
  data: unknown
}

/** The verdict of a diagnostics run, collapsed to the one number a user acts on. */
export function healthView(checks: HealthCheck[] | undefined, summary: { ok?: number; warn?: number; fail?: number } | undefined) {
  if (Array.isArray(checks) && checks.length) {
    let ok = 0
    let warn = 0
    let fail = 0
    for (let index = 0; index < checks.length; index += 1) {
      const level = checks[index]!.level
      if (level === 'fail') fail += 1
      else if (level === 'warn') warn += 1
      else ok += 1
    }
    const worst = checks.filter(function (item) {
      return item.level === 'fail'
    })[0] || checks.filter(function (item) {
      return item.level === 'warn'
    })[0] || null
    return { total: checks.length, ok: ok, warn: warn, fail: fail, worst: worst }
  }
  if (summary) {
    const ok = Number(summary.ok)
    const warn = Number(summary.warn) || 0
    const fail = Number(summary.fail) || 0
    if (Number.isFinite(ok)) return { total: ok + warn + fail, ok: ok, warn: warn, fail: fail, worst: null as HealthCheck | null }
  }
  return null
}

/**
 * Credits across the whole vault: the sum of what every account that answered still has, and
 * the same sum over their totals. Rows whose wallet call failed are skipped rather than counted
 * as zero -- a refused read is not an empty wallet.
 */
/**
 * How many accounts still have credit to spend (v1.24.32).
 *
 * The card used to print `usable / total` from the account list, where "usable" only meant
 * "not expired and not benched" -- an account with 0 of 10,000,000 left counted as usable while
 * every request through it came back 402. A wallet row that never answered is skipped, so an
 * unreachable endpoint cannot turn into "0 funded".
 */
export function fundedCount(
  list: Array<{ ok?: unknown; avail?: unknown }> | undefined,
  totalFallback: number,
): { funded: number; exhausted: number; answered: number; total: number } {
  const rows = Array.isArray(list) ? list : []
  let funded = 0
  let exhausted = 0
  let answered = 0
  for (const row of rows) {
    if (!row || row.ok !== true) continue
    const avail = Number(row.avail)
    if (!Number.isFinite(avail)) continue
    answered += 1
    if (avail > 0) funded += 1
    else exhausted += 1
  }
  const total = Math.max(totalFallback, answered)
  return { funded: funded, exhausted: exhausted, answered: answered, total: total }
}

export function walletTotal(list: Array<{ ok?: unknown; avail?: unknown; total?: unknown }> | undefined): { avail: number; total: number; percent: number | null; answered: number } {
  let avail = 0
  let total = 0
  let answered = 0
  if (Array.isArray(list)) {
    for (const row of list) {
      if (!row || row.ok !== true) continue
      const a = Number(row.avail)
      const t = Number(row.total)
      if (!Number.isFinite(a) || !Number.isFinite(t)) continue
      avail += a
      total += t
      answered += 1
    }
  }
  const percent = total > 0 ? Math.round(avail * 1000 / total) / 10 : null
  return { avail: avail, total: total, percent: percent, answered: answered }
}

/**
 * The model the cloud provider would answer with, read off the `/marvis/models` catalogue.
 *
 * The summary's `selection` only says what the URL pinned; an untouched profile has none, so
 * the card used to read `—` on a console whose whole point is one provider. The provider does
 * answer with a default, and the catalogue names it -- showing that name is a fact, not a guess.
 * Returns null when the catalogue is missing or names no model we can find, so the card can
 * fall back to `—` instead of inventing an id.
 */
export function cloudDefaultModel(catalogue: { defaultModel?: unknown; models?: Array<{ id?: unknown; name?: unknown; default?: unknown }> } | null | undefined): string | null {
  if (!catalogue || typeof catalogue !== 'object') return null
  const models = Array.isArray(catalogue.models) ? catalogue.models : []
  const wanted = typeof catalogue.defaultModel === 'string' ? catalogue.defaultModel : ''
  let fallback: string | null = null
  for (const model of models) {
    if (!model || typeof model !== 'object') continue
    // Only a real display name counts. An id is what the picker sends, not what a user reads,
    // and this card is read by a person -- falling back to the id would put "main-auto" on it.
    const name = typeof model.name === 'string' && model.name ? model.name : ''
    if (!name) continue
    if (wanted && model.id === wanted) return name
    if (!fallback && model.default === true) fallback = name
  }
  return fallback
}

/**
 * Overview: what the cloud vault is doing, in five cards.
 *
 * v1.15 dropped the local gateway's four cards (credit balance, days left, rate limit, account) --
 * they described a provider this console no longer registers. What is left is what an operator
 * actually acts on: how many accounts are usable, how many credits they hold together, today's
 * token spend against the plugin's own daily budget, the health verdict, and the current model.
 */
export function OverviewTab(props: OverviewTabProps): React.ReactElement {
  var text = props.text as Text
  var data = props.data as OverviewData
  var summary = data.summary
  var budget = summary && summary.budget ? summary.budget : null
  var cloud = summary && summary.cloud ? summary.cloud : null
  var selection = summary && summary.selection ? summary.selection : null
  // The console renders in the same bundle as the composer, so when the URL carried no
  // model the composer's own selection is the honest answer; only used for marvis rows.
  var live = liveSelection()
  var activeProviderId = activeSelection()
  var activeModelName = live ? live.model : null
  var activeEffort = live ? live.reasoningEffort : null
  if ((!selection || !selection.model) && isMarvisProvider(activeProviderId) && activeModelName) {
    selection = { provider: 'marvis-cloud', model: activeModelName, reasoningEffort: activeEffort, source: 'client' }
  }
  // v1.15.1: nothing pinned anywhere -- show the model the provider would actually answer
  // with, not a dash. Only a catalogue name is used, never a bare id, so the card cannot
  // read "main-auto" at an operator who has never seen that string.
  var defaultModel = cloudDefaultModel(data.models && data.models.cloud)
  if ((!selection || !selection.model) && defaultModel) {
    selection = { provider: 'marvis-cloud', model: defaultModel, reasoningEffort: null, source: 'default' }
  }
  var credits = walletTotal(data.cloudWallets && data.cloudWallets.accounts)
  var health = healthView(data.diagnostics && data.diagnostics.checks, data.diagnostics && data.diagnostics.summary)
  var healthValue: React.ReactNode = '—'
  if (health) {
    // A bare count in a coloured pill says nothing to a screen reader, so each pill carries the
    // word it stands for. The three colours are the visual shorthand; the title is the long form.
    healthValue = React.createElement(
      'span',
      { className: 'dcm-health', 'data-dsh-ui': 'marvis-health-summary' },
      React.createElement('span', { className: 'dcm-badge dcm-health-ok', key: 'ok', title: text.diagLevelOk || 'ok' }, String(health.ok)),
      React.createElement('span', { className: 'dcm-badge dcm-health-warn', key: 'warn', title: text.diagLevelWarn || 'watch' }, String(health.warn)),
      React.createElement('span', { className: 'dcm-badge dcm-health-fail', key: 'fail', title: text.diagLevelFail || 'failing' }, String(health.fail)),
    )
  }
  var healthHint = text.healthCardUnknown
  if (health) {
    if (health.worst) {
      const label = localeId() === 'zh' ? health.worst.label || health.worst.id : health.worst.labelEn || health.worst.label || health.worst.id
      healthHint = String(label || '') + (health.worst.detail ? ' · ' + health.worst.detail : '')
    } else if (health.fail === 0 && health.warn === 0) healthHint = text.healthCardOk
    else healthHint = formatText(text.healthCardHint, { warn: health.warn, fail: health.fail })
  }
  var totalAccounts = cloud ? Number(cloud.accounts) || 0 : 0
  var listedAccounts = cloud ? Number(cloud.usable) || 0 : 0
  // v1.24.32: the wallet answer wins when there is one -- "not expired" is not "has credit".
  var funded = fundedCount(data.cloudWallets && data.cloudWallets.accounts, totalAccounts)
  var usableAccounts = funded.answered > 0 ? funded.funded : listedAccounts
  var currentTail = cloud && typeof cloud.active === 'string' && cloud.active ? String(cloud.active).slice(-4) : ''
  return React.createElement(
    'div',
    null,
    React.createElement(
      'div',
      { className: 'dcm-grid' },
      React.createElement(Card, {
        id: 'cloud',
        title: text.cloudTitle,
        value: totalAccounts ? String(usableAccounts) + ' / ' + String(totalAccounts) : '—',
        hint: totalAccounts
          ? String(usableAccounts) + ' ' + (funded.answered > 0 ? (text.cloudFundedLabel || text.cloudUsableLabel) : (text.cloudUsableLabel || text.cloudAlive)) +
            (funded.exhausted > 0 ? ' · ' + String(funded.exhausted) + ' ' + (text.cloudSpentLabel || '') : '') +
            (currentTail ? ' · ' + (text.cloudNowUsing || '') + ' ' + currentTail : '')
          : text.cloudEmptyHint || text.notConfigured,
      }),
      React.createElement(Card, {
        id: 'credits',
        title: text.cloudCredits || text.balance,
        value: credits.answered ? formatBalance(credits.avail, localeId()) : '—',
        bar: credits.answered
          ? React.createElement(ProgressBar, { ui: 'marvis-bar-credits', value: credits.percent })
          : null,
        hint: credits.answered
          ? (text.cloudTotal || '') + ': ' + formatBalance(credits.total, localeId()) + ' · ' + String(credits.answered) + '/' + String(totalAccounts || credits.answered)
          : text.noData,
      }),
      React.createElement(Card, {
        id: 'today',
        title: text.today,
        value: budget ? formatBalance(budget.usedTokens, localeId()) : '—',
        // v1.17: name the cap and the arithmetic. The number is the gate's charge
        // (input + output); cache reads are shown beside it because they are the reason a
        // long conversation looks small here and huge in the ledger.
        // v1.18: the cap line only exists when a cap exists. The default is "the pool's
        // credits are the ceiling", and printing "0" there would look like a broken config.
        hint: budget
          ? (budget.unlimited
              ? (text.budgetUnlimited || '')
              : (text.budgetCap || '') + ': ' + formatBalance(budget.dailyTokens, localeId())) +
            ' · ' + (text.budgetCharged || '') + ' ' + formatBalance(budget.inputTokens, localeId()) + ' + ' + formatBalance(budget.outputTokens, localeId()) +
            (budget.cachedTokens ? ' · ' + (text.budgetCached || '') + ' ' + formatBalance(budget.cachedTokens, localeId()) : '') +
            (budget.over ? ' · ' + text.budgetOver : '')
          : text.noData,
      }),
      React.createElement(Card, {
        id: 'health',
        title: text.healthCardTitle || text.diagChecks,
        value: healthValue,
        hint: healthHint,
        // The card carried a red sentence on a neutral surface; the tone now says the same
        // thing with the border and the dot, and the sentence stays legible prose.
        tone: health ? (health.fail > 0 ? 'fail' : health.warn > 0 ? 'warn' : 'ok') : null,
      }),
      React.createElement(Card, {
        id: 'model',
        title: text.model,
        value: selection && selection.model ? selection.model : '—',
        hint: modelCardHint(selection, text as unknown as Parameters<typeof modelCardHint>[1]),
      }),
    ),
    React.createElement('h4', { className: 'dcm-section-title' }, text.usageTrend || text.snapshot),
    React.createElement(UsageTrend, { usage: data.usage, text: text }),
  )
}
