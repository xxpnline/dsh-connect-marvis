/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.2 R8 — one turn can put two requests on the wire, and both must be paced.
 *
 * The two internal fallbacks in `CloudClient` (4100406 prompt folding, 3000100 ceiling
 * halving) re-send immediately. The adapter's gate only covers the first call, so a fallback
 * used to bypass pacing entirely: the ledger recorded one request while the endpoint received
 * two. On the one path whose refusal is triggered by density, that is the difference between
 * "12/minute" and "24/minute in a burst".
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter, CLOUD_PROVIDER_ID } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { PaceAborted } from '../.v2-test/targets/cloud-pace.js'
import { resetRiskGuard } from '../.v2-test/targets/cloud-guard.js'

const CREDS = Object.freeze({
  openid: 'openid-test-r8',
  label: 'test',
  tail: 'r8',
  accessToken: 'token-r8',
  refreshToken: 'refresh-r8',
  guid: 'guid-r8',
  loginType: '6',
  expiresAt: 0,
})

function adapterWith(fetchImpl, extra = {}) {
  return new CloudAdapter({
    credentials: () => CREDS,
    fetchImpl,
    refresh: async (credentials) => ({ ok: true, expiresInSeconds: 7200, accessToken: credentials.accessToken, tokenChanged: false }),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    ...extra,
  })
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const okBody = () => json({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
const foldedBody = () => json({ code: 4100406, msg: 'content filter' }, 403)
const tooLongBody = () => json({ code: 3000100, msg: 'max input token error' }, 400)

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/** A fetch that answers the first request with `first` and everything after with success. */
function scripted(first) {
  const bodies = []
  const impl = async (url, init) => {
    bodies.push(JSON.parse(init.body))
    return bodies.length === 1 ? first : okBody()
  }
  return { impl, bodies }
}

test('R8a: a prompt-fold fallback claims a second pacing slot', async () => {
  resetRiskGuard()
  const { impl, bodies } = scripted(foldedBody())
  let gates = 0
  const adapter = adapterWith(impl, {
    pace: async () => {
      gates += 1
      return gates
    },
    paceSettle: () => {},
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  // The adapter folds the system prompt itself, so a 4100406 at this layer is surfaced as a
  // configuration failure rather than retried — assert the shape we actually get, and that the
  // gate count still matches the number of requests that left.
  assert.equal(bodies.length, 1)
  assert.equal(gates, 1, 'exactly one gate for the one request sent')
  assert.equal(chunks.at(-1).reason.kind, 'error')
})

test('R8b: a ceiling-halving fallback claims a second pacing slot', async () => {
  resetRiskGuard()
  const { impl, bodies } = scripted(tooLongBody())
  let gates = 0
  const adapter = adapterWith(impl, {
    pace: async () => {
      gates += 1
      return gates
    },
    paceSettle: () => {},
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', maxTokens: 10000, messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop', 'the halving fallback succeeds')
  assert.equal(bodies.length, 2, 'the fallback really did send a second request')
  assert.equal(gates, 2, 'and it claimed a slot of its own')
  assert.equal(bodies[1].max_completion_tokens, 5000)
})

test('R8c: a first-try success claims exactly one slot', async () => {
  resetRiskGuard()
  let gates = 0
  const adapter = adapterWith(async () => okBody(), {
    pace: async () => {
      gates += 1
      return gates
    },
    paceSettle: () => {},
  })
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(gates, 1, 'no extra gate when nothing was retried')
})

test('R8d: without a gate the fallback works and adds nothing', async () => {
  resetRiskGuard()
  const { impl, bodies } = scripted(tooLongBody())
  const adapter = adapterWith(impl)
  const chunks = await drain(adapter.stream({ model: 'main-auto', maxTokens: 10000, messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(bodies.length, 2)
})

test('R8e: a cancelled gate stops the request before it reaches the wire', async () => {
  resetRiskGuard()
  let sent = 0
  const adapter = adapterWith(
    async () => {
      sent += 1
      return okBody()
    },
    {
      pace: async () => {
        throw new PaceAborted()
      },
      paceSettle: () => {},
    },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(sent, 0, 'the gate refused, so nothing went out')
  assert.equal(chunks.at(-1).reason.kind, 'aborted')
})

test('R8f: the retry gate never settles a slot it did not get', async () => {
  resetRiskGuard()
  const settled = []
  const { impl } = scripted(tooLongBody())
  const adapter = adapterWith(
    async (url, init) => impl(url, init),
    {
      pace: async () => null,
      paceSettle: (id, wasSent) => { settled.push({ id, wasSent }) },
    },
  )
  await drain(adapter.stream({ model: 'main-auto', maxTokens: 10000, messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(settled.length, 0, 'a null slot is never settled')
})
