/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Console read routes (v0.4): the three payloads the tabbed settings page needs but
 * `/summary` does not carry — the model directory, the gateway capability surface, and
 * the doctor report.
 *
 * Everything here is read-only and offline-safe: `models` and `capabilities` never touch
 * the network, and `diagnostics` degrades to a report with recorded errors instead of
 * throwing when the gateway is down (that is exactly the state a user opens it to see).
 *
 * v0.4 also makes the two thin tabs dense:
 *   `capabilities` gains `coverage` (tier/risk counts) and an `evidence` sentence on every
 *   recorded negative, so "not supported" is a claim with a probe behind it rather than
 *   a shrug.
 *   `diagnostics` gains `checks` — eight-plus verdicts recomputed from live state on every
 *   request, each `ok|warn|fail` with a next step in `detail`. A check that cannot be
 *   computed is reported as `warn` with the reason, never silently dropped.
 *
 * Redaction: credentials never enter this file's output. The only token-ish values that
 * reach a payload are `maskToken` results and source names (`cache`/`env`/`config`/`cdp`);
 * `detail` strings are built from our own code table, never from gateway text.
 */
import { DEFAULT_MAX_TOKENS, CONTEXT_WINDOW, DEFAULT_MODEL_ID, listModels } from './models.js'
import { CLOUD_MODELS, CLOUD_DEFAULT_MODEL_ID } from './cloud-models.js'
// Same value as `CLOUD_PROVIDER_ID` in cloud-adapter.js, spelled here so this read-only
// console module does not pull the adapter (and its beacon addon loader) into the boot path.
const CLOUD_PROVIDER = 'marvis-cloud'
import { doctorReport } from './bin.js'
import { readBudget } from './budget.js'
import { AccountStore } from './accounts.js'
import { ACTION_COUNT, LANE_ACTIONS, VERIFIED_ACTIONS, OBSERVED_ACTIONS, assertCoverage, lanes, riskBreakdown } from './capabilities.js'
import { snapshotsPath } from './snapshots.js'
import { safeMessage } from './web-routes-util.js'
import { checkHintFor } from './check-hints.js'
import { cloudOnly } from './cloud-config.js'
import { cloudFacts, cloudVerdicts, type CloudFacts } from './cloud-checks.js'
import { rescueServicesVerdict } from './rescue-check.js'
import { describeCandidates, policyPath, readPolicy } from './pool.js'
import { canWrite, newestSnapshotAt } from './fs-probe.js'
import { findBeaconAddon } from './cloud-credentials.js'
import { riskRemainingMs } from './cloud-guard.js'
import { freshRiskWindow, readRiskLog } from './risk-log.js'
import type { MarvisConfig } from './config.js'

/** Compile-time view of the shared request context; runtime logic is untouched. */
interface ConsoleContext {
  config: MarvisConfig
  home: string
  env: NodeJS.ProcessEnv
  locale: Locale
  now?: () => number
  deps?: {
    accountStore?: AccountStore
    peekWalletCache?: (input: { host?: string; port?: number; home?: string; ttlMs?: number }) => WalletFact | null
    poolPolicy?: () => LoadedPolicy
    /** v1.27.3: which host services the automatic fold can actually reach on this composition. */
    rescueServices?: () => { meter: boolean; compaction: boolean; agents: boolean } | null
  }
}

type Locale = Parameters<typeof doctorReport>[0]['locale']
type Report = Awaited<ReturnType<typeof doctorReport>>
type GatewayView = Report['gateway']
type LimiterAccount = NonNullable<Report['limiter']['account']>
type WalletFact = { cachedAt?: unknown; stale?: unknown }
type LoadedPolicy = ReturnType<typeof readPolicy>
type PoolAccountRow = Parameters<typeof describeCandidates>[0][number]

interface Check {
  id: string
  level: 'ok' | 'warn' | 'fail'
  label: string
  labelEn: string
  detail: string
  /** What the operator can do about it; empty only when nothing can be done. */
  hint: string
  hintEn: string
}

interface BuildFacts {
  now: number
  budget: ReturnType<typeof readBudget> | null
  accounts: ReturnType<AccountStore['list']>
  snapshots: { file: string; at: number | null }
  wallet: WalletFact | null
  modelCount: number
  /**
   * v1.15: the cloud vault, already read by `diagnosticsPayload`. Null means the read threw
   * (a corrupt file); the cloud checks then report that instead of inventing a clean vault.
   */
  cloud: CloudFacts | null
}

/** Snapshots older than this mean the daily writer probably stopped. */
export const SNAPSHOT_STALE_MS = 48 * 60 * 60 * 1000

/** A cached balance older than two throttle windows is treated as stale for the check. */
export const WALLET_STALE_MS = 120000

export function modelsPayload(o: ConsoleContext) {
  const models = listModels(o.config, o.locale, { home: o.home, env: o.env }).map((model) => ({
    id: model.id,
    name: model.name,
    description: model.description ?? null,
    default: model.id === DEFAULT_MODEL_ID,
    contextWindow: CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
  }))
  return {
    ok: true,
    provider: { id: 'marvis', defaultModel: DEFAULT_MODEL_ID },
    // Stated as a guard, not a measurement: see models.js. The console shows the same words
    // so nobody reads a round number as a vendor-declared limit.
    contextNote: 'guard value, not a measured window',
    models,
    // The cloud path is a second catalogue, not a view of the first: its ids are the
    // endpoint's client slots and its windows come from the measurement table. The console
    // shows it beside the local model so a user can see what `marvis-cloud` will accept.
    cloud: {
      provider: CLOUD_PROVIDER,
      defaultModel: CLOUD_DEFAULT_MODEL_ID,
      models: CLOUD_MODELS.map((model) => ({
        id: model.id,
        name: model.name,
        description: model.description,
        default: model.id === CLOUD_DEFAULT_MODEL_ID,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        vision: model.vision,
        routedTo: model.routedTo,
      })),
    },
  }
}

/**
 * Recorded negatives. Each entry names the probe that produced it, because "we did not
 * find it" is only worth printing when the search is stated.
 */
export const ABSENT_CAPABILITIES = Object.freeze([
  {
    id: 'checkin',
    note: '网关与 REST 侧都没有签到/登录奖励动作',
    noteEn: 'no check-in/sign-in action on the gateway or the REST surface',
    evidence: '31 个 gateway action 无 signin/checkin；REST /v3/get_pc_activity 返回 400、/v3/marvis_commerce_list_coupons 返回 403',
  },
  {
    id: 'points',
    note: '没有积分体系，额度只有 token 信用额度',
    noteEn: 'no points system; the quota is token credit only',
    evidence: 'token.wallet 只返回 avail/total/used/frozen/saved_tokens，无积分字段；gateway 无 points.* 动作',
  },
  {
    id: 'account-pool',
    note: '一台机器一个 Marvis 登录；ACCOUNT 组是本地条目',
    noteEn: 'one Marvis login per machine; the ACCOUNT group is local entries',
    evidence: 'user.login 不接收账号参数；accounts.json 是本插件自己的本地文件，由 CLI accounts add 写入',
  },
  {
    id: 'reasoning-effort',
    note: 'agent.run 不携带推理强度字段',
    noteEn: 'agent.run carries no effort field',
    evidence: 'agent.run 请求体只接受 conversation_id 与 message，无 effort/reasoning 字段；探针传入被忽略',
  },
])

export function capabilitiesPayload(o: ConsoleContext) {
  // Cheap, and it turns a half-finished edit into a startup error instead of a blank row.
  assertCoverage()
  return {
    ok: true,
    gateway: { actions: LANE_ACTIONS.length, totalActions: ACTION_COUNT, lanes: lanes() },
    coverage: {
      verified: VERIFIED_ACTIONS.length,
      observed: OBSERVED_ACTIONS.length,
      total: ACTION_COUNT,
      lanes: LANE_ACTIONS.length,
      byRisk: riskBreakdown(),
    },
    // Recorded negatives: each of these was probed and does not exist. They are listed so the
    // console can say "not supported" instead of leaving the user guessing.
    absent: ABSENT_CAPABILITIES.map((item) => ({ ...item })),
  }
}

// ── diagnostics checks ────────────────────────────────────────────────────────────────

function check(id: string, label: string, labelEn: string, level: Check['level'], detail: string): Check {
  const hint = checkHintFor(id)
  return { id, label, labelEn, level, detail, hint: hint.zh, hintEn: hint.en }
}

// The filesystem probes moved to `fs-probe.js` in v1.9.0; re-exported so the route module
// stays the single import surface for tests and for `web-routes.js`.
export { canWrite, newestSnapshotAt } from './fs-probe.js'
export type { WriteProbe } from './fs-probe.js'

/**
 * The verdicts that hold on both paths: the local daily budget, the state directory the panel
 * reads and writes, and whether any model is selectable. Split out in v1.15 so the cloud branch
 * stops losing them when the gateway half is skipped.
 */
function sharedChecks(o: ConsoleContext, report: Report, facts: BuildFacts, add: (fn: () => Check) => void): void {
  const { budget, modelCount } = facts

  add(() => {
    const limit = Number(budget?.limit) || 0
    const used = Number(budget?.usedTokens) || 0
    if (o?.config?.budgetEnabled === false) {
      return check('budget.over', '今日预算', 'Daily budget', 'ok', `本地预算已关闭（budgetEnabled=false），今日已用 ${used} token 不计入拦截`)
    }
    // v1.18: no number means no refusal. Saying "0" on a health line would read like a bug,
    // so the line names what actually stops the user: the credits in the pool.
    if (!(limit > 0)) {
      return check('budget.over', '今日预算', 'Daily budget', 'ok', `本地不设上限（跟随账号积分），今日已用 ${used} token；积分用光时云端会拒绝`)
    }
    if (used >= limit) {
      return check('budget.over', '今日预算', 'Daily budget', 'fail', `今日已用 ${used}/${limit} token，超出本地预算上限（这是插件的日闸，不是 Marvis 额度；只计新增输入 + 输出）；提高 budgetDailyTokens、设为 0 取消上限，或等明日重置`)
    }
    return check('budget.over', '今日预算', 'Daily budget', 'ok', `今日已用 ${used}/${limit} token（本地日闸，非 Marvis 额度）`)
  })

  add(() => {
    const dir = String(report?.stateDir ?? '')
    if (!dir) return check('state.dir', '状态目录', 'State directory', 'fail', '没有解析到状态目录；配置 stateDir 或设置 DSH_HOME')
    const result = canWrite(dir)
    if (result.ok) {
      return check('state.dir', '状态目录', 'State directory', 'ok', result.pending ? `${dir} 尚不存在，其上级 ${result.probed} 可写，首次写入会自动创建` : `${dir} 可写`)
    }
    const why = result.reason === 'not-a-directory' ? `（${result.probed} 不是目录）` : `（探测 ${result.probed || '—'}）`
    return check('state.dir', '状态目录', 'State directory', 'fail', `${dir} 不可写${why}；限流/预算/快照都写不进去，检查目录权限或换 stateDir`)
  })

  add(() => {
    if (modelCount <= 0) return check('models.count', '模型数', 'Model count', 'fail', '模型目录为空，provider 无法被选中')
    return check('models.count', '模型数', 'Model count', 'ok', `${modelCount} 个模型可选`)
  })
}

/**
 * Build the eight-plus verdicts from data we already have. Each check is independent:
 * a throw inside one becomes a `warn` naming that check and the others still run.
 */
export function buildChecks(o: ConsoleContext, report: Report, facts: BuildFacts): Check[] {
  const { now, budget, accounts, snapshots, modelCount } = facts
  const gateway: Partial<GatewayView> = report?.gateway ?? {}
  const limiter: { account?: Partial<LimiterAccount> | null } = report?.limiter ?? {}
  const account = limiter.account ?? {}
  const checks: Check[] = []
  // v1.15: in cloud-only mode the gateway verdicts are not about the install any more, so
  // they are not computed at all rather than computed and then hidden.
  const cloudMode = cloudOnly(o.config, o.env)

  const add = (fn: () => Check) => {
    try {
      checks.push(fn())
    } catch (err) {
      checks.push(check('check.error', '检查项计算失败', 'Check could not be computed', 'warn', safeMessage(err)))
    }
  }

  if (cloudMode) {
    // The cloud module returns plain verdicts; the hint table is the only thing this file adds.
    for (const verdict of cloudVerdicts(facts.cloud)) {
      checks.push({ ...verdict, hint: checkHintFor(verdict.id).zh, hintEn: checkHintFor(verdict.id).en })
    }
    add(() => {
      const verdict = rescueServicesVerdict(o.deps?.rescueServices)
      const hint = checkHintFor(verdict.id)
      return { ...verdict, hint: hint.zh, hintEn: hint.en }
    })
    sharedChecks(o, report, facts, add)
  } else {
    add(() => {
      if (gateway.reachable === true) {
      return check('gateway.reachable', '网关可达', 'Gateway reachable', 'ok', `${gateway.host ?? '?'}:${gateway.port ?? '?'} 已应答健康检查`)
    }
    const first = Array.isArray(report?.errors) ? report.errors.find((e) => e && (e.code || e.where)) : null
    return check(
      'gateway.reachable',
      '网关可达',
      'Gateway reachable',
      'fail',
      `无法连接 ${gateway.host ?? '?'}:${gateway.port ?? '?'}${first?.code ? `（${first.code}）` : ''}；确认 Marvis 客户端在运行，或检查 gatewayPort`,
    )
  })

  add(() => {
    if (gateway.agentReady === true) return check('gateway.agentReady', '助手就绪', 'Agent ready', 'ok', 'agent_ready=true')
    if (gateway.reachable !== true) {
      return check('gateway.agentReady', '助手就绪', 'Agent ready', 'warn', '网关不可达，无法判断 agent_ready')
    }
    return check('gateway.agentReady', '助手就绪', 'Agent ready', 'fail', 'agent_ready=false：网关在跑但助手未就绪，请求会排队或失败')
  })

  add(() => {
    const source = String(gateway.authSource ?? '')
    if (!source) return check('auth.source', '凭据来源', 'Credential source', 'fail', '没有解析到凭据；先在本机登录 Marvis，或跑 dsh-marvis login')
    // Only the mask ever leaves this function; the raw token is not in scope at all.
    const masked = String(gateway.maskedToken ?? '')
    if (source === 'cache') {
      // A cached token is the one source that can silently rot: the file outlives the login.
      return check('auth.source', '凭据来源', 'Credential source', 'warn', `来自本地缓存${masked ? `（${masked}）` : ''}，可能已过期；健康检查失败时用 dsh-marvis login 刷新`)
    }
    return check('auth.source', '凭据来源', 'Credential source', 'ok', `来源 ${source}，不依赖过期缓存`)
  })

  add(() => {
    const wallet = facts.wallet
    // No reading yet is not a stale reading: the gateway checks above already say why.
    if (!wallet) return check('wallet.fresh', '额度新鲜度', 'Credit balance freshness', 'ok', '还没有余额读数（概览页会显示 —）；本项只在读到过期缓存时才告警')
    const ageMs = Number(wallet.cachedAt) > 0 ? now - Number(wallet.cachedAt) : 0
    if (wallet.stale === true || ageMs > WALLET_STALE_MS) {
      return check('wallet.fresh', '额度新鲜度', 'Credit balance freshness', 'warn', `余额来自缓存，已 ${Math.round(ageMs / 1000)}s 未刷新（阈值 ${Math.round(WALLET_STALE_MS / 1000)}s）；打开概览页加 fresh=1 可强制刷新`)
    }
    return check('wallet.fresh', '额度新鲜度', 'Credit balance freshness', 'ok', `余额 ${Math.round(ageMs / 1000)}s 前读取，仍在新鲜窗口内`)
  })

  add(() => {
    const consecutive = Number(account.consecutiveRateLimits) || 0
    if (consecutive > 0) {
      const cooldown = Number(account.cooldownUntil) || 0
      const left = cooldown > now ? `，冷却还剩 ${Math.ceil((cooldown - now) / 1000)}s` : ''
      return check('limiter.consecutiveRateLimits', '限流计数', 'Rate-limit streak', 'warn', `连续 ${consecutive} 次 429${left}；降低并发或调大 minIntervalMs`)
    }
    return check('limiter.consecutiveRateLimits', '限流计数', 'Rate-limit streak', 'ok', '近期没有连续 429')
  })

  add(() => {
    if (snapshots.at === null) {
      return check('snapshots.age', '快照新鲜度', 'Snapshot freshness', 'warn', `${snapshots.file} 里还没有任何一天；打开一次概览页即可写入今日快照`)
    }
    const ageMs = now - snapshots.at
    if (ageMs > SNAPSHOT_STALE_MS) {
      return check('snapshots.age', '快照新鲜度', 'Snapshot freshness', 'warn', `最新快照是 ${Math.round(ageMs / 3600000)}h 前，超过 48h；每日快照可能没在跑`)
    }
    return check('snapshots.age', '快照新鲜度', 'Snapshot freshness', 'ok', `最新快照 ${Math.round(ageMs / 3600000)}h 内`)
  })

  add(() => {
    if (accounts.length > 0) {
      return check('accounts.empty', '账号池', 'Account pool', 'ok', `本地有 ${accounts.length} 个账号条目`)
    }
    return check('accounts.empty', '账号池', 'Account pool', 'warn', '本地账号池为空；用 CLI 添加：dsh-marvis accounts add --label <名字>（token 从 stdin 读）')
    })

    sharedChecks(o, report, facts, add)
  }

  return checks
}

export function summarizeChecks(checks: Check[]) {
  const summary = { ok: 0, warn: 0, fail: 0 }
  for (const item of checks) {
    if (item.level === 'ok' || item.level === 'warn' || item.level === 'fail') summary[item.level] += 1
  }
  return summary
}

export async function diagnosticsPayload(o: ConsoleContext) {
  const now = Number(typeof o.now === 'function' ? o.now() : Date.now()) || Date.now()
  const report = await doctorReport({ config: o.config, home: o.home, locale: o.locale })
  if (cloudOnly(o.config, o.env)) {
    // doctor() probes the local gateway because that is what the CLI command is for. A
    // cloud-only install never calls it, so its absence is not a fault of this install --
    // leaving the probe's failure in the list made the tab report MARVIS_UNREACHABLE on
    // every machine without a Marvis client. Only the two local-state probes carry a
    // `where`, so dropping the rest keeps the errors that are still ours.
    report.errors = report.errors.filter((error) => Boolean(error.where))
  }

  // Everything below is a read of local state; each is guarded so a corrupt file shows up
  // as one degraded check instead of taking the whole tab down.
  let budget: ReturnType<typeof readBudget> | null = null
  try {
    budget = readBudget({ home: o.home, config: o.config, now })
  } catch {
    budget = null
  }
  let accounts: ReturnType<AccountStore['list']> = []
  try {
    accounts = (o.deps?.accountStore ?? new AccountStore({ home: o.home, env: o.env })).list({ mask: true })
  } catch {
    accounts = []
  }
  const snapshots: { file: string; at: number | null } = { file: snapshotsPath({ home: o.home, config: o.config, env: o.env }), at: null }
  try {
    snapshots.at = newestSnapshotAt(snapshots.file)
  } catch {
    snapshots.at = null
  }
  let wallet: WalletFact | null = null
  try {
    wallet = o.deps?.peekWalletCache
      ? o.deps.peekWalletCache({ host: o.config.gatewayHost, port: o.config.gatewayPort, home: o.home, ttlMs: 0 })
      : null
  } catch {
    wallet = null
  }

  // v1.15: counts and ages from the vault, never credentials; a corrupt file becomes one
  // failed check instead of a broken tab.
  let cloud: CloudFacts | null = null
  try {
    cloud = cloudFacts({ home: o.home, env: o.env, now })
  } catch {
    cloud = null
  }
  if (cloud !== null) {
    // Passive scan of a memoised candidate list: no addon is loaded here. A miss is reported as
    // a failed check instead of letting the tab stay green until the first message dies.
    try {
      // v1.21: the adapter's local cooldown, read from the same process state it writes.
  try {
    cloud.riskPausedMs = riskRemainingMs()
  } catch {
    /* a guard that cannot answer must not fail the whole diagnostics page */
  }
  // v1.24: the durable window. Advisory — a state file that cannot be read leaves the line
  // out entirely rather than claiming the machine was never blocked.
  try {
    cloud.riskWindow = freshRiskWindow(readRiskLog({ home: o.home, env: o.env }), now)
  } catch {
    cloud.riskWindow = null
  }
  const addon = findBeaconAddon(undefined, o.env)
      cloud.addon = { found: addon !== null, version: addon?.version ?? null }
    } catch {
      cloud.addon = null
    }
  }

  const checks = buildChecks(o, report, {
    now,
    budget,
    accounts,
    snapshots,
    wallet,
    // v1.15.1: in cloud-only mode the picker lists the cloud catalogue, so counting the
    // local gateway's models answered a question nobody could ask. One provider, one count.
    modelCount: cloudOnly(o.config, o.env)
      ? CLOUD_MODELS.length
      : Array.isArray(report?.models)
        ? report.models.length
        : 0,
    cloud,
  })

  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    report,
    checks,
    summary: summarizeChecks(checks),
  }
}

/**
 * The account-pool tab: the effective switch policy plus every account's candidacy.
 *
 * Why a dedicated route instead of folding this into `/summary`: the console needs to explain
 * an empty pool ("a1 is benched until 18:40 because MARVIS_QUOTA") and the user needs to change
 * the policy without editing YAML. Both are state the per-turn summary does not carry.
 *
 * The policy view drops the absolute file path (only the basename is shown) and never includes
 * tokens; candidates reuse the masked store rows.
 */
export function poolPayload(o: ConsoleContext, now: number) {
  const store = o.deps!.accountStore
  const policy = o.deps!.poolPolicy?.() ?? readPolicy({ home: o.home, env: o.env })
  const accounts = typeof store?.list === 'function' ? store.list({ mask: true }) : []
  const active = typeof store?.active === 'function' ? store.active() : null
  const rows = accounts.map((account) => ({ ...account, active: active?.id === account.id }))
  const candidates = describeCandidates(rows as PoolAccountRow[], now)
  const { file, ...values } = policy
  return {
    ok: true,
    policy: values,
    file: typeof file === 'string' ? file.split(/[\\/]/).pop() : policyPath(o.home, o.env).split(/[\\/]/).pop(),
    activeId: active?.id ?? null,
    accounts: candidates,
    usable: candidates.filter((entry) => !entry.benched).length,
    benched: candidates.filter((entry) => entry.benched).length,
  }
}
