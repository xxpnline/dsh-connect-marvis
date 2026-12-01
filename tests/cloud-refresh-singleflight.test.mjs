/**
 * R11 — one account, one renewal in flight.
 *
 * Two conversations can enter `ensureFreshCredentials` at the same moment. Both read the same
 * lease, both decide it is due, and both ask the refresh endpoint. On the one path whose refusal
 * depends on request density that is a self-inflicted wound — and the two replies can disagree,
 * so the later write can replace a newer token with an older one.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { REFRESH_COOLDOWN_MS } from '../.v2-test/targets/cloud-adapter.js'

// The lease is anchored to the real clock on purpose: the refresh window is derived from the
// current time, and a fixed far-future lease would simply read as "not due", so the test would
// exercise nothing.
const NOW_MS = Date.now()
const NOW_S = Math.floor(NOW_MS / 1000)

/** A lease that is inside the refresh window: 30 days granted, 1 day left. */
const LEASE = Object.freeze({
  openid: 'openid-solo',
  label: 'solo',
  tail: 'solo',
  accessToken: 'token-old',
  refreshToken: 'refresh-old',
  guid: 'guid-solo',
  loginType: 'QC',
  expiresAt: NOW_S + 24 * 60 * 60,
  savedAt: NOW_MS - 30 * 24 * 60 * 60 * 1000,
})

function okBody() {
  return new Response(JSON.stringify({
    choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1 },
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function adapterWith(refresh, extra = {}) {
  return new CloudAdapter({
    credentials: () => LEASE,
    fetchImpl: async () => okBody(),
    refresh,
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    ...extra,
  })
}

/** A refresh that answers only when the test opens the gate, so both callers really overlap. */
function gatedRefresh() {
  let open
  const gate = new Promise((resolve) => { open = resolve })
  let calls = 0
  const refresh = async () => {
    calls += 1
    await gate
    return { ok: true, expiresInSeconds: 30 * 24 * 60 * 60, accessToken: 'token-new', tokenChanged: true }
  }
  return { refresh, open, count: () => calls }
}

test('R11a: two conversations renewing the same account make one request', async () => {
  const gated = gatedRefresh()
  const adapter = adapterWith(gated.refresh)

  const first = adapter.ensureFreshCredentials()
  const second = adapter.ensureFreshCredentials()
  // Both are parked on the same exchange; nothing may have finished yet.
  gated.open()
  const [a, b] = await Promise.all([first, second])

  assert.equal(gated.count(), 1, 'the endpoint must be asked once, not once per conversation')
  assert.equal(a.accessToken, 'token-new')
  assert.equal(b.accessToken, 'token-new')
})

test('R11b: a shared renewal gives both callers the same decision, including a refusal', async () => {
  const gated = gatedRefresh()
  const adapter = adapterWith(async () => {
    await gated.refresh()
    return { ok: false, expiresInSeconds: 0, accessToken: 'token-old', tokenChanged: false }
  })

  const first = adapter.ensureFreshCredentials()
  const second = adapter.ensureFreshCredentials()
  gated.open()
  const [a, b] = await Promise.all([first, second])

  assert.equal(gated.count(), 1)
  // A refused renewal is advisory: the caller keeps the credentials it had.
  assert.equal(a.accessToken, 'token-old')
  assert.equal(b.accessToken, 'token-old')
})

test('R11c: the shared slot is released, so the next turn renews normally', async () => {
  let calls = 0
  const adapter = adapterWith(async () => {
    calls += 1
    return { ok: true, expiresInSeconds: 30 * 24 * 60 * 60, accessToken: `token-${calls}`, tokenChanged: true }
  })

  const first = await adapter.ensureFreshCredentials()
  assert.equal(first.accessToken, 'token-1')
  // The second turn still holds the old lease (the adapter does not rewrite its source), so it
  // asks again — the point is that it is not stuck behind a promise that never cleared.
  const second = await adapter.ensureFreshCredentials()
  assert.equal(calls, 2)
  assert.equal(second.accessToken, 'token-2')
})

test('R11d: a thrown renewal is shared too, and still starts the cooldown', async () => {
  let calls = 0
  const adapter = adapterWith(async () => {
    calls += 1
    throw new Error('connection reset')
  })

  const [a, b] = await Promise.all([adapter.ensureFreshCredentials(), adapter.ensureFreshCredentials()])
  assert.equal(calls, 1, 'one reset is one reset')
  assert.equal(a.accessToken, 'token-old')
  assert.equal(b.accessToken, 'token-old')

  // Cooldown from the failure: the next call does not spend another request.
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 1)
  assert.ok(REFRESH_COOLDOWN_MS > 0)
})
