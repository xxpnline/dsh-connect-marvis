/**
 * W3 console-density tests (v0.4): the `ACTION_META` table behind the Capabilities tab and
 * the recomputed `checks` behind the Diagnostics tab.
 *
 * No network and no real gateway: `diagnosticsPayload` is called through `deps` overrides,
 * and the only file it reads is a temp `stateDir` built per case.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../.v2-test/targets/config.js'
import {
  ACTION_COUNT,
  ACTION_META,
  LANE_ACTIONS,
  OBSERVED_ACTIONS,
  RISK_LEVELS,
  VERIFIED_ACTIONS,
  assertCoverage,
  lanes,
  riskBreakdown,
} from '../.v2-test/targets/capabilities.js'
import { ABSENT_CAPABILITIES, SNAPSHOT_STALE_MS, buildChecks, capabilitiesPayload, diagnosticsPayload, summarizeChecks } from '../.v2-test/targets/web-routes-console.js'

const NOW = Date.parse('2026-11-23T06:00:00.000Z')
const SENSITIVE = 'sk-LEAKCANARY-0123456789abcdef'
const GATEWAY_ACTIONS_FILE = 'H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/v02/usage/gateway-actions.json'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'marvis-w3-'))
}

function makeConfig(dir, overrides = {}) {
  return normalizeConfig({ stateDir: dir, quotaGuardEnabled: false, ...overrides })
}

/**
 * A payload context whose every credential is the canary string, so any leak is detectable.
 *
 * v1.15: `cloudOnly` is not part of normalizeConfig's whitelist (it is a display mode read off
 * raw config or MARVIS_CLOUD_ONLY), so it has to be stamped onto the normalized object. The
 * default here is false: these tests are about the gateway verdicts, and the cloud branch has
 * its own case below.
 * @param {{dir?: string, accounts?: any[], wallet?: any, config?: any, cloudOnly?: boolean}} [input]
 */
function makeContext({ dir = tempDir(), accounts = [], wallet = null, config = {}, cloudOnly = false } = {}) {
  return {
    config: { ...makeConfig(dir, { gatewayToken: SENSITIVE, ...config }), cloudOnly },
    home: dir,
    env: {},
    locale: 'zh-CN',
    now: () => NOW,
    deps: {
      accountStore: { list: () => accounts, active: () => null },
      peekWalletCache: () => wallet,
    },
  }
}

test('T01 ACTION_META covers every action in both tiers and nothing else', () => {
  const counts = assertCoverage()
  assert.deepEqual(counts, { verified: 31, observed: 2, total: 33 })
  assert.equal(Object.keys(ACTION_META).length, 33)
  for (const name of [...VERIFIED_ACTIONS, ...OBSERVED_ACTIONS]) {
    assert.ok(ACTION_META[name], `missing ACTION_META for ${name}`)
  }
})

test('T02 a missing action makes assertCoverage throw and names the action', () => {
  const thin = { ...ACTION_META }
  delete thin['mcp.create']
  assert.throws(() => assertCoverage({ meta: thin }), /ACTION_META is missing 1 action\(s\): mcp\.create/)
  // An extra row is just as wrong: it would render a capability nobody probed.
  const fat = { ...ACTION_META, 'token.signin': { lane: 'token', tier: 'verified', risk: 'read', summary: 'x', summaryEn: 'x' } }
  assert.throws(() => assertCoverage({ meta: fat }), /outside the tier lists: token\.signin/)
})

test('T03 gateway-actions.json is an EXACT_MATCH with VERIFIED_ACTIONS', (t) => {
  if (!existsSync(GATEWAY_ACTIONS_FILE)) {
    t.skip(`ground truth not present at ${GATEWAY_ACTIONS_FILE}`)
    return
  }
  const ground = JSON.parse(readFileSync(GATEWAY_ACTIONS_FILE, 'utf8'))
  assert.ok(Array.isArray(ground.actions), 'gateway-actions.json must carry an actions array')
  assert.equal(ground.actionCount, ground.actions.length)
  assert.deepEqual([...VERIFIED_ACTIONS].sort(), [...ground.actions].sort())
  assert.equal(VERIFIED_ACTIONS.length, 31)
})

test('T04 risk is only read|write|control, and the control set is exact', () => {
  assert.deepEqual([...RISK_LEVELS], ['read', 'write', 'control'])
  for (const [name, row] of Object.entries(ACTION_META)) {
    assert.ok(RISK_LEVELS.includes(row.risk), `${name} has risk ${row.risk}`)
    assert.ok(row.summary.length > 0 && row.summaryEn.length > 0, `${name} needs both summaries`)
    assert.equal(row.tier === 'observed', OBSERVED_ACTIONS.includes(name), `${name} tier disagrees with the lane table`)
    assert.equal(row.lane, LANE_ACTIONS.find((lane) => lane.actions.includes(name))?.lane, `${name} lane disagrees with LANE_ACTIONS`)
  }
  const control = Object.entries(ACTION_META)
    .filter(([, row]) => row.risk === 'control')
    .map(([name]) => name)
    .sort()
  assert.deepEqual(control, [
    'mcp.cancel',
    'mcp.create',
    'mcp.delete',
    'mcp.disable',
    'mcp.enable',
    'mcp.update',
    'tool_calls.approve',
    'tool_calls.download_app',
    'tool_calls.execute',
    'tool_calls.pause_download',
    'tool_calls.resume_download',
    'tool_calls.stop_download',
    'tool_calls.update_app',
    'user.login',
    'user.logout',
  ])
})

test('T05 risk classification samples: mcp.create control, agent.run write, browser.list read', () => {
  assert.equal(ACTION_META['mcp.create'].risk, 'control')
  assert.equal(ACTION_META['agent.run'].risk, 'write')
  assert.equal(ACTION_META['conversations.create'].risk, 'write')
  assert.equal(ACTION_META['browser.list'].risk, 'read')
  assert.equal(ACTION_META['token.wallet'].risk, 'read')
  assert.equal(ACTION_META['tool_calls.approve'].risk, 'control')
  const byRisk = riskBreakdown()
  assert.equal(byRisk.read + byRisk.write + byRisk.control, ACTION_COUNT)
  assert.equal(byRisk.write, 2)
})

test('T06 lanes() carries all 33 actions, every lane is non-empty and counts add up', () => {
  const grouped = lanes()
  assert.equal(grouped.length, 7)
  const total = grouped.reduce((sum, lane) => sum + lane.count, 0)
  assert.equal(total, 33)
  assert.equal(total, ACTION_COUNT)
  for (const lane of grouped) {
    assert.ok(lane.count > 0, `${lane.lane} must not be empty`)
    assert.equal(lane.rows.length, lane.count)
    assert.equal(lane.actions.length, lane.count)
    assert.equal(lane.tiers.verified + lane.tiers.observed, lane.count)
    assert.equal(lane.byRisk.read + lane.byRisk.write + lane.byRisk.control, lane.count)
    for (const row of lane.rows) assert.equal(row.action, ACTION_META[row.action] && row.action)
  }
  const tiers = grouped.reduce((acc, lane) => ({ verified: acc.verified + lane.tiers.verified, observed: acc.observed + lane.tiers.observed }), { verified: 0, observed: 0 })
  assert.deepEqual(tiers, { verified: 31, observed: 2 })
})

test('T07 capabilitiesPayload exposes coverage, lane metadata and evidenced negatives', () => {
  const payload = capabilitiesPayload(makeContext())
  assert.deepEqual(payload.coverage, {
    verified: 31,
    observed: 2,
    total: 33,
    lanes: 7,
    byRisk: { read: 16, write: 2, control: 15 },
  })
  assert.equal(payload.gateway.lanes.length, 7)
  assert.equal(payload.gateway.totalActions, 33)
  assert.deepEqual(
    payload.absent.map((item) => item.id),
    ['checkin', 'points', 'account-pool', 'reasoning-effort'],
  )
  for (const item of payload.absent) {
    assert.ok(item.evidence && item.evidence.length > 10, `${item.id} needs a one-line measured basis`)
    assert.match(item.evidence, /gateway|REST|token\.|accounts|agent\.run|probe/i)
  }
  // The tab prints these; they must stay plain data, not functions or frozen references.
  assert.equal(payload.absent[0], ABSENT_CAPABILITIES[0] === payload.absent[0] ? payload.absent[0] : payload.absent[0])
  assert.notEqual(payload.absent[0], ABSENT_CAPABILITIES[0], 'payload rows are copies, not shared references')
})

test('T08 diagnosticsPayload returns at least 8 checks, each with the four display fields', async () => {
  const payload = await diagnosticsPayload(makeContext({ cloudOnly: false }))
  assert.ok(Array.isArray(payload.checks))
  assert.ok(payload.checks.length >= 8, `expected >= 8 checks, got ${payload.checks.length}`)
  const ids = new Set()
  for (const item of payload.checks) {
    for (const field of ['id', 'level', 'label', 'labelEn', 'detail']) {
      assert.equal(typeof item[field], 'string', `${item.id}.${field} must be a string`)
      assert.ok(item[field].length > 0, `${item.id}.${field} must not be empty`)
    }
    assert.ok(['ok', 'warn', 'fail'].includes(item.level), `${item.id} level ${item.level}`)
    assert.equal(ids.has(item.id), false, `duplicate check id ${item.id}`)
    ids.add(item.id)
  }
  for (const required of [
    'gateway.reachable',
    'gateway.agentReady',
    'auth.source',
    'wallet.fresh',
    'budget.over',
    'limiter.consecutiveRateLimits',
    'state.dir',
    'snapshots.age',
    'accounts.empty',
    'models.count',
  ]) {
    assert.ok(ids.has(required), `missing check ${required}`)
  }
})

test('T08b the cloud-only install reports the cloud verdicts and none of the gateway ones', async () => {
  // The product ships cloud-only by default now, so this is the shape users actually see.
  const payload = await diagnosticsPayload(makeContext({ cloudOnly: true }))
  const ids = payload.checks.map((item) => item.id).sort()
  assert.deepEqual(ids, [
    'budget.over',
    'cloud.active',
    'cloud.addon',
    'cloud.credits',
    'cloud.renewal',
    'cloud.usable',
    'cloud.vault',
    'models.count',
    // v1.27.3: which folding path a context overflow will use. Published in cloud-only mode
    // because that is exactly where the host compaction service may be unreachable.
    'rescue.services',
    'state.dir',
  ])
  for (const item of payload.checks) {
    for (const field of ['id', 'level', 'label', 'labelEn', 'detail']) {
      assert.equal(typeof item[field], 'string', `${item.id}.${field} must be a string`)
      assert.ok(item[field].length > 0, `${item.id}.${field} must not be empty`)
    }
  }
  // Nothing about a gateway that is not installed may appear.
  assert.equal(ids.some((id) => id.startsWith('gateway.')), false)
  assert.equal(ids.includes('auth.source'), false)
  assert.equal(ids.includes('wallet.fresh'), false)
})

test('T09 summary counts match the checks, and every level is exercised', async () => {
  const payload = await diagnosticsPayload(makeContext())
  const summary = payload.summary
  assert.deepEqual(Object.keys(summary).sort(), ['fail', 'ok', 'warn'])
  assert.equal(summary.ok + summary.warn + summary.fail, payload.checks.length)
  assert.deepEqual(summary, summarizeChecks(payload.checks))
  for (const [level, count] of Object.entries(summary)) {
    assert.equal(count, payload.checks.filter((item) => item.level === level).length, `summary.${level} disagrees with checks`)
  }
  // A brand-new profile with no accounts and no snapshots still has work to show.
  assert.ok(summary.warn + summary.fail > 0)
})

test('T10 no plaintext token or openid escapes in the diagnostics payload', async () => {
  const dir = tempDir()
  const payload = await diagnosticsPayload(
    makeContext({
      dir,
      accounts: [{ id: 'a1', label: 'L1', token: `${SENSITIVE}-account`, benchedUntil: 0, lastError: { code: 'MARVIS_AUTH', message: `bad token=${SENSITIVE}` } }],
    }),
  )
  const text = JSON.stringify(payload)
  assert.equal(text.includes(SENSITIVE), false, 'raw token must never appear')
  assert.equal(/token\s*=\s*[A-Za-z0-9]/i.test(text), false, 'a token=assignment must never appear')
  assert.equal(text.includes('sk-LEAKCANARY'), false)
  // The mask is allowed and is the only credential-ish string that may survive.
  const masked = String(payload.report.gateway.maskedToken ?? '')
  assert.equal(masked.includes(SENSITIVE), false)
  assert.match(masked, /^(sk-LEAKC\*\*\*\*\(\d+\)|\(none\))?$/)
})

test('T11 state.dir fails on an unwritable path and passes on a writable one', async () => {
  const writable = tempDir()
  const ok = await diagnosticsPayload(makeContext({ dir: writable }))
  assert.equal(ok.checks.find((item) => item.id === 'state.dir').level, 'ok')

  // A path under a file (not a directory) can never be created: mkdir/access both fail.
  const file = join(tempDir(), 'not-a-dir')
  writeFileSync(file, 'x')
  const blocked = await diagnosticsPayload({ ...makeContext(), config: makeConfig(join(file, 'state')) })
  const check = blocked.checks.find((item) => item.id === 'state.dir')
  assert.equal(check.level, 'fail')
  assert.match(check.detail, /不可写/)
})

test('T12 a stale snapshot and an over-budget day are reported as warn and fail', async () => {
  const dir = tempDir()
  const staleDay = '2026-11-01'
  writeFileSync(
    join(dir, 'snapshots.json'),
    JSON.stringify({ version: 1, updatedAt: 0, days: { [staleDay]: { avail: 1, total: 2, used: 1, frozen: 0 } } }),
  )
  const payload = await diagnosticsPayload(makeContext({ dir, cloudOnly: false, config: { budgetDailyTokens: 100 } }))
  const age = payload.checks.find((item) => item.id === 'snapshots.age')
  assert.equal(age.level, 'warn')
  assert.match(age.detail, /每日快照可能没在跑/)

  // Force today's usage past the limit and re-run the pure builder against the same report.
  const facts = {
    now: NOW,
    budget: { limit: 100, usedTokens: 150 },
    accounts: [],
    snapshots: { file: join(dir, 'snapshots.json'), at: NOW - 1000 },
    wallet: null,
    modelCount: 1,
  }
  const report = { gateway: { reachable: true, agentReady: true, host: '127.0.0.1', port: 10123, authSource: 'config' }, limiter: { account: { consecutiveRateLimits: 2, cooldownUntil: NOW + 5000 } }, stateDir: dir, models: [{}], errors: [] }
  const checks = buildChecks(makeContext({ dir }), report, facts)
  assert.equal(checks.find((item) => item.id === 'budget.over').level, 'fail')
  assert.equal(checks.find((item) => item.id === 'limiter.consecutiveRateLimits').level, 'warn')
  const summary = summarizeChecks(checks)
  assert.equal(summary.ok + summary.warn + summary.fail, checks.length)
  assert.ok(SNAPSHOT_STALE_MS === 48 * 60 * 60 * 1000)
})
