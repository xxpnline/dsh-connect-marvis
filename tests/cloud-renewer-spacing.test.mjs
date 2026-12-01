/**
 * R13 — a renewal sweep must not become a burst.
 *
 * `renewDueAccounts` walks the vault and renews every account whose lease is inside the refresh
 * window. Nothing spaced those exchanges apart: eight WeChat accounts all due after a machine has
 * been asleep arrive as eight requests inside one second — from the machine whose request density
 * is what gets it blocked, and in the one moment the user is doing nothing at all.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { RENEW_SPACING_MS, forgetRenewalCooldown, renewDueAccounts } from '../.v2-test/targets/cloud-renewer.js'
import { cloudAccountsPath } from '../.v2-test/targets/cloud-accounts.js'

const NOW_MS = Date.now()
const NOW_S = Math.floor(NOW_MS / 1000)
const DAY_MS = 24 * 60 * 60 * 1000
const DAY_S = 24 * 60 * 60

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-renew-pace-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  return {
    home,
    dir,
    env: {},
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** An account that is due: a 30-day lease with a day left. */
function due(openid) {
  return {
    openid,
    label: 'acct-' + openid.slice(-4),
    loginType: 'CWX',
    accessToken: 'mv_' + openid,
    refreshToken: 'rt_' + openid,
    guid: 'guid-' + openid.slice(-4),
    expiresAt: NOW_S + DAY_S,
    savedAt: NOW_MS - 29 * DAY_MS,
  }
}

function seed(box, accounts) {
  writeFileSync(cloudAccountsPath({ home: box.home, env: box.env }), JSON.stringify({ version: 1, active: accounts[0].openid, accounts }))
}

test('R13a: a sweep with several due accounts spaces its exchanges out', async () => {
  const box = sandbox()
  try {
    forgetRenewalCooldown()
    seed(box, [due('openid-1'), due('openid-2'), due('openid-3')])
    const order = []
    const sweeps = await renewDueAccounts({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      refresh: async (credentials) => {
        order.push(credentials.openid)
        return { ok: true, expiresInSeconds: 30 * DAY_S, accessToken: credentials.accessToken, tokenChanged: false }
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.equal(sweeps.renewed.length, 3)
    // Two gaps between three exchanges, and none after the last one.
    assert.deepEqual(order, ['openid-1', `wait:${RENEW_SPACING_MS}`, 'openid-2', `wait:${RENEW_SPACING_MS}`, 'openid-3'])
  } finally {
    forgetRenewalCooldown()
    box.dispose()
  }
})

test('R13b: an account that needs nothing does not consume a gap', async () => {
  const box = sandbox()
  try {
    forgetRenewalCooldown()
    // The middle account holds a 60-day lease: nothing to renew, so no exchange and no wait.
    const fresh = { ...due('openid-2'), expiresAt: NOW_S + 60 * DAY_S }
    seed(box, [due('openid-1'), fresh, due('openid-3')])
    const order = []
    await renewDueAccounts({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      refresh: async (credentials) => {
        order.push(credentials.openid)
        return { ok: true, expiresInSeconds: 30 * DAY_S, accessToken: credentials.accessToken, tokenChanged: false }
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.deepEqual(order, ['openid-1', `wait:${RENEW_SPACING_MS}`, 'openid-3'])
  } finally {
    forgetRenewalCooldown()
    box.dispose()
  }
})

test('R13c: a failed exchange still leaves the gap for the next one', async () => {
  const box = sandbox()
  try {
    forgetRenewalCooldown()
    seed(box, [due('openid-1'), due('openid-2')])
    const order = []
    const sweeps = await renewDueAccounts({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      refresh: async (credentials) => {
        order.push(credentials.openid)
        if (credentials.openid === 'openid-1') throw new Error('reset')
        return { ok: true, expiresInSeconds: 30 * DAY_S, accessToken: credentials.accessToken, tokenChanged: false }
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.deepEqual(sweeps.failed, ['openid-1'])
    assert.deepEqual(order, ['openid-1', `wait:${RENEW_SPACING_MS}`, 'openid-2'])
  } finally {
    forgetRenewalCooldown()
    box.dispose()
  }
})

test('R13d: spacing defaults to a real delay, and can be turned off', async () => {
  assert.ok(RENEW_SPACING_MS > 0)
  const box = sandbox()
  try {
    forgetRenewalCooldown()
    seed(box, [due('openid-1'), due('openid-2')])
    const order = []
    await renewDueAccounts({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      spacingMs: 0,
      refresh: async (credentials) => {
        order.push(credentials.openid)
        return { ok: true, expiresInSeconds: 30 * DAY_S, accessToken: credentials.accessToken, tokenChanged: false }
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.deepEqual(order, ['openid-1', 'openid-2'])
  } finally {
    forgetRenewalCooldown()
    box.dispose()
  }
})
