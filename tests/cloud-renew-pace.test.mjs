/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R28 — a renewal is a request too, and it went out ahead of the gate.
 *
 * `ensureFreshCredentials` runs before the pacing gate because the token it produces is what the
 * chat POST carries. When the lease is inside the refresh window, one user turn therefore puts
 * two requests on the wire back to back: the refresh exchange and then the chat call, with no
 * interval at all between them. The chat call is gated; the refresh is not — and the refresh is
 * the one nobody asked for.
 *
 * The gate has to stay an optimisation here. A renewal that cannot reach the pacer must still
 * happen: it is advisory bookkeeping, and a working turn must never fail because a state file was
 * locked. That asymmetry (skip the slot, never skip the renewal) is what these cases pin down.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'

// The lease is wall-clock time: `shouldRefresh` reads `Date.now()` even when the adapter is
// handed a fake clock (the lease is a real-world fact, not a test concept). Fixtures therefore
// anchor to the real clock and only `#now()` — used for cooldown bookkeeping — is faked.
const now = Date.now()
const realSec = Math.floor(now / 1000)
const credentials = {
  openid: 'openid-a',
  loginType: 'QC',
  accessToken: 'token-a',
  refreshToken: 'refresh-a',
  guid: 'guid-a',
  // Inside the refresh window: `shouldRefresh` will ask for a renewal on every call.
  expiresAt: realSec + 60,
  // `savedAt` is milliseconds in the vault; `expiresAt` is seconds. Mixing them up makes the
  // lease look astronomically long and quietly disables every refresh assertion below.
  savedAt: now - 100_000,
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function chatBody(text) {
  return { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }
}

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

test('R28a: the renewal exchange takes a slot before it goes out', async () => {
  const order = []
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    now: () => now,
    config: { requestTimeoutMs: 5_000 },
    refresh: async () => {
      order.push('refresh')
      return { ok: true, expiresInSeconds: 7200, accessToken: 'token-renewed', reason: '' }
    },
    fetchImpl: async () => {
      order.push('fetch')
      return jsonResponse(chatBody('ok'))
    },
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: {} }),
    pace: async () => {
      order.push('pace')
      return 1
    },
    paceSettle: () => { order.push('settle') },
  })
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hi' }] }))
  assert.deepEqual(order.slice(0, 2), ['pace', 'settle'], 'the renewal must be paced before it is sent')
  assert.ok(order.includes('refresh'))
  assert.ok(order.indexOf('refresh') < order.lastIndexOf('fetch'), 'renewal still precedes the chat call')
})

test('R28b: a pacer that refuses does not stop the renewal', async () => {
  let refreshed = 0
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    now: () => now,
    config: { requestTimeoutMs: 5_000 },
    refresh: async () => {
      refreshed += 1
      return { ok: true, expiresInSeconds: 7200, accessToken: 'token-renewed', reason: '' }
    },
    fetchImpl: async () => jsonResponse(chatBody('ok')),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: {} }),
    pace: async () => { throw new Error('state lock unavailable') },
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(refreshed, 1, 'advisory renewal must survive a gate failure')
  assert.equal(chunks.at(-1)?.type, 'finish')
})

test('R28c: a call that does not need renewal does not take a renewal slot', async () => {
  const farFuture = { ...credentials, expiresAt: realSec + 60 * 60 * 24 * 30, savedAt: now }
  let paces = 0
  const adapter = new CloudAdapter({
    credentials: () => farFuture,
    now: () => now,
    config: { requestTimeoutMs: 5_000 },
    refresh: async () => {
      throw new Error('must not refresh')
    },
    fetchImpl: async () => jsonResponse(chatBody('ok')),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: {} }),
    pace: async () => { paces += 1; return paces },
    paceSettle: () => {},
  })
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(paces, 1, 'only the chat request is gated when no renewal happens')
})

test('R28d: a failed renewal is not retried by the gate path', async () => {
  let refreshed = 0
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    now: () => now,
    config: { requestTimeoutMs: 5_000 },
    refresh: async () => {
      refreshed += 1
      return { ok: false, expiresInSeconds: 0, accessToken: credentials.accessToken, reason: 'http 401' }
    },
    fetchImpl: async () => jsonResponse(chatBody('ok')),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: {} }),
    pace: async () => 1,
    paceSettle: () => {},
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(refreshed, 1)
  assert.equal(chunks.at(-1)?.type, 'finish')
  // And the turn still used the old token rather than failing.
  assert.ok(chunks.length > 0)
})

test('R28e: renewal still carries the risk code forward unchanged', () => {
  // Guard against the change shifting error classification: the adapter's retry policy is what
  // decides whether a refusal is worth another account.
  const adapter = new CloudAdapter({ credentials: () => credentials })
  const policy = adapter.providerRetryPolicy()
  assert.ok(Array.isArray(policy.retryableCodes))
  assert.ok(!policy.retryableCodes.includes(CODES.AUTH))
})
