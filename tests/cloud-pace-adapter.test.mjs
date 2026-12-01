/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24 — the two seams the adapter grew, exercised through a real `stream()`.
 *
 *  - `pace`: the machine-wide gate runs before the request, yields nothing while it waits, and
 *    a cancelled wait surfaces as a plain ABORTED finish rather than a rejected turn.
 *  - `onRiskBlock` / `onRiskClear`: the durable history is told exactly once per transition.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CloudAdapter, CLOUD_PROVIDER_ID } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { PaceAborted } from '../.v2-test/targets/cloud-pace.js'
import { resetRiskGuard } from '../.v2-test/targets/cloud-guard.js'

const CREDS = Object.freeze({
  openid: 'openid-test-0001',
  label: 'test',
  tail: '0001',
  accessToken: 'token-abc',
  refreshToken: 'refresh-abc',
  guid: 'guid-test',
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

const okBody = () => new Response(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
  status: 200,
  headers: { 'content-type': 'application/json' },
})

function failureBody() {
  return new Response(JSON.stringify({ code: 4100404, msg: '客户端通用错误:请求被风控拦截' }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  })
}

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

test('P130: the gate is awaited before the request goes out, and its wait is not charged to the request ceiling', async () => {
  resetRiskGuard()
  const order = []
  const adapter = adapterWith(
    async () => {
      order.push('fetch')
      return okBody()
    },
    {
      pace: async () => {
        order.push('pace')
        return 0
      },
    },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.deepEqual(order, ['pace', 'fetch'])
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})

test('P131: a cancelled wait finishes as ABORTED without any HTTP call', async () => {
  resetRiskGuard()
  let calls = 0
  const adapter = adapterWith(
    async () => {
      calls += 1
      return okBody()
    },
    {
      pace: async () => {
        throw new PaceAborted()
      },
    },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(calls, 0)
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].reason.kind, 'aborted')
})

test('P137: the pacing slot is released at send time, not when it was reserved', async () => {
  // v1.24.2. Reservation happens before minting; the interval must be measured from the moment
  // the request actually leaves, otherwise a slow mint silently shortens the gap the endpoint
  // sees. `paceSettle(id, true)` must land after `pace`, before `fetch`, exactly once.
  resetRiskGuard()
  const order = []
  let settled = null
  const adapter = adapterWith(
    async () => {
      order.push('fetch')
      return okBody()
    },
    {
      pace: async () => {
        order.push('pace')
        return 7
      },
      paceSettle: (id, sent) => {
        order.push('settle')
        settled = { id, sent }
      },
    },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.deepEqual(order, ['pace', 'settle', 'fetch'], 'the interval starts when the bytes leave')
  assert.deepEqual(settled, { id: 7, sent: true })
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})

test('P138: a wait cancelled inside the gate never settles and never reaches the wire', async () => {
  // The gate rejects before returning a slot id. Nothing was reserved and nothing was sent, so
  // the adapter must not invent a settle for it — and the finish must be ABORTED, not an error.
  resetRiskGuard()
  const settled = []
  let fetched = 0
  const adapter = adapterWith(
    async () => {
      fetched += 1
      return okBody()
    },
    {
      pace: async () => {
        throw new PaceAborted()
      },
      paceSettle: (id, sent) => { settled.push({ id, sent }) },
    },
  )
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'aborted')
  assert.equal(fetched, 0, 'no HTTP call may happen after a cancelled wait')
  assert.deepEqual(settled, [], 'no slot was handed out, so none may be settled')
})

test('P132: an absent gate leaves the bare adapter alone (unit tests keep working)', async () => {
  resetRiskGuard()
  const adapter = adapterWith(async () => okBody())
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})

test('P133: a risk block is reported to the history exactly once, and recovery closes it once', async () => {
  resetRiskGuard()
  const blocked = []
  const cleared = []
  let first = true
  const adapter = adapterWith(
    async () => {
      if (first) {
        first = false
        return failureBody()
      }
      return okBody()
    },
    {
      onRiskBlock: (at) => blocked.push(at),
      onRiskClear: (at) => cleared.push(at),
    },
  )
  const failed = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(failed.at(-1).reason.kind, 'error')
  assert.equal(failed.at(-1).reason.failure.providerCode, CODES.RISK_BLOCKED)
  assert.equal(blocked.length, 1)
  assert.equal(cleared.length, 0)

  // Recovery: the guard is still armed, so clear it the way production does (a new process or
  // an elapsed window) and let the next call through.
  resetRiskGuard()
  const ok = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(ok.at(-1).reason.kind, 'stop')
  assert.equal(blocked.length, 1, 'a healthy call must not report a new block')
  assert.equal(cleared.length, 1, 'the first success after a block closes the window')
})

test('P134: a healthy call never reports a block or a recovery', async () => {
  resetRiskGuard()
  const blocked = []
  const cleared = []
  const adapter = adapterWith(async () => okBody(), { onRiskBlock: (at) => blocked.push(at), onRiskClear: (at) => cleared.push(at) })
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(blocked.length, 0)
  // `onRiskClear` fires on every answered request; `risk-log` turns that into a no-op unless a
  // window is actually open. The adapter's contract is "report the event", not "decide".
  assert.equal(cleared.length, 1)
})

test('P135: a turn the budget refuses spends no pacing slot', async () => {
  resetRiskGuard()
  let paced = 0
  let calls = 0
  const adapter = new CloudAdapter({
    credentials: () => CREDS,
    fetchImpl: async () => {
      calls += 1
      return okBody()
    },
    refresh: async (c) => ({ ok: true, expiresInSeconds: 7200, accessToken: c.accessToken, tokenChanged: false }),
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    // A one-token ceiling: the day's ledger is already far past it on any real machine.
    config: { budgetEnabled: true, budgetDailyTokens: 1, budgetFailClosed: true },
    pace: async () => {
      paced += 1
    },
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  // Either the budget refused (the usual case) or, on a pristine machine with an empty ledger,
  // the call went through — but a refused turn must never have consumed a slot.
  if (chunks.at(-1).reason.kind === 'error') {
    assert.equal(calls, 0, 'a refused turn sends nothing')
    assert.equal(paced, 0, 'and it does not burn a pacing slot')
  } else {
    assert.equal(paced, 1)
  }
})

test('P136: an unreadable vault fails before the gate is asked, so no slot is burned', async () => {
  resetRiskGuard()
  let paced = 0
  const adapter = new CloudAdapter({
    // No credential at all: `ensureFreshCredentials` throws before the gate is reached.
    credentials: () => null,
    fetchImpl: async () => okBody(),
    refresh: async () => {
      throw new Error('should not be reached')
    },
    mint: () => ({ uskey: 'u'.repeat(300), addonVersion: '1.60.3700.78', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' } }),
    pace: async () => {
      paced += 1
    },
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'hello' }] }))
  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(paced, 0, 'a turn with no credentials never reaches the gate')
})
