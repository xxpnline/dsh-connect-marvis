/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * The gateway action surface, grouped for the console's "Capabilities" tab.
 *
 * Two evidence tiers, kept apart on purpose:
 *
 *   `verified`  — names that came back from the `invalid_action` probe on 2026-11-23 (the
 *                 gateway lists its whole action table in that error). Ground truth lives in
 *                 `artifacts/v02/usage/gateway-actions.json`; a test asserts this list and
 *                 that file agree, so it cannot drift silently.
 *   `observed`  — names the plugin itself uses every turn (`conversations.create`,
 *                 `agent.run`). They never appear in the probe answer because the probe
 *                 asked with a bad action; calling them is how this plugin talks at all.
 *
 * Anything we cannot place in one of those two tiers is left out rather than guessed at.
 * The console renders the tiers differently, so "31 verified" never quietly becomes "34".
 *
 * v0.4 adds `ACTION_META`: one row per action carrying its lane, tier, risk class and a
 * one-line description in both locales. The console needs more than a bare name list to
 * show density, and a wrong description is worse than a vague one — where we have never
 * watched the call actually succeed, the summary says so instead of inventing behaviour.
 */

interface Lane {
  lane: string
  note: string
  actions: string[]
  tier: 'verified' | 'observed'
}

type Risk = 'read' | 'write' | 'control'

interface ActionMeta {
  lane: string
  tier: 'verified' | 'observed'
  risk: Risk
  summary: string
  summaryEn: string
}

/** The only risk classes the console knows how to render. */
export const RISK_LEVELS = Object.freeze(['read', 'write', 'control'])

export const LANE_ACTIONS: readonly Lane[] = Object.freeze([
  {
    lane: 'token',
    tier: 'verified',
    note: '额度与用量账目（只读）',
    actions: ['token.wallet', 'token.usage_logs', 'token.conversation_usage', 'token.conversations_usage'],
  },
  {
    lane: 'conversation',
    tier: 'observed',
    note: '驱动助手本体（本插件每轮都在用）',
    actions: ['conversations.create', 'agent.run'],
  },
  {
    lane: 'mcp',
    tier: 'verified',
    note: '管理用户接入的 MCP 服务器',
    actions: ['mcp.list', 'mcp.get', 'mcp.create', 'mcp.update', 'mcp.delete', 'mcp.enable', 'mcp.disable', 'mcp.cancel'],
  },
  {
    lane: 'tools',
    tier: 'verified',
    note: '工具调用审批与应用下载',
    actions: [
      'tool_calls.execute',
      'tool_calls.approve',
      'tool_calls.notify',
      'tool_calls.download_app',
      'tool_calls.get_app_status',
      'tool_calls.pause_download',
      'tool_calls.resume_download',
      'tool_calls.stop_download',
      'tool_calls.update_app',
    ],
  },
  {
    lane: 'browser',
    tier: 'verified',
    note: '浏览器管家',
    actions: ['browser.list', 'browser.status'],
  },
  {
    lane: 'account',
    tier: 'verified',
    note: '登录态与凭据',
    actions: ['user.login', 'user.logout', 'user.get_credentials', 'device.notify'],
  },
  {
    lane: 'misc',
    tier: 'verified',
    note: '特性开关、产品与人格信息、技能通知',
    actions: ['feature.get', 'product.get', 'persona.get', 'skills.notify'],
  },
])

/** Names proven by the probe (deduplicated). */
export const VERIFIED_ACTIONS = Object.freeze([
  ...new Set(LANE_ACTIONS.filter((lane) => lane.tier === 'verified').flatMap((lane) => lane.actions)),
])

/** Names this plugin exercises on every turn, absent from the probe by construction. */
export const OBSERVED_ACTIONS = Object.freeze([
  ...new Set(LANE_ACTIONS.filter((lane) => lane.tier === 'observed').flatMap((lane) => lane.actions)),
])

export const ACTION_COUNT = VERIFIED_ACTIONS.length + OBSERVED_ACTIONS.length

/**
 * One row per action. Written against the action name's own grammar plus what
 * `docs/CAPABILITY-MATRIX.md` recorded; nothing here claims a side effect we never saw.
 *
 * `risk` classes:
 *   read    — inspects state, the gateway answers, nothing downstream changes.
 *   write   — creates or advances something durable on the Marvis side.
 *   control — starts/stops/enables/removes another actor's configuration, or approves a
 *             tool call on the user's behalf. These are the rows the console flags.
 */
export const ACTION_META: Readonly<Record<string, ActionMeta>> = Object.freeze({
  // ── token: credit ledger, read-only by construction ───────────────────────────────
  'token.wallet': {
    lane: 'token',
    tier: 'verified',
    risk: 'read',
    summary: '读取剩余/总额/已用 token 额度',
    summaryEn: 'Read remaining, total and used token credit',
  },
  'token.usage_logs': {
    lane: 'token',
    tier: 'verified',
    risk: 'read',
    summary: '读取逐条用量流水',
    summaryEn: 'Read the per-request usage log',
  },
  'token.conversation_usage': {
    lane: 'token',
    tier: 'verified',
    risk: 'read',
    summary: '读取单个会话的 token 消耗',
    summaryEn: 'Read token usage for one conversation',
  },
  'token.conversations_usage': {
    lane: 'token',
    tier: 'verified',
    risk: 'read',
    summary: '读取多个会话的 token 消耗汇总',
    summaryEn: 'Read token usage aggregated across conversations',
  },

  // ── conversation: the plugin's own transport (never in the probe answer) ──────────
  'conversations.create': {
    lane: 'conversation',
    tier: 'observed',
    risk: 'write',
    summary: '新建会话；本插件在 reuseConversation=false 时每次都用它开新会话',
    summaryEn: 'Create a conversation; used per turn when reuseConversation=false',
  },
  'agent.run': {
    lane: 'conversation',
    tier: 'observed',
    risk: 'write',
    summary: '向助手发一轮消息并接收流式回复（本插件的正常出口）',
    summaryEn: 'Send one turn to the agent and stream the reply (the plugin’s normal path)',
  },

  // ── mcp: eight actions, six of them change something ─────────────────────────────
  'mcp.list': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'read',
    summary: '列出已接入的 MCP 服务器',
    summaryEn: 'List the configured MCP servers',
  },
  'mcp.get': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'read',
    summary: '读取单个 MCP 服务器的配置',
    summaryEn: 'Read one MCP server’s configuration',
  },
  'mcp.create': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '新增一个 MCP 服务器条目',
    summaryEn: 'Add a new MCP server entry',
  },
  'mcp.update': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '修改 MCP 服务器的配置',
    summaryEn: 'Change an MCP server’s configuration',
  },
  'mcp.delete': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '删除 MCP 服务器条目',
    summaryEn: 'Remove an MCP server entry',
  },
  'mcp.enable': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '启用一个已停用的 MCP 服务器',
    summaryEn: 'Enable a disabled MCP server',
  },
  'mcp.disable': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '停用一个 MCP 服务器（保留配置）',
    summaryEn: 'Disable an MCP server, keeping its configuration',
  },
  'mcp.cancel': {
    lane: 'mcp',
    tier: 'verified',
    risk: 'control',
    summary: '取消进行中的 MCP 操作',
    summaryEn: 'Cancel an in-flight MCP operation',
  },

  // ── tools: approval + the app-download state machine ─────────────────────────────
  'tool_calls.execute': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '代表用户执行一次工具调用',
    summaryEn: 'Execute a tool call on the user’s behalf',
  },
  'tool_calls.approve': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '批准一个待审的工具调用',
    summaryEn: 'Approve a tool call waiting on the user',
  },
  'tool_calls.notify': {
    lane: 'tools',
    tier: 'verified',
    risk: 'read',
    summary: '轮询/上报工具调用通知（未在探测中观察过副作用）',
    summaryEn: 'Poll or report tool-call notifications (side effects not observed in probing)',
  },
  'tool_calls.download_app': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '开始下载一个应用安装包',
    summaryEn: 'Start downloading an application package',
  },
  'tool_calls.get_app_status': {
    lane: 'tools',
    tier: 'verified',
    risk: 'read',
    summary: '查询应用下载状态',
    summaryEn: 'Read application download status',
  },
  'tool_calls.pause_download': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '暂停进行中的下载',
    summaryEn: 'Pause an in-flight download',
  },
  'tool_calls.resume_download': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '恢复已暂停的下载',
    summaryEn: 'Resume a paused download',
  },
  'tool_calls.stop_download': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '取消下载并丢弃临时文件',
    summaryEn: 'Cancel a download and discard its partial file',
  },
  'tool_calls.update_app': {
    lane: 'tools',
    tier: 'verified',
    risk: 'control',
    summary: '把已安装应用更新到新版本',
    summaryEn: 'Update an installed application to a newer version',
  },

  // ── browser: the browser butler, both read-only ──────────────────────────────────
  'browser.list': {
    lane: 'browser',
    tier: 'verified',
    risk: 'read',
    summary: '列出可用的浏览器实例',
    summaryEn: 'List available browser instances',
  },
  'browser.status': {
    lane: 'browser',
    tier: 'verified',
    risk: 'read',
    summary: '查询某个浏览器实例的连接状态',
    summaryEn: 'Read one browser instance’s connection status',
  },

  // ── account: login state and the device channel ──────────────────────────────────
  'user.login': {
    lane: 'account',
    tier: 'verified',
    risk: 'control',
    summary: '以当前凭据登录（会改写登录态）',
    summaryEn: 'Log in with the current credential (rewrites login state)',
  },
  'user.logout': {
    lane: 'account',
    tier: 'verified',
    risk: 'control',
    summary: '退出登录（会清掉登录态）',
    summaryEn: 'Log out (clears login state)',
  },
  'user.get_credentials': {
    lane: 'account',
    tier: 'verified',
    risk: 'read',
    summary: '读取当前登录凭据（本插件只用它做健康检查）',
    summaryEn: 'Read the current credential (used here only for health checks)',
  },
  'device.notify': {
    lane: 'account',
    tier: 'verified',
    risk: 'read',
    summary: '设备通道上报（未在探测中观察过副作用）',
    summaryEn: 'Device-channel notification (side effects not observed in probing)',
  },

  // ── misc: feature flags, catalog and persona snapshots ───────────────────────────
  'feature.get': {
    lane: 'misc',
    tier: 'verified',
    risk: 'read',
    summary: '读取服务端特性开关',
    summaryEn: 'Read server-side feature flags',
  },
  'product.get': {
    lane: 'misc',
    tier: 'verified',
    risk: 'read',
    summary: '读取产品/版本信息',
    summaryEn: 'Read product and version information',
  },
  'persona.get': {
    lane: 'misc',
    tier: 'verified',
    risk: 'read',
    summary: '读取助手人格/提示词配置',
    summaryEn: 'Read the assistant persona and prompt configuration',
  },
  'skills.notify': {
    lane: 'misc',
    tier: 'verified',
    risk: 'read',
    summary: '上报技能使用通知（未在探测中观察过副作用）',
    summaryEn: 'Report skill-usage notification (side effects not observed in probing)',
  },
})

/**
 * Throw when `ACTION_META` and the tier lists disagree.
 *
 * Called at module import time by the route layer and directly by the tests, so a
 * half-added action fails loudly instead of rendering a blank row in the console.
 */
export function assertCoverage({ verified = VERIFIED_ACTIONS, observed = OBSERVED_ACTIONS, meta = ACTION_META }: { verified?: readonly string[]; observed?: readonly string[]; meta?: Record<string, ActionMeta> } = {}): { verified: number; observed: number; total: number } {
  const missing: string[] = []
  for (const name of [...verified, ...observed]) {
    if (!Object.prototype.hasOwnProperty.call(meta, name)) missing.push(name)
  }
  if (missing.length) {
    throw new Error(`ACTION_META is missing ${missing.length} action(s): ${missing.join(', ')}`)
  }
  const known = new Set([...verified, ...observed])
  const extra = Object.keys(meta).filter((name) => !known.has(name))
  if (extra.length) {
    throw new Error(`ACTION_META has ${extra.length} action(s) outside the tier lists: ${extra.join(', ')}`)
  }
  for (const [name, row] of Object.entries(meta)) {
    if (!row || typeof row !== 'object') throw new Error(`ACTION_META[${name}] is not an object`)
    if (!(RISK_LEVELS as readonly string[]).includes(row.risk)) {
      throw new Error(`ACTION_META[${name}].risk must be one of ${RISK_LEVELS.join('|')} (got ${String(row.risk)})`)
    }
    if (!row.summary || !row.summaryEn) throw new Error(`ACTION_META[${name}] needs summary and summaryEn`)
  }
  return { verified: verified.length, observed: observed.length, total: verified.length + observed.length }
}

/** Count how many actions sit in each risk class. */
export function riskBreakdown(meta: Record<string, ActionMeta> = ACTION_META): Record<Risk, number> {
  const out: Record<Risk, number> = { read: 0, write: 0, control: 0 }
  for (const row of Object.values(meta)) out[row.risk] += 1
  return out
}

/**
 * Lanes for the console, each carrying its actions as `ACTION_META` rows plus the
 * tier/risk counts the tab prints in the section header.
 */
export function lanes({ meta = ACTION_META }: { meta?: Record<string, ActionMeta> } = {}) {
  return LANE_ACTIONS.map((lane) => {
    // `actions` stays a plain name list: the console already renders it as chips, and a
    // reshaped array is a silent break for the client. The metadata rides alongside in
    // `rows`, keyed by action name.
    const rows = lane.actions.map((name) => ({ action: name, ...meta[name]! }))
    const byRisk: Record<Risk, number> = { read: 0, write: 0, control: 0 }
    for (const row of rows) byRisk[row.risk] += 1
    const tiers = { verified: 0, observed: 0 }
    for (const row of rows) tiers[row.tier] += 1
    return { lane: lane.lane, tier: lane.tier, note: lane.note, actions: [...lane.actions], rows, count: rows.length, tiers, byRisk }
  })
}
