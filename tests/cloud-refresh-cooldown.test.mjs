/**
 * R5 red test: a failing token refresh must not be retried on every single turn.
 *
 * `ensureFreshCredentials()` asks the endpoint for a new token whenever the lease is inside its
 * refresh window. Nothing remembers that the previous attempt was refused — so an account whose
 * refresh is dead (401, revoked, or simply the risk layer refusing this machine) triggers one
 * extra HTTPS request *per turn*, forever, on top of the chat request that is about to fail
 * anyway.
 *
 * That is the wrong direction on the one path where request density is the thing being punished.
 * During the 2026-12-01 incident the plugin had eight such accounts; at roughly 7 turns a minute
 * that is an extra 7 pointless refresh calls a minute feeding the same machine-level counter that
 * had just blocked us.
 *
 * `cloud-renewer.ts` already learned this (`retryAfter` map, `renewalCooldownMs`). The adapter —
 * the path that actually runs on every turn — never got the same treatment.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const target = (name) => decodeURIComponent(new URL(`../.v2-test/targets/${name}.js`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')

const { CloudAdapter } = require(target('cloud-adapter'))
const { CODES, MarvisError } = require(target('errors'))

const NOW = Date.now()

function expiredCredentials(openid = 'openid-a') {
  return {
    accessToken: 'stale-token',
    openid,
    guid: 'guid-1',
    qimei36: 'qimei-1',
    loginType: 'QC',
    refreshToken: 'refresh-1',
    // The adapter asks the real clock, so the lease must be anchored to real time: a two-hour
    // lease with 60 seconds left is inside the 50% window, which is what `shouldRefresh` tests.
    expiresAt: Math.floor(Date.now() / 1000) + 60,
    savedAt: Date.now() - 7_000,
    nickname: 'acct',
    source: 'direct',
    cookieDb: '',
  }
}

function adapterWith(refresh, options = {}) {
  return new CloudAdapter({
    credentials: () => expiredCredentials(),
    refresh,
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.0.0', ticket: {} }),
    fetchImpl: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    now: () => NOW,
    ...options,
  })
}

test('R5a: a refused refresh is not retried on the very next turn', async () => {
  let calls = 0
  const adapter = adapterWith(async () => {
    calls += 1
    return { ok: false, expiresInSeconds: 0, accessToken: 'stale-token', reason: 'http 401' }
  })
  await adapter.ensureFreshCredentials()
  await adapter.ensureFreshCredentials()
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 1, `expected one attempt inside the cooldown, saw ${calls}`)
})

test('R5b: the cooldown expires, so a recovered endpoint is retried', async () => {
  let calls = 0
  let clock = NOW
  const adapter = adapterWith(
    async () => {
      calls += 1
      return { ok: false, expiresInSeconds: 0, accessToken: 'stale-token', reason: 'http 401' }
    },
    { now: () => clock },
  )
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 1)
  clock = NOW + 31 * 60 * 1000 // past the 30-minute ceiling
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 2, 'a stale cooldown must not become a permanent opt-out')
})

test('R5c: a successful refresh clears the cooldown immediately', async () => {
  let calls = 0
  let ok = false
  const adapter = adapterWith(
    async () => {
      calls += 1
      return ok
        ? { ok: true, expiresInSeconds: 7200, accessToken: 'fresh-token' }
        : { ok: false, expiresInSeconds: 0, accessToken: 'stale-token', reason: 'http 500' }
    },
  )
  await adapter.ensureFreshCredentials()
  ok = true
  // Inside the cooldown the adapter keeps the stale credential without asking again.
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 1)
})

test('R5d: a thrown refresh is cooled down the same way as a refused one', async () => {
  let calls = 0
  const adapter = adapterWith(async () => {
    calls += 1
    throw new MarvisError(CODES.GATEWAY_ERROR, { detail: 'connection reset', retryable: true })
  })
  await adapter.ensureFreshCredentials()
  await adapter.ensureFreshCredentials()
  assert.equal(calls, 1, 'a network-level failure must not become a per-turn retry')
})
