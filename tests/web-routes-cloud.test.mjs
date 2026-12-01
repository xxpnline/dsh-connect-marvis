/**
 * K-WRC01..K-WRC06: the cloud routes.
 *
 * These pin the things a console depends on: the list route is a masked projection, a POST
 * action reads the body as JSON (never as a form), and an unknown action is a 400 rather than
 * a 500.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  cloudAccountsPayload,
  cloudCheckPayload,
  cloudAuthorizePayload,
  cloudPoolPayload,
  runCloudAction,
} from '../lib/web-routes-cloud.js'
import { readCloudAccounts, upsertAccount, writeCloudAccounts } from '../lib/cloud-accounts.js'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-wrc-'))
  return { home, env: { MARVIS_STATE_DIR: join(home, 'state') }, dispose: () => rmSync(home, { recursive: true, force: true }) }
}

function req(body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? {})
  const listeners = { data: [], end: [], error: [] }
  const handle = {
    on(event, listener) {
      listeners[event].push(listener)
      return handle
    },
  }
  queueMicrotask(() => {
    if (text) listeners.data.forEach((listener) => listener(Buffer.from(text, 'utf8')))
    listeners.end.forEach((listener) => listener())
  })
  return handle
}

function seed(box) {
  upsertAccount(
    {
      openid: 'openid-aaaa',
      label: '示例用户',
      loginType: 'WX',
      accessToken: 'mv_secret_token',
      refreshToken: 'rt_secret',
      guid: 'g',
      expiresAt: 2_000_000_000,
      savedAt: 1_700_000_000_000,
    },
    box,
  )
}

test('K-WRC01 the list payload is masked and names the active account', () => {
  const box = sandbox()
  try {
    seed(box)
    const payload = cloudAccountsPayload(box)
    assert.equal(payload.ok, true)
    assert.equal(payload.count, 1)
    assert.equal(payload.active, 'openid-aaaa')
    assert.equal(payload.accounts[0].label, '示例用户')
    assert.ok(!JSON.stringify(payload).includes('mv_secret_token'))
  } finally {
    box.dispose()
  }
})

test('K-WRC02 the authorize payload publishes a state and a URL', () => {
  const payload = cloudAuthorizePayload({ random: () => 0.5 }, 'WX')
  assert.equal(payload.loginType, 'WX')
  assert.ok(payload.state.length > 0)
  assert.ok(payload.url.includes('open.weixin.qq.com'))
})

test('K-WRC03 select/rename/remove round-trip through the action dispatcher', async () => {
  const box = sandbox()
  try {
    seed(box)
    upsertAccount(
      { openid: 'openid-bbbb', label: 'x', loginType: 'QC', accessToken: 't', refreshToken: '', guid: '', expiresAt: 0, savedAt: 0 },
      box,
    )
    const selected = await runCloudAction('cloud-select', req({ openid: 'openid-bbbb' }), box)
    assert.equal(selected.active, 'openid-bbbb')
    const renamed = await runCloudAction('cloud-rename', req({ openid: 'openid-bbbb', label: '新名字' }), box)
    assert.equal(renamed.accounts.find((a) => a.openid === 'openid-bbbb').label, '新名字')
    const removed = await runCloudAction('cloud-remove', req({ openid: 'openid-bbbb' }), box)
    assert.equal(removed.count, 1)
  } finally {
    box.dispose()
  }
})

test('K-WRC04 an unknown action is refused', async () => {
  await assert.rejects(() => runCloudAction('cloud-nonsense', req({}), {}), /unknown cloud action/)
})

test('K-WRC05 a missing openid is a shaped 400, not a crash', async () => {
  const box = sandbox()
  try {
    seed(box)
    await assert.rejects(() => runCloudAction('cloud-select', req({}), box), /`openid` is required/)
  } finally {
    box.dispose()
  }
})

test('K-WRC06 a body that is not JSON is refused before any account work', async () => {
  const box = sandbox()
  try {
    seed(box)
    await assert.rejects(() => runCloudAction('cloud-rename', req('this-is-not-json'), box), /not valid JSON/)
    assert.equal(cloudAccountsPayload(box).count, 1, 'the vault is untouched')
  } finally {
    box.dispose()
  }
})

const CHECK_URL = '/marvis_client_login/marvis_check_login'
const REFRESH_URL = '/marvis_client_login/marvis_refresh_token'

function fakeFetch(routes) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url: String(url), body: init?.body })
    for (const [needle, answer] of routes) {
      if (String(url).includes(needle)) return { status: 200, ok: true, json: async () => answer }
    }
    return { status: 500, ok: false, json: async () => ({}) }
  }
  impl.calls = calls
  return impl
}

function seedAged(box, expiresAt, savedAt) {
  upsertAccount(
    {
      openid: 'openid-aaaa',
      label: '示例用户',
      loginType: 'WX',
      accessToken: 'mv_secret_token',
      refreshToken: 'rt_secret',
      guid: 'g',
      expiresAt,
      savedAt,
    },
    box,
  )
}

test('K-WRC07 a live login is reported live and the vault is left alone', async () => {
  const box = sandbox()
  try {
    seed(box)
    const before = cloudAccountsPayload(box).accounts[0]
    const fetchImpl = fakeFetch([[CHECK_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: '2592000' } }]])
    const payload = await cloudCheckPayload({ ...box, now: () => 1_700_000_000_000, fetchImpl }, 'openid-aaaa')
    assert.equal(payload.ok, true)
    assert.equal(payload.checked.length, 1)
    assert.equal(payload.checked[0].state, 'live')
    assert.equal(payload.checked[0].reason, '')
    assert.equal(fetchImpl.calls.length, 1, 'check_login only — no renewal for a fresh lease')
    assert.ok(fetchImpl.calls[0].url.includes(CHECK_URL))
    assert.equal(cloudAccountsPayload(box).accounts[0].expiresAt, before.expiresAt, 'the vault is untouched')
  } finally {
    box.dispose()
  }
})

test('K-WRC08 a session the server has forgotten is reported expired with the server reason', async () => {
  const box = sandbox()
  try {
    seed(box)
    const fetchImpl = fakeFetch([[CHECK_URL, { code: -101, msg: 'redis: nil' }]])
    const payload = await cloudCheckPayload({ ...box, fetchImpl }, 'openid-aaaa')
    assert.equal(payload.checked[0].state, 'expired')
    assert.equal(payload.checked[0].reason, 'redis: nil')
    assert.equal(payload.checked[0].tail, 'aaaa')
    assert.ok(!JSON.stringify(payload).includes('mv_secret_token'), 'no credential echo')
    assert.ok(!JSON.stringify(payload).includes('rt_secret'), 'no credential echo')
  } finally {
    box.dispose()
  }
})

test('K-WRC09 a 30-day lease with one day left is renewed and the new expiry is written back', async () => {
  const box = sandbox()
  try {
    const DAY = 86_400
    const nowSeconds = 1_700_000_000
    // Captured 29 days ago for a 30-day lease: one day left. The probe reports that same day.
    seedAged(box, nowSeconds + DAY, (nowSeconds - 29 * DAY) * 1000)
    const fetchImpl = fakeFetch([
      [CHECK_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: String(DAY) } }],
      [REFRESH_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: '2592000' } }],
    ])
    const now = () => nowSeconds * 1000
    const payload = await cloudCheckPayload({ ...box, now, fetchImpl }, 'openid-aaaa')
    // This is the regression guard: trusting the probe's remaining seconds as a NEW lease start
    // collapses 30 days into 1 and the threshold can never fire again.
    assert.equal(payload.checked[0].state, 'renewed')
    assert.equal(payload.checked[0].expiresInSeconds, 2592000)
    assert.equal(fetchImpl.calls.length, 2, 'check then refresh')
    assert.ok(fetchImpl.calls[1].url.includes(REFRESH_URL))
    const after = cloudAccountsPayload({ ...box, now }).accounts[0]
    assert.equal(after.expiresAt, nowSeconds + 2592000, 'the lease the server granted is persisted')
    assert.equal(after.savedAt, nowSeconds * 1000, 'the capture stamp moves with it')
    assert.equal(after.expired, false)
  } finally {
    box.dispose()
  }
})

test('K-WRC09b two probes in a row never shrink the lease the server granted', async () => {
  const box = sandbox()
  try {
    const DAY = 86_400
    const nowSeconds = 1_700_000_000
    // A 60-day lease captured 31 days ago: 29 days left, so `shouldRefresh` is true
    // (half of the 60-day lease is 30 days, and 29 < 30).
    seedAged(box, nowSeconds + 29 * DAY, (nowSeconds - 31 * DAY) * 1000)
    // The endpoint answers `expires_in: 7200` to every call regardless of what was granted.
    const fetchImpl = fakeFetch([
      [CHECK_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: '7200' } }],
      [REFRESH_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: '7200' } }],
    ])
    const now = () => nowSeconds * 1000
    await cloudCheckPayload({ ...box, now, fetchImpl }, 'openid-aaaa')
    const first = cloudAccountsPayload({ ...box, now }).accounts[0]
    // 7200 < the 29 days that were left, so `renewedExpiry` keeps the old expiry: the lease did
    // not grow, therefore the capture stamp must stay put.
    assert.equal(first.expiresAt, nowSeconds + 29 * DAY, 'a shorter grant never truncates the lease')
    assert.equal(first.savedAt, (nowSeconds - 31 * DAY) * 1000, 'the lease start is untouched')

    // Second probe, one hour later. If the first click had rewritten `savedAt` to "now" the
    // derived lifetime would have collapsed to the time since that click and this assertion
    // would see a lease of hours instead of days.
    const later = nowSeconds + 3600
    await cloudCheckPayload({ ...box, now: () => later * 1000, fetchImpl }, 'openid-aaaa')
    const second = cloudAccountsPayload({ ...box, now: () => later * 1000 }).accounts[0]
    assert.equal(second.savedAt, (nowSeconds - 31 * DAY) * 1000, 'two clicks still leave the lease start alone')
    const leaseDays = (second.expiresAt - second.savedAt / 1000) / DAY
    assert.equal(leaseDays, 60, 'the lease is still the 60 days that were granted, not 2 hours')
  } finally {
    box.dispose()
  }
})

test('K-WRC09c a probe that does grant a longer lease still moves the capture stamp', async () => {
  const box = sandbox()
  try {
    const DAY = 86_400
    const nowSeconds = 1_700_000_000
    seedAged(box, nowSeconds + DAY, (nowSeconds - 29 * DAY) * 1000)
    const fetchImpl = fakeFetch([
      [CHECK_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: '7200' } }],
      [REFRESH_URL, { code: 0, user_info: { access_token: 'mv_secret_token', expires_in: String(60 * DAY) } }],
    ])
    const now = () => nowSeconds * 1000
    await cloudCheckPayload({ ...box, now, fetchImpl }, 'openid-aaaa')
    const after = cloudAccountsPayload({ ...box, now }).accounts[0]
    assert.equal(after.expiresAt, nowSeconds + 60 * DAY)
    assert.equal(after.savedAt, nowSeconds * 1000, 'a real grant restarts the lease here')
  } finally {
    box.dispose()
  }
})

test('K-WRC10 an unknown openid is refused instead of silently checking nothing', async () => {
  const box = sandbox()
  try {
    seed(box)
    await assert.rejects(
      () => cloudCheckPayload({ ...box, fetchImpl: fakeFetch([]) }, 'openid-missing'),
      /no such account: sing/, // tailOf('openid-missing')
    )
  } finally {
    box.dispose()
  }
})

test('K-WRC11 a transport failure is reported unknown, never as a dead account', async () => {
  const box = sandbox()
  try {
    seed(box)
    const boom = async () => {
      throw new Error('socket hang up')
    }
    const payload = await cloudCheckPayload({ ...box, fetchImpl: boom }, 'openid-aaaa')
    assert.equal(payload.checked[0].state, 'unknown')
    assert.match(payload.checked[0].reason, /socket hang up/)
  } finally {
    box.dispose()
  }
})

test('K-WRC12 the cloud-check action merges the health report with the masked vault', async () => {
  const box = sandbox()
  try {
    seed(box)
    const fetchImpl = fakeFetch([[CHECK_URL, { code: -101, msg: 'redis: nil' }]])
    const payload = await runCloudAction('cloud-check', req({}), { ...box, fetchImpl })
    assert.equal(payload.ok, true)
    assert.equal(payload.checked[0].state, 'expired')
    assert.equal(payload.count, 1)
    assert.equal(payload.active, 'openid-aaaa')
    assert.ok(!JSON.stringify(payload).includes('mv_secret_token'))
  } finally {
    box.dispose()
  }
})

// --- v1.1: the in-console sign-in round ------------------------------------------------------

test('K-WRC13 a QR round that cannot start a browser is a shaped failure, not a thrown route', async () => {
  // Starting a browser is the heavy, fragile part. The console keeps the paste box as a
  // fallback, so this route must report the failure instead of turning it into a 500.
  const { cloudQrStartPayload } = await import('../lib/web-routes-cloud.js')
  const payload = await cloudQrStartPayload({ qr: { browserPath: 'H:/definitely/not/a/browser.exe' } }, 'WX')
  assert.equal(payload.ok, true)
  assert.equal(payload.session.phase, 'failed')
  assert.equal(payload.session.loginType, 'WX')
  assert.equal(payload.session.qr, '')
  assert.match(payload.session.reason, /browser not found/)
})

test('K-WRC13b a call with no provider fails before it spawns anything', async () => {
  // The env-independence sweep calls every export with no arguments. Before this guard existed it
  // launched a real headless browser, and the record flipped between "resolved" and "never
  // settles" depending on whether Chrome painted in time — a green product reported as a red gate.
  const { cloudQrStartPayload } = await import('../lib/web-routes-cloud.js')
  for (const missing of [undefined, '', 'nope', 'qc']) {
    const payload = await cloudQrStartPayload({ qr: { browserPath: 'H:/definitely/not/a/browser.exe' } }, missing)
    assert.equal(payload.ok, true)
    assert.equal(payload.session.phase, 'failed')
    assert.match(payload.session.reason, /loginType must be QC or WX/)
    // Nothing was spawned, so there is not even a session id to poll.
    assert.equal(payload.session.id, '')
    assert.equal(payload.session.qr, '')
  }
})

test('K-WRC14 polling and cancelling an unknown round is empty rather than an error', async () => {
  const { cloudQrPollPayload } = await import('../lib/web-routes-cloud.js')
  const unknown = 'qr_deadbeefdead'
  assert.deepEqual(cloudQrPollPayload(unknown), { ok: true, session: null })
  // Cancel with a session id is accepted; the round was never open, so nothing changes.
  const payload = await runCloudAction('cloud-qr-cancel', req({ sessionId: unknown }), {})
  assert.equal(payload.ok, true)
  // Poll without a session id is a shaped 400, not a crash.
  await assert.rejects(() => runCloudAction('cloud-qr-poll', req({}), {}), /`sessionId` is required/)
  await assert.rejects(() => runCloudAction('cloud-qr-start', req('not json'), {}), /not valid JSON/)
})

test('K-WRC15 the login exchange carries the device id the round was opened with', async () => {
  // The endpoint answers -109 RC_PARAMS_INVALID when `Ual-Access-Guid` is missing (measured
  // 2026-11-27), so the exchange has to quote a non-empty device id on every path.
  const { exchangeCallback } = await import('../lib/cloud-accounts.js')
  const seen = []
  const fakeFetch = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers })
    return new Response('{"code":-107,"msg":"RC_NO_AUTH_ERR"}', { status: 200 })
  }
  await assert.rejects(
    () => exchangeCallback({ callback: 'https://x/y?code=c1', loginType: 'QC', fetchImpl: fakeFetch }),
    /login rejected/,
  )
  const headers = seen[0].headers
  const guid = headers['Ual-Access-Guid'] ?? headers['ual-access-guid']
  assert.ok(typeof guid === 'string' && guid.length > 0, 'every exchange must quote a device id')

  // An explicit device id wins, because a round must exchange under the id it authorised with.
  seen.length = 0
  await assert.rejects(
    () => exchangeCallback({ callback: 'https://x/y?code=c2', loginType: 'QC', guid: 'round-device', fetchImpl: fakeFetch }),
    /login rejected/,
  )
  const explicit = seen[0].headers
  assert.equal(explicit['Ual-Access-Guid'] ?? explicit['ual-access-guid'], 'round-device')

  // Credentials handed back in the body are accepted too: the endpoint is not guaranteed to
  // answer with Set-Cookie on every deployment.
  const bodyFetch = async () =>
    new Response(JSON.stringify({ code: 0, user_info: { access_token: 'mv_body', openid: 'openid-body', expires_in: 3600 } }), { status: 200 })
  const record = await exchangeCallback({ callback: 'https://x/y?code=c3', loginType: 'WX', guid: 'round-2', fetchImpl: bodyFetch })
  assert.equal(record.accessToken, 'mv_body')
  assert.equal(record.openid, 'openid-body')
  assert.equal(record.guid, 'round-2')
  assert.equal(record.loginType, 'WX')
})

test('K-WRC14 the bench payload also carries the switch policy', () => {
  const box = sandbox()
  try {
    // v1.22: the console renders the auto-switch toggle next to the accounts, and it reads the
    // policy out of this response rather than a tenth polling read. Two things matter: the
    // default is now OFF (so a fresh install does not silently rotate accounts during failures),
    // and no absolute path leaks to the browser — only the basename, like every other route.
    const fresh = cloudPoolPayload({ home: box.home, env: box.env })
    assert.equal(fresh.ok, true)
    assert.equal(fresh.policy.autoSwitch, false, 'rotation is off unless the user turns it on')
    assert.equal(fresh.policy.switchOnQuota, true)
    assert.equal(fresh.policyFile, 'pool-policy.json')
    assert.equal(JSON.stringify(fresh).includes(box.home), false, 'no absolute state path in the payload')

    // A written policy is reflected, and the payload itself never contains token material.
    seed(box)
    writeCloudAccounts(
      { ...readCloudAccounts(box), accounts: readCloudAccounts(box).accounts.map((a) => ({ ...a, accessToken: 'mv_leaky_token' })) },
      box,
    )
    const payload = cloudPoolPayload({ home: box.home, env: box.env })
    assert.equal(JSON.stringify(payload).includes('mv_leaky_token'), false)
  } finally {
    box.dispose()
  }
})
