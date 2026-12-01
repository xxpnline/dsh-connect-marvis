/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.11 R22 — a slot reserved for a request that never leaves is a slot leaked forever.
 *
 * `CloudPacer.settle` is what re-arms the machine-wide interval, and `#slots` is what keeps an
 * unsettled claim alive. The adapter reserved a slot and settled it at send time, but two paths
 * could leave it claimed:
 *
 *   1. `client.prepare` threw (beacon addon missing, uskey too short, locked cookie jar). The
 *      slot was already reserved, the error propagated, and the slot stayed in `#slots` for the
 *      life of the process — one per failed mint.
 *   2. `client.post` threw (dead socket, DNS failure, aborted signal). The slot was settled
 *      before the throw, so this one did not leak a claim, but nothing re-armed the interval
 *      from the abandonment — the gate kept honouring a deadline that no live request owned.
 *
 * Both are silent: the turn reports the real error, and the gate quietly drifts out of step with
 * what actually left the machine. The fix is that every reserved slot is either settled as sent
 * or released as abandoned, on every path out of the attempt.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'

const CREDS = Object.freeze({
  openid: 'openid-test-r22',
  label: 'test',
  tail: 'r22',
  accessToken: 'token-r22',
  refreshToken: 'refresh-r22',
  guid: 'guid-r22',
  loginType: '6',
  expiresAt: 0,
})

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const okBody = () => json({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

function baseOptions(extra = {}) {
  return {
    credentials: () => CREDS,
    fetchImpl: async () => okBody(),
    refresh: async (credentials) => ({ ok: true, expiresInSeconds: 7200, accessToken: credentials.accessToken, tokenChanged: false }),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    ...extra,
  }
}

/** Records every settle call, so the test can tell "sent" from "abandoned" from "never". */
function settleSpy() {
  const calls = []
  return { calls, settle: (id, sent) => calls.push({ id, sent }) }
}

test('R22a: a slot claimed for a request whose minting throws is released as abandoned', async () => {
  let minted = 0
  const spy = settleSpy()
  const adapter = new CloudAdapter(baseOptions({
    mint: () => {
      minted += 1
      if (minted === 1) throw new Error('beacon addon is missing')
      return { uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }
    },
    pace: async () => 77,
    paceSettle: spy.settle,
  }))
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
  const end = chunks.at(-1)
  assert.equal(end.reason.kind, 'error', 'the mint failure must still be reported, not swallowed')
  assert.deepEqual(spy.calls, [{ id: 77, sent: false }], 'the reserved slot must be released, not left claimed')
})

test('R22b: a second turn after a failed mint still gets exactly one slot', async () => {
  let minted = 0
  const spy = settleSpy()
  const adapter = new CloudAdapter(baseOptions({
    mint: () => {
      minted += 1
      if (minted === 1) throw new Error('beacon addon is missing')
      return { uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }
    },
    pace: async () => 78,
    paceSettle: spy.settle,
  }))
  const message = { role: 'user', content: [{ type: 'text', text: 'hi' }] }
  await drain(adapter.stream({ model: 'main-auto', messages: [message] }))
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [message] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop', 'the retry must succeed')
  assert.deepEqual(
    spy.calls.map((call) => call.sent),
    [false, true],
    'one abandoned slot, then one sent slot — never two claims for one request',
  )
})

test('R22c: a slot is settled exactly once per request, never twice', async () => {
  const spy = settleSpy()
  const adapter = new CloudAdapter(baseOptions({ pace: async () => 79, paceSettle: spy.settle }))
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
  assert.equal(spy.calls.length, 1, 'one request, one settle')
  assert.equal(spy.calls[0].sent, true)
})

test('R22d: a transport failure after minting does not leave a second claim behind', async () => {
  let attempts = 0
  let slotId = 80
  const spy = settleSpy()
  const adapter = new CloudAdapter(baseOptions({
    fetchImpl: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('socket hang up')
      return okBody()
    },
    // A real pacer hands out a fresh id per claim; a constant here would make "same slot reused"
    // indistinguishable from "two claims", which is the whole thing this test is about.
    pace: async () => {
      slotId += 1
      return slotId
    },
    paceSettle: spy.settle,
  }))
  const message = { role: 'user', content: [{ type: 'text', text: 'hi' }] }
  const first = await drain(adapter.stream({ model: 'main-auto', messages: [message] }))
  assert.equal(first.at(-1).reason.kind, 'error')
  const second = await drain(adapter.stream({ model: 'main-auto', messages: [message] }))
  assert.equal(second.at(-1).reason.kind, 'stop')
  // Each attempt settles its own slot exactly once: the failed one was already sent, the retry
  // gets its own claim from the gate rather than reusing the settled one.
  assert.deepEqual(spy.calls.map((call) => call.sent), [true, true])
  assert.equal(new Set(spy.calls.map((call) => call.id)).size, 2, 'the retry must reserve a NEW slot')
})
