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
  runCloudAction,
} from '../lib/web-routes-cloud.js'
import { upsertAccount } from '../lib/cloud-accounts.js'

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
      label: 'NORMAN',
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
    assert.equal(payload.accounts[0].label, 'NORMAN')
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
      label: 'NORMAN',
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
