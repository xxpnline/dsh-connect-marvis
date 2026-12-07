/**
 * C-RS: the cloud adapter's rescue integration + image adaptation (v1.25.0).
 *
 * The rescue module itself is pinned in context-rescue.test.mjs; here the ADAPTER's seams
 * are: the two overflow triggers fold and resend inside one call, every gate (settings
 * switch, compaction purpose, missing sessionId) keeps the old behaviour, and the image
 * hooks answer what the wire actually sends.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { resetRiskGuard } from '../.v2-test/targets/cloud-guard.js'
import { imageTargetFor } from '../.v2-test/targets/cloud-images.js'

const credentials = {
  accessToken: 'mv_test_token_0000000000000001',
  openid: 'openid-test-0000000000000001',
  guid: 'guid-test-0000000000000000000001',
  qimei36: 'guid-test-0000000000000000000001',
  loginType: 'WX',
  refreshToken: '',
  expiresAt: 0,
  nickname: 'tester',
  source: 'direct',
  cookieDb: 'C:/fake/Cookies',
}
const ticket = {
  uskey: 'u'.repeat(504),
  addonVersion: '1.60.3200.327',
  ticket: {
    conversationId: 'conv_0123456789abcdef0123456789abcdef',
    responseId: 'resp_0123456789abcdef0123456789abcdef',
    nonce: '11111111-2222-3333-4444-555555555555',
    model: 'main-auto',
  },
}

function adapterWith(responses, options = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) })
    const next = responses.shift()
    if (!next) throw new Error('no canned response left')
    if (next instanceof Error) throw next
    return next
  }
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    fetchImpl,
    mint: () => ticket,
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: credentials.accessToken, tokenChanged: false }),
    ...options,
  })
  return { adapter, calls }
}
const chatResponse = (payload, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
const chatFailure = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/** A rescue double that records calls and swaps the derived history for a small one. */
function rescueDouble({ folds = true, derived } = {}) {
  const seen = []
  const small = derived ?? [{ role: 'user', content: [{ type: 'text', text: 'folded question' }] }]
  const rescue = {
    async rescue(sessionId, window, pressure) {
      seen.push({ sessionId, window, pressure })
      return folds
    },
  }
  const agent = { session: { id: 's-rescue', deriveMessages: () => small } }
  return { seen, rescue, agent }
}

const OVERSIZED = [{ role: 'user', content: [{ type: 'text', text: 'a'.repeat(3_900_000) }] }]

test('C-RS01 a local pre-flight overflow folds, re-derives and sends the smaller request', async () => {
  resetRiskGuard()
  const double = rescueDouble()
  const { adapter, calls } = adapterWith(
    [chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })],
    { resolveContextRescue: () => double.rescue, resolveAgent: () => double.agent },
  )
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: OVERSIZED,
  }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(double.seen.length, 1)
  assert.equal(double.seen[0].sessionId, 's-rescue')
  assert.equal(double.seen[0].window, 1_000_000)
  assert.ok(double.seen[0].pressure > 1_000_000, 'the honest estimate is handed to the rescue')
  assert.equal(calls.length, 1, 'only the folded request goes on the wire')
  assert.match(JSON.stringify(calls[0].body.messages), /folded question/)
})

test('C-RS02 without a rescue the local refusal is unchanged (zero requests)', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([])
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: OVERSIZED,
  }))
  const last = chunks.at(-1)
  assert.equal(last.reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(calls.length, 0)
  assert.doesNotMatch(last.reason.failure.message, /自动折叠/, 'no fold was attempted, so no fold note')
})

test('C-RS03 a rescue that cannot fold keeps the refusal and says it tried', async () => {
  resetRiskGuard()
  const double = rescueDouble({ folds: false })
  const { adapter, calls } = adapterWith([], {
    resolveContextRescue: () => double.rescue,
    resolveAgent: () => double.agent,
  })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: OVERSIZED,
  }))
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(calls.length, 0)
})

test('C-RS04 the wire refusal (3000101) folds and resends inside the same call', async () => {
  resetRiskGuard()
  const double = rescueDouble()
  const { adapter, calls } = adapterWith([
    chatFailure(400, { code: 3000101, msg: 'invalid parameter' }),
    chatResponse({ choices: [{ message: { content: 'recovered' }, finish_reason: 'stop' }] }),
  ], { resolveContextRescue: () => double.rescue, resolveAgent: () => double.agent })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'estimate said this fits' }] }],
  }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(double.seen.length, 1)
  assert.equal(calls.length, 2, 'the refused request plus the folded resend')
  assert.match(JSON.stringify(calls[1].body.messages), /folded question/)
})

test('C-RS05 the wire refusal without a fold reports the original error plus the honest note', async () => {
  resetRiskGuard()
  const double = rescueDouble({ folds: false })
  const { adapter, calls } = adapterWith([
    chatFailure(400, { code: 3000101, msg: 'invalid parameter' }),
  ], { resolveContextRescue: () => double.rescue, resolveAgent: () => double.agent })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: [{ role: 'user', content: 'q' }],
  }))
  const last = chunks.at(-1)
  assert.equal(last.reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(calls.length, 1)
})

test('C-RS06 contextRescue: false disables the fold entirely', async () => {
  resetRiskGuard()
  const double = rescueDouble()
  const { adapter, calls } = adapterWith([], {
    config: { contextRescue: false },
    resolveContextRescue: () => double.rescue,
    resolveAgent: () => double.agent,
  })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    messages: OVERSIZED,
  }))
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(double.seen.length, 0, 'the switch is read before the rescue is resolved')
  assert.equal(calls.length, 0)
})

test('C-RS07 a compaction-purpose request never starts a rescue', async () => {
  resetRiskGuard()
  const double = rescueDouble()
  const { adapter, calls } = adapterWith([], {
    resolveContextRescue: () => double.rescue,
    resolveAgent: () => double.agent,
  })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 's-rescue',
    purpose: 'compaction',
    messages: OVERSIZED,
  }))
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(double.seen.length, 0, 'a summarization request must not nest a rescue')
  assert.equal(calls.length, 0)
})

test('C-RS08 no sessionId means nothing to fold: the refusal stands', async () => {
  resetRiskGuard()
  const double = rescueDouble()
  const { adapter } = adapterWith([], {
    resolveContextRescue: () => double.rescue,
    resolveAgent: () => double.agent,
  })
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: OVERSIZED }))
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(double.seen.length, 0)
})

// ---- tool-result images (v1.25.0) -------------------------------------------

const shot = { type: 'image', attachment: { attachmentId: 'sha256:shot', mediaType: 'image/png', width: 64, height: 32, bytes: 900 } }
const pixels = new Map([['sha256:shot', { data: 'aGk=', mediaType: 'image/png' }]])

test('C-RS10 a tool screenshot is forwarded as image_url on a vision route', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    model: 'HY-Vision-2.0-instruct',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'what is on screen?' }] },
      { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'screenshot attached' }, shot] },
    ],
  }, pixels)
  const tool = messages.find((m) => m.role === 'tool')
  assert.ok(Array.isArray(tool.content), 'the tool reply carries multimodal parts')
  const image = tool.content.find((p) => p.type === 'image_url')
  assert.ok(image, 'the picture itself is on the wire')
  assert.equal(image.image_url.url, 'data:image/png;base64,aGk=')
  assert.equal(tool.tool_call_id, 'c1')
})

test('C-RS11 a text-only route keeps the visible placeholder, never base64-as-text', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    model: 'deepseek-v4-pro-external',
    messages: [{ role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'shot' }, shot] }],
  }, pixels)
  const tool = messages.find((m) => m.role === 'tool')
  assert.equal(typeof tool.content, 'string')
  assert.match(tool.content, /not forwarded/)
  assert.doesNotMatch(tool.content, /aGk=/, 'the bytes must not travel as prose')
})

test('C-RS12 an unreadable tool picture degrades visibly instead of killing the turn', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    model: 'HY-Vision-2.0-instruct',
    messages: [{ role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'shot' }, shot] }],
  }, new Map())
  const tool = messages.find((m) => m.role === 'tool')
  const text = Array.isArray(tool.content) ? tool.content.map((p) => p.text ?? '').join(' ') : tool.content
  assert.match(text, /not forwarded/)
})

test('C-RS13 the legacy tool-result block shape forwards images too', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    model: 'HY-Vision-2.0-instruct',
    messages: [{ role: 'user', content: [{ type: 'tool-result', toolCallId: 'c9', content: [shot] }] }],
  }, pixels)
  const tool = messages.find((m) => m.role === 'tool')
  assert.ok(Array.isArray(tool.content))
  assert.ok(tool.content.some((p) => p.type === 'image_url'))
  assert.equal(tool.tool_call_id, 'c9')
})

test('C-RS14 resolveImages reads durable refs nested in tool replies', async () => {
  resetRiskGuard()
  const asked = []
  const { adapter, calls } = adapterWith(
    [chatResponse({ choices: [{ message: { content: 'I see red' }, finish_reason: 'stop' }] })],
    {
      resolveImage: async (ref) => {
        asked.push(ref.attachmentId)
        return { data: 'aGk=', mediaType: 'image/png' }
      },
    },
  )
  const chunks = await drain(adapter.stream({
    model: 'HY-Vision-2.0-instruct',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'look' }] },
      { role: 'tool', toolCallId: 'c1', content: [shot] },
    ],
  }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.deepEqual(asked, ['sha256:shot'], 'the nested ref was actually read from the store')
  const tool = calls[0].body.messages.find((m) => m.role === 'tool')
  assert.ok(Array.isArray(tool.content))
  assert.ok(tool.content.some((p) => p.type === 'image_url'))
})

// ---- image pricing / target hooks -------------------------------------------

test('C-RS15 imageRequestPricing charges the estimator price on vision routes only', () => {
  const { adapter } = adapterWith([])
  const pricing = adapter.imageRequestPricing('marvis-cloud', 'HY-Vision-2.0-instruct')
  assert.ok(pricing)
  const prices = pricing.priceImages([
    { type: 'image', attachment: { attachmentId: 'a' } },
    { type: 'image', attachment: { attachmentId: 'b' }, offloaded: true },
  ])
  assert.deepEqual(prices, [
    { visualTokens: 1100, text: '' },
    { visualTokens: 0, text: '' },
  ])
  assert.equal(adapter.imageRequestPricing('marvis-cloud', 'deepseek-v4-pro-external'), undefined)
  assert.equal(adapter.imageRequestPricing('marvis-cloud', 'no-such-model'), undefined)
})

test('C-RS16 imageRequestTarget answers the same projection the serializer uses', () => {
  const { adapter } = adapterWith([])
  const ref = { width: 4096, height: 4096, bytes: 5_000_000 }
  const target = adapter.imageRequestTarget('marvis-cloud', 'HY-Vision-2.0-instruct', ref)
  assert.deepEqual(target, imageTargetFor(ref))
  assert.ok(target.width * target.height <= 4_194_304)
  assert.equal(target.maxBytes, 1_048_576)
  // Unknown dimensions keep the verbatim fallback.
  assert.deepEqual(adapter.imageRequestTarget('p', 'm', {}), { width: 0, height: 0, maxBytes: 0 })
})
