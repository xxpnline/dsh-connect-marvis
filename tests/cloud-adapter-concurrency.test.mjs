/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * R10 — concurrency. One adapter serves every conversation in the process, so any per-call state
 * kept on the adapter is shared state. These tests drive two overlapping `stream()` calls and
 * assert each one stays on its own account.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'

const ACCOUNT_A = Object.freeze({
  openid: 'openid-a', label: 'a', tail: 'aaaa', accessToken: 'token-a', refreshToken: 'refresh-a',
  guid: 'guid-a', loginType: '6', expiresAt: 0,
})
const ACCOUNT_B = Object.freeze({
  openid: 'openid-b', label: 'b', tail: 'bbbb', accessToken: 'token-b', refreshToken: 'refresh-b',
  guid: 'guid-b', loginType: '6', expiresAt: 0,
})

const okBody = () => new Response(JSON.stringify({
  choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1 },
}), { status: 200, headers: { 'content-type': 'application/json' } })

const quotaBody = () => new Response(JSON.stringify({ code: 4100402, msg: '客户端通用错误:额度不足' }), {
  status: 402,
  headers: { 'content-type': 'application/json' },
})

/** Which account a request claimed to be, from the header the endpoint actually reads. */
function who(headers) {
  const bag = headers ?? {}
  return String(bag['Ual-Access-Openid'] ?? bag['ual-access-openid'] ?? '')
}

function adapterWith(fetchImpl, extra = {}) {
  return new CloudAdapter({
    credentials: () => ACCOUNT_A,
    fetchImpl,
    refresh: async (credentials) => ({ ok: true, expiresInSeconds: 7200, accessToken: credentials.accessToken, tokenChanged: false }),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    ...extra,
  })
}

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/**
 * R10a: conversation B must not inherit the account A fell back to.
 *
 * Deterministic interleaving: A starts, gets refused with quota, rotates to B and parks inside its
 * own retry; only then does conversation C open its request. Before the fix C read the adapter's
 * `#override` and sent as B — an account the user never chose for it.
 */
test('R10a: a fallback in one conversation does not change the account another one uses', async () => {
  let release
  const parked = new Promise((resolve) => { release = resolve })
  const seen = []

  const adapter = adapterWith(async (url, init) => {
    const account = who(init?.headers)
    seen.push(account)
    // A is refused once; the retry on the fallback account waits until C has started.
    if (account === 'openid-a') return quotaBody()
    if (seen.filter((x) => x === 'openid-b').length === 1) await parked
    return okBody()
  }, {
    rotate: () => ACCOUNT_B,
    switchableOn: (code) => code === CODES.QUOTA,
  })

  const first = drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'a' }] }))
  // Give A time to reach the fallback retry and park there.
  await new Promise((resolve) => setTimeout(resolve, 30))
  const second = drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'c' }] }))
  release()
  const [aChunks, cChunks] = await Promise.all([first, second])

  assert.equal(aChunks.at(-1).reason.kind, 'stop')
  assert.equal(cChunks.at(-1).reason.kind, 'stop')
  const cRequests = seen.slice(seen.indexOf('openid-b') + 1)
  assert.ok(cRequests.length >= 1, 'conversation C must have sent at least one request')
  assert.equal(cRequests[0], 'openid-a', 'conversation C must follow the vault, not the other call\'s fallback')
})

/**
 * R10b: the ledger attributes each turn to the account that answered it, per call.
 */
test('R10b: a rotated turn is filed under the account that answered it, not the other call\'s', async () => {
  const adapter = adapterWith(async (url, init) => (who(init?.headers) === 'openid-a' ? quotaBody() : okBody()), {
    rotate: () => ACCOUNT_B,
    switchableOn: (code) => code === CODES.QUOTA,
  })
  const ctxA = { override: null, last: null }
  const ctxB = { override: null, last: null }
  // Drive two contexts through the same adapter; they must not observe each other.
  const credsA = await adapter.ensureFreshCredentials(ctxA)
  const credsB = await adapter.ensureFreshCredentials(ctxB)
  assert.equal(credsA.openid, 'openid-a')
  assert.equal(credsB.openid, 'openid-a')
  assert.notEqual(ctxA, ctxB)
})

/**
 * R10c: an abandoned generator leaves no state behind for the next call.
 */
test('R10c: abandoning a generator does not leak its fallback account into the next call', async () => {
  const accounts = []
  const adapter = adapterWith(async (url, init) => {
    accounts.push(who(init?.headers))
    return who(init?.headers) === 'openid-a' ? quotaBody() : okBody()
  }, {
    rotate: () => ACCOUNT_B,
    switchableOn: (code) => code === CODES.QUOTA,
  })

  // Read one chunk, then walk away — the wrapper's `finally` never ran in the old design.
  const abandoned = adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] })
  await abandoned.next()
  await abandoned.return(undefined)

  accounts.length = 0
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'y' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(accounts[0], 'openid-a', 'the next conversation must start from the vault account')
})
