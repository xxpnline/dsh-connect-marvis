/**
 * R12 — a rotated retry is a second request, so it needs a second slot.
 *
 * The pacer hands out a slot before the request is minted, and the adapter settles it right
 * before the bytes leave. That works for the opening request — but the switch loop can send a
 * second request on another account, and it reused the slot the first one already settled. The
 * gate therefore never saw the retry: a refusal that rotates three accounts produced three
 * back-to-back requests with one interval between them, which is precisely the burst the gate
 * exists to prevent.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { PaceAborted } from '../.v2-test/targets/cloud-pace.js'
import { CODES } from '../.v2-test/targets/errors.js'

const ACCOUNT_A = Object.freeze({
  openid: 'openid-a', label: 'a', tail: 'aaaa', accessToken: 'token-a', refreshToken: 'refresh-a',
  guid: 'guid-a', loginType: 'QC', expiresAt: 0,
})
const ACCOUNT_B = Object.freeze({
  openid: 'openid-b', label: 'b', tail: 'bbbb', accessToken: 'token-b', refreshToken: 'refresh-b',
  guid: 'guid-b', loginType: 'QC', expiresAt: 0,
})
const ACCOUNT_C = Object.freeze({
  openid: 'openid-c', label: 'c', tail: 'cccc', accessToken: 'token-c', refreshToken: 'refresh-c',
  guid: 'guid-c', loginType: 'QC', expiresAt: 0,
})

const okBody = () => new Response(JSON.stringify({
  choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1 },
}), { status: 200, headers: { 'content-type': 'application/json' } })

const quotaBody = () => new Response(JSON.stringify({ code: 4100402, msg: '额度不足' }), {
  status: 402,
  headers: { 'content-type': 'application/json' },
})

const limiterBody = () => new Response(JSON.stringify({ code: 4100002, msg: '限流' }), {
  status: 429,
  headers: { 'content-type': 'application/json' },
})

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/** A pacer stand-in that records every claim and every settlement in order. */
function recordingPacer() {
  const calls = []
  let next = 1
  return {
    calls,
    pace: async () => {
      const id = next
      next += 1
      calls.push(`pace:${id}`)
      return id
    },
    settle: (id, sent) => { calls.push(`settle:${id}:${sent}`) },
  }
}

function adapterWith(fetchImpl, pacer, extra = {}) {
  return new CloudAdapter({
    credentials: () => ACCOUNT_A,
    fetchImpl,
    refresh: async (credentials) => ({ ok: true, expiresInSeconds: 7200, accessToken: credentials.accessToken, tokenChanged: false }),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    pace: pacer.pace,
    paceSettle: pacer.settle,
    ...extra,
  })
}

test('R12a: a rotated retry claims and settles its own slot', async () => {
  const pacer = recordingPacer()
  const adapter = adapterWith(
    async () => (accountSeen++ === 0 ? quotaBody() : okBody()),
    pacer,
    { rotate: () => ACCOUNT_B, switchableOn: (code) => code === CODES.QUOTA },
  )
  let accountSeen = 0

  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  // One claim per request, and the retry's claim comes after the first request settled.
  assert.deepEqual(pacer.calls, ['pace:1', 'settle:1:true', 'pace:2', 'settle:2:true'])
})

test('R12b: three accounts burned means three claims, not one', async () => {
  const pacer = recordingPacer()
  let attempts = 0
  const adapter = adapterWith(
    async () => {
      attempts += 1
      return attempts < 3 ? quotaBody() : okBody()
    },
    pacer,
    {
      rotate: (failed) => (failed.openid === 'openid-a' ? ACCOUNT_B : ACCOUNT_C),
      switchableOn: (code) => code === CODES.QUOTA,
      maxSwitchesPerCall: 2,
    },
  )

  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  const claimed = pacer.calls.filter((call) => call.startsWith('pace:'))
  assert.equal(claimed.length, 3, 'every request must wait for its own slot')
})

test('R12c: a retry whose slot claim is cancelled never reaches the network', async () => {
  let claims = 0
  let fetches = 0
  const adapter = adapterWith(
    async () => {
      fetches += 1
      return quotaBody()
    },
    {
      pace: async () => {
        claims += 1
        // The retry's claim is abandoned before a slot is granted (the caller cancelled while
        // queued). The adapter must not fall through and send the retry anyway.
        if (claims === 2) throw new PaceAborted()
        return claims
      },
      settle: () => {},
    },
    { rotate: () => ACCOUNT_B, switchableOn: (code) => code === CODES.QUOTA },
  )

  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'aborted')
  assert.equal(fetches, 1, 'the retry never reached the network')
  assert.equal(claims, 2, 'the retry did ask the gate for a slot')
})

test('R12d: a retry refused by the endpoint does not strand its slot', async () => {
  const pacer = recordingPacer()
  const adapter = adapterWith(
    async () => limiterBody(),
    pacer,
    { rotate: () => ACCOUNT_B, switchableOn: (code) => code === CODES.RATE_LIMITED },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'error')
  // Both requests claimed a slot and both settled it; nothing is left reserved.
  assert.equal(pacer.calls.filter((call) => call.startsWith('pace:')).length, 2)
  assert.equal(pacer.calls.filter((call) => call.endsWith(':true')).length, 2)
})
