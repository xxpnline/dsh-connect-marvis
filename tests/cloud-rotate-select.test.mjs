/**
 * R20 — rotation must not make the next turn start on a different account (v1.24.9).
 *
 * `rotate()` benches the refused account and then calls `selectAccount(next.openid)`. That
 * rewrites `cloud-accounts.json`'s `active`, which is the account every FUTURE turn starts on.
 * Two consequences, both bad and both invisible:
 *
 *   1. A fallback is supposed to finish the turn it was invoked for. Making it the new default
 *      means the user's chosen account is silently replaced by whichever one happened to be next
 *      in the vault at the moment of a 429.
 *   2. The bench exists precisely so the refused account is rested, but the selection lands
 *      there permanently, so the next turn starts on the fallback and the turn after that has no
 *      idea which account it is on at all.
 *
 * The adapter already passes the alternates to the current call through `CallContext.override`;
 * persistence is exactly the part that must NOT happen.
 *
 * What must keep happening: the bench is written (that is what rests the account), and the
 * activity log still records the switch (that is the console's only history). Only the `active`
 * rewrite goes away.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { planRotation } from '../.v2-test/targets/cloud-rotate.js'

const NOW_MS = 1_800_000_000_000
const DAY_S = 24 * 60 * 60

function record(openid, { expiresAt = Math.floor(NOW_MS / 1000) + 30 * DAY_S, refreshToken = 'rt-' + openid } = {}) {
  return {
    openid,
    label: openid,
    loginType: 'QC',
    accessToken: 'mv_' + openid,
    refreshToken,
    guid: 'guid-' + openid,
    expiresAt,
    savedAt: NOW_MS - 30 * 24 * 60 * 60 * 1000,
  }
}

function sandbox(accounts, active) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-rotate-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'cloud-accounts.json'), JSON.stringify({ version: 1, active, accounts }))
  writeFileSync(join(dir, 'pool-policy.json'), JSON.stringify({ autoSwitch: true, switchOnAuth: true, switchOnQuota: true, switchOnRateLimit: true }))
  return {
    home,
    env: {},
    now: () => NOW_MS,
    accounts: () => JSON.parse(readFileSync(join(dir, 'cloud-accounts.json'), 'utf8')),
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

test('R20a: a rotation does not change the account the next turn starts on', () => {
  const box = sandbox([record('primary'), record('backup')], 'primary')
  try {
    const plan = planRotation({ credentials: { openid: 'primary', accessToken: 'mv_primary', loginType: 'QC', guid: 'g', expiresAt: 0, savedAt: 0, refreshToken: 'rt-primary' }, code: 'QUOTA', tried: ['primary'], options: box })
    assert.equal(plan.ok, true)
    assert.equal(plan.next?.openid, 'backup')
    assert.equal(box.accounts().active, 'primary', 'the stored selection must survive the fallback')
  } finally {
    box.dispose()
  }
})

test('R20b: the refused account is still benched, so it still rests', () => {
  const box = sandbox([record('primary'), record('backup')], 'primary')
  try {
    planRotation({ credentials: { openid: 'primary', accessToken: 'mv_primary', loginType: 'QC', guid: 'g', expiresAt: 0, savedAt: 0, refreshToken: 'rt-primary' }, code: 'QUOTA', tried: ['primary'], options: box })
    const pool = JSON.parse(readFileSync(join(box.home, 'marvis', 'cloud-pool.json'), 'utf8'))
    assert.equal(typeof pool.benched.primary, 'object')
    assert.ok(pool.benched.primary.until > NOW_MS)
  } finally {
    box.dispose()
  }
})

test('R20c: auto-switch off means no rotation and no bench', () => {
  const box = sandbox([record('primary'), record('backup')], 'primary')
  try {
    writeFileSync(join(box.home, 'marvis', 'pool-policy.json'), JSON.stringify({ autoSwitch: false }))
    const plan = planRotation({ credentials: { openid: 'primary', accessToken: 'mv_primary', loginType: 'QC', guid: 'g', expiresAt: 0, savedAt: 0, refreshToken: 'rt-primary' }, code: 'QUOTA', tried: ['primary'], options: box })
    assert.equal(plan.ok, false)
    assert.equal(plan.next, null)
    assert.equal(plan.reason, 'disabled')
  } finally {
    box.dispose()
  }
})

test('R20d: a dead-ended pool reports why instead of selecting nothing', () => {
  const box = sandbox([record('primary'), record('backup')], 'primary')
  try {
    const plan = planRotation({ credentials: { openid: 'primary', accessToken: 'mv_primary', loginType: 'QC', guid: 'g', expiresAt: 0, savedAt: 0, refreshToken: 'rt-primary' }, code: 'QUOTA', tried: ['primary', 'backup'], options: box })
    assert.equal(plan.ok, false)
    assert.equal(plan.next, null)
    assert.equal(plan.reason, 'exhausted')
  } finally {
    box.dispose()
  }
})

test('R20f: the rotate closure in index.ts never selects an account', () => {
  // Behaviour guards the rule; this guards the line. v1.24.9 deleted the only selectAccount
  // call inside `rotate:`. A future refactor could reintroduce it and still pass every test
  // above, because the rule now lives in cloud-rotate.ts while the violating call lived here.
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('rotate: (failed, error, tried)')
  assert.ok(start > 0, 'the rotate closure must still exist')
  const end = source.indexOf('},', start)
  const closure = source.slice(start, end)
  assert.equal(closure.includes('selectAccount'), false)
})

test('R20e: a risk-control refusal is not a rotation trigger at all', () => {
  const box = sandbox([record('primary'), record('backup')], 'primary')
  try {
    const plan = planRotation({ credentials: { openid: 'primary', accessToken: 'mv_primary', loginType: 'QC', guid: 'g', expiresAt: 0, savedAt: 0, refreshToken: 'rt-primary' }, code: 'MARVIS_RISK_BLOCKED', tried: ['primary'], options: box })
    assert.equal(plan.ok, false)
    assert.equal(plan.next, null)
    assert.equal(plan.reason, 'not-switchable')
    assert.equal(box.accounts().active, 'primary')
  } finally {
    box.dispose()
  }
})
