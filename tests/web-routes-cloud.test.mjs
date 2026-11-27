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
