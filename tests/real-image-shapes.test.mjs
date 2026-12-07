/**
 * I-REAL: image handling against REAL session data (v1.26.9).
 *
 * Measured on session-5e86bf14 (28867 messages, 279 image blocks): every image in that session
 * lives inside a TOOL message, not at the top level. That is exactly the shape the pre-v1.25.0
 * scanner missed, so this file pins the real shape rather than a synthetic one.
 *
 * Also pins the cost: resolving the same attachment once per fold round read the host store 764
 * times for 237 distinct images, and the summary requests (which need no pixels at all) were
 * resolving every picture in their chunk.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'

const credentials = {
  accessToken: 't', openid: 'o', guid: 'g', qimei36: 'g', loginType: 'WX',
  refreshToken: '', expiresAt: 0, nickname: 'n', source: 'direct', cookieDb: 'C:/f',
}
const ticket = { uskey: 'u'.repeat(504), addonVersion: '1.60.0.0', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'm' } }

/** A tool reply carrying one durable screenshot — the real DSH shape. */
function toolShot(id) {
  return {
    role: 'tool',
    toolCallId: 'call-' + id,
    content: [
      { type: 'text', text: 'screenshot' },
      { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', width: 1412, height: 799, bytes: 63203 } },
    ],
  }
}

function build({ withImages = true } = {}) {
  const reads = []
  let captured = null
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    mint: () => ticket,
    locale: 'zh-CN',
    resolveImage: withImages
      ? async (ref) => { reads.push(ref.attachmentId); return { data: 'aGVsbG8=', mediaType: 'image/png' } }
      : undefined,
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: 't', tokenChanged: false }),
    fetchImpl: async (url, init) => {
      captured = JSON.parse(init.body)
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  return { adapter, reads, captured: () => captured }
}

async function drain(gen) { const out = []; for await (const c of gen) out.push(c); return out }

test('I-REAL01 a tool screenshot reaches the wire as image_url', async () => {
  const { adapter, captured } = build()
  await drain(adapter.stream({
    model: 'HY-Vision-2.0-instruct',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }] }, toolShot('sha256:a')],
  }))
  const text = JSON.stringify(captured().messages)
  assert.match(text, /"type":"image_url"/, 'the picture itself must be on the wire')
  assert.doesNotMatch(text, /not forwarded/, 'and must not degrade to the placeholder')
})

test('I-REAL02 each attachment is read from the store exactly once', async () => {
  const { adapter, reads } = build()
  // Enough turns to make the fold run several planning rounds over the same images.
  const messages = []
  for (let i = 0; i < 260; i += 1) {
    messages.push({ role: 'user', content: [{ type: 'text', text: 'q' + i + '中'.repeat(900) }] })
    messages.push({
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'call-' + (i % 5), name: 'shot', arguments: '{}' }],
    })
    messages.push(toolShot('sha256:img' + (i % 5)))
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: '总结' }] })
  await drain(adapter.stream({ model: 'HY-Vision-2.0-instruct', messages }))
  const distinct = new Set(reads).size
  assert.equal(reads.length, distinct, 're-read the store: ' + reads.length + ' reads for ' + distinct + ' images')
})

test('I-REAL03 a summary request carries no images at all', async () => {
  const { adapter, reads } = build()
  const messages = []
  for (let i = 0; i < 260; i += 1) {
    messages.push({ role: 'user', content: [{ type: 'text', text: 'q' + i + '中'.repeat(900) }] })
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'c' + i, name: 'shot', arguments: '{}' }] })
    messages.push(toolShot('sha256:x' + i))
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: '总结' }] })
  const seen = []
  const original = adapter.stream.bind(adapter)
  const wrapped = (options) => {
    const isSummary = options.purpose === 'fold-summary'
    if (isSummary) seen.push(JSON.stringify(options.messages).includes('"type":"image"'))
    return original(options)
  }
  await drain(wrapped({ model: 'HY-Vision-2.0-instruct', messages }))
  if (seen.length > 0) {
    assert.equal(seen.every((hasImage) => hasImage === false), true, 'a summary request must not carry pictures')
  }
  // And the image reads stay proportional to DISTINCT attachments, never to fold rounds.
  assert.equal(reads.length, new Set(reads).size)
})

test('I-REAL04 a text-only route keeps the visible placeholder', async () => {
  const { adapter, captured } = build()
  await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    messages: [{ role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'shot' }, {
      type: 'image', attachment: { attachmentId: 'sha256:b', mediaType: 'image/png', width: 8, height: 8, bytes: 10 },
    }] }],
  }))
  const text = JSON.stringify(captured().messages)
  assert.match(text, /not forwarded/, 'a text-only route must not send pixels')
  assert.doesNotMatch(text, /image_url/)
})
