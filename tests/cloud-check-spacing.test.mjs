/**
 * R14 — "check login status" must not be a burst either.
 *
 * One click on the cloud page walks the whole vault: a `marvis_check_login` probe per account, and
 * a renewal for every account inside the refresh window. With eight accounts that is up to sixteen
 * exchanges back to back, fired by a button — the same shape that gets the machine classified, and
 * it lands on the endpoint whose density is the trigger.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { CLOUD_CHECK_SPACING_MS, cloudCheckPayload } from '../.v2-test/targets/web-routes-cloud.js'
import { cloudAccountsPath } from '../.v2-test/targets/cloud-accounts.js'

const NOW_MS = Date.now()
const NOW_S = Math.floor(NOW_MS / 1000)
const DAY_MS = 24 * 60 * 60 * 1000
const DAY_S = 24 * 60 * 60

function sandbox(accounts) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-check-pace-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    cloudAccountsPath({ home, env: {} }),
    JSON.stringify({ version: 1, active: accounts[0].openid, accounts }),
  )
  return { home, dir, env: {}, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function account(openid, expiresAt, savedAt) {
  return {
    openid,
    label: 'acct-' + openid.slice(-4),
    loginType: 'CWX',
    accessToken: 'mv_' + openid,
    refreshToken: 'rt_' + openid,
    guid: 'guid-' + openid.slice(-4),
    expiresAt,
    savedAt,
  }
}

function probeBody(accessToken) {
  return JSON.stringify({ code: 0, msg: 'ok', data: { access_token: accessToken, expires_in: '2592000' } })
}

test('R14a: probing several accounts leaves a gap between them', async () => {
  const accounts = [
    account('openid-1', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS),
    account('openid-2', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS),
    account('openid-3', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS),
  ]
  const box = sandbox(accounts)
  try {
    const order = []
    await cloudCheckPayload({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      fetchImpl: async () => {
        order.push('probe')
        return new Response(probeBody('mv-x'), { status: 200, headers: { 'content-type': 'application/json' } })
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.deepEqual(order, ['probe', `wait:${CLOUD_CHECK_SPACING_MS}`, 'probe', `wait:${CLOUD_CHECK_SPACING_MS}`, 'probe'])
  } finally {
    box.dispose()
  }
})

test('R14b: one account never waits', async () => {
  const box = sandbox([account('openid-1', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS)])
  try {
    const order = []
    await cloudCheckPayload({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      fetchImpl: async () => {
        order.push('probe')
        return new Response(probeBody('mv-x'), { status: 200, headers: { 'content-type': 'application/json' } })
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    assert.deepEqual(order, ['probe'])
  } finally {
    box.dispose()
  }
})

test('R14c: the gap is measured per account, not per exchange', async () => {
  // The middle account is due for renewal, so it costs two exchanges; the gap still only appears
  // between accounts, never inside one account's probe-and-renew pair.
  const accounts = [
    account('openid-1', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS),
    account('openid-2', NOW_S + DAY_S, NOW_MS - 29 * DAY_MS),
    account('openid-3', NOW_S + 60 * DAY_S, NOW_MS - DAY_MS),
  ]
  const box = sandbox(accounts)
  try {
    const order = []
    await cloudCheckPayload({
      home: box.home,
      env: box.env,
      now: () => NOW_MS,
      fetchImpl: async () => {
        order.push('net')
        return new Response(probeBody('mv-x'), { status: 200, headers: { 'content-type': 'application/json' } })
      },
      sleep: async (ms) => { order.push(`wait:${ms}`) },
    })
    // probe, gap, (probe + renew), gap, probe
    assert.deepEqual(order, ['net', `wait:${CLOUD_CHECK_SPACING_MS}`, 'net', 'net', `wait:${CLOUD_CHECK_SPACING_MS}`, 'net'])
  } finally {
    box.dispose()
  }
})

test('R14d: the spacing default is a real delay', async () => {
  assert.ok(CLOUD_CHECK_SPACING_MS > 0)
  assert.ok(CLOUD_CHECK_SPACING_MS <= 5000, 'a probe sweep should not feel hung')
})
