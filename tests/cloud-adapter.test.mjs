/**
 * C-ADP01..C-ADP34: the cloud adapter's translation and stream shape.
 *
 * The stream contract is the fragile part: DSH's validator requires every `block-start` to be
 * closed by a matching `block-end`, `usage` before `finish`, and `finish` last with an object
 * reason. These tests drive the adapter through an injected fetch so the real generator runs
 * without touching the network.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CLOUD_PROVIDER_ID, CloudAdapter, cloudModelIds } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { activeAccount, cloudAccountsPath, upsertAccount } from '../.v2-test/targets/cloud-accounts.js'
import { noteRiskBlock, resetRiskGuard, riskRemainingMs, riskStrikes } from '../.v2-test/targets/cloud-guard.js'
import { todayKey } from '../.v2-test/targets/budget.js'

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

/** Build an adapter whose HTTP layer is a queue of canned responses. */
function adapterWith(responses, options = {}) {
  // v1.26.6: the reminder ledger is durable. Without an isolated state dir every adapter in
  // this file would share the real ~/.dsh/marvis/context-reminders.json and one test's
  // reminder would silence the next test's — measured as C-ADP57 failing right after another
  // file had reminded the same session. Each test gets its own throwaway directory.
  const stateDir = options.stateDir ?? mkdtempSync(join(tmpdir(), 'marvis-adp-'))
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
    home: stateDir,
    config: { stateDir, ...(options.config ?? {}) },
    // Never touch the real beacon addon in tests.
    mint: () => ticket,
    // Never touch the real renewal endpoint in tests.
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: credentials.accessToken, tokenChanged: false }),
    ...options,
  })
  return { adapter, calls }
}

function chatResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

/** A rejected chat request with a JSON body, which is how the endpoint reports 4100404. */
function chatFailure(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Collect the whole generator into an array. */
async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

test('C-ADP01 the provider id is marvis-cloud', () => {
  assert.equal(CLOUD_PROVIDER_ID, 'marvis-cloud')
})

test('C-ADP02 the advertised model ids match the catalogue', () => {
  assert.deepEqual(cloudModelIds(), [
    'main-auto',
    'deepseek-v4-pro-external',
    'hy3',
    'hy3-preview-agent',
    'HY-Vision-2.0-instruct',
    'hunyuan-turbos-vision',
    'venus-vision-llm',
  ])
})

test('C-ADP03 providerInfo reports a localized name and description', () => {
  const zh = new CloudAdapter({ credentials: () => credentials, locale: 'zh-CN' }).providerInfo('marvis-cloud')
  assert.equal(zh.id, 'marvis-cloud')
  assert.match(zh.name, /云端/)
  assert.match(zh.description, /不需要本地/)

  const en = new CloudAdapter({ credentials: () => credentials, locale: 'en' }).providerInfo('marvis-cloud')
  assert.match(en.name, /Cloud/)
  assert.match(en.description, /no local Marvis client/)
})

test('C-ADP04 listModels exposes every catalogue entry with a context window', async () => {
  const { adapter } = adapterWith([])
  const models = await adapter.listModels('marvis-cloud')
  assert.equal(models.length, 7)
  for (const model of models) {
    assert.equal(model.provider, 'marvis-cloud')
    assert.ok(model.context.contextWindow > 0, model.id)
    assert.ok(model.defaultMaxTokens > 0, model.id)
  }
})

test('C-ADP05 resolveModel keeps the conservative output ceiling', async () => {
  const { adapter } = adapterWith([])
  const model = await adapter.resolveModel('marvis-cloud', 'main-auto')
  assert.equal(model.id, 'main-auto')
  assert.equal(model.context.contextWindow, 1000000)
  assert.equal(model.defaultMaxTokens, 32000)
})

test('C-ADP06 prepareCall returns a model plus a stream function', async () => {
  const { adapter } = adapterWith([])
  const prepared = await adapter.prepareCall('marvis-cloud', 'main-auto')
  assert.equal(prepared.model.id, 'main-auto')
  assert.equal(typeof prepared.stream, 'function')
})

test('C-ADP07 text-only content blocks collapse to a plain string', () => {
  const { adapter } = adapterWith([])
  const result = adapter.toCloudContent([{ type: 'text', text: 'hello' }])
  assert.equal(result.content, 'hello')
  assert.equal(result.hasImage, false)
})

test('C-ADP08 multiple text blocks become an array of text parts', () => {
  const { adapter } = adapterWith([])
  const result = adapter.toCloudContent([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])
  assert.deepEqual(result.content, [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])
})

test('C-ADP09 reasoning blocks are dropped from prompt material', () => {
  const { adapter } = adapterWith([])
  const result = adapter.toCloudContent([{ type: 'reasoning', text: 'thinking' }, { type: 'text', text: 'answer' }])
  assert.equal(result.content, 'answer')
})

test('C-ADP10 an inline base64 image becomes a data URL', () => {
  const { adapter } = adapterWith([])
  const result = adapter.toCloudContent([{ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }])
  assert.equal(result.hasImage, true)
  assert.deepEqual(result.content, [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }])
})

test('C-ADP11 an image that already carries a data URL is not double-prefixed', () => {
  const { adapter } = adapterWith([])
  const result = adapter.toCloudContent([{ type: 'image', data: 'data:image/png;base64:AAAA' }])
  assert.equal(result.content[0].image_url.url, 'data:image/png;base64:AAAA')
})

test('C-ADP12 a durable attachment reference resolves through the injected reader', () => {
  const { adapter } = adapterWith([])
  const ref = { attachmentId: 'sha256:abc', mediaType: 'image/png', width: 64, height: 32, bytes: 900 }
  const resolved = new Map([['sha256:abc', { data: 'QUJD', mediaType: 'image/png' }]])
  const out = adapter.toCloudContent([{ type: 'image', attachment: ref }], resolved)
  assert.deepEqual(out.content, [{ type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }])
  assert.equal(out.hasImage, true)
  assert.equal(out.droppedImage, false)
})

test('C-ADP12b an unresolvable attachment is reported, not silently dropped', () => {
  const { adapter } = adapterWith([])
  const out = adapter.toCloudContent([{ type: 'image', attachment: { attachmentId: 'sha256:missing', mediaType: 'image/png' } }])
  // Nothing survived, so the block list collapses to an empty string — the point of the test is
  // that `droppedImage` carries the loss instead of it disappearing.
  assert.equal(out.content, '')
  assert.equal(out.hasImage, false)
  assert.equal(out.droppedImage, true)
})

test('C-ADP13 toCloudMessages folds the system prompt into the first user turn', () => {
  // Gate0 R4-2: the endpoint 403s (4100406) on a role:"system" turn containing a persona
  // phrase, so the adapter folds every system fragment into the first user turn instead of
  // sending a system message at all.
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    system: 'be brief',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].content, 'be brief\n\nhi')
})

test('C-ADP13b system blocks inside messages are folded too, never emitted as system', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'You are an AI agent' }] },
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
    ],
  })
  assert.equal(messages.filter((m) => m.role === 'system').length, 0)
  assert.equal(messages[0].content, 'You are an AI agent\n\nhello')
})

test('C-ADP13c two system sources join with a blank line, in order', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    system: 'first',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'second' }] },
      { role: 'user', content: [{ type: 'text', text: 'q' }] },
    ],
  })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].content, 'first\n\nsecond\n\nq')
})

test('C-ADP13d a system prompt with no user turn creates one', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({ system: 'only system', messages: [] })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].role, 'user')
  assert.equal(messages[0].content, 'only system')
})

test('C-ADP14 a tool-result message becomes a role:tool message with its call id', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'what time' }] },
      { role: 'user', content: [{ type: 'tool-result', toolCallId: 'call_1', content: [{ type: 'text', text: '12:00' }] }] },
    ],
  })
  const tool = messages.find((m) => m.role === 'tool')
  assert.ok(tool)
  assert.equal(tool.tool_call_id, 'call_1')
  assert.equal(tool.content, '12:00')
})

test('C-ADP15 an assistant message with tool-call blocks carries structured tool_calls', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    messages: [
      { role: 'assistant', content: [{ type: 'tool-call', id: 'call_9', name: 'get_time', arguments: '{"tz":"UTC"}' }] },
    ],
  })
  assert.equal(messages[0].role, 'assistant')
  assert.equal(messages[0].tool_calls[0].id, 'call_9')
  assert.equal(messages[0].tool_calls[0].function.name, 'get_time')
  assert.equal(messages[0].tool_calls[0].function.arguments, '{"tz":"UTC"}')
})

test('C-ADP16 empty assistant content is null when tool calls are present', () => {
  const { adapter } = adapterWith([])
  const messages = adapter.toCloudMessages({
    messages: [{ role: 'assistant', content: [{ type: 'tool-call', id: 'c', name: 'n', arguments: '{}' }] }],
  })
  assert.equal(messages[0].content, null)
})

test('C-ADP17 toCloudTools maps DSH tool schemas onto OpenAI functions', () => {
  const { adapter } = adapterWith([])
  const tools = adapter.toCloudTools([
    { name: 'get_time', description: 'now', parameters: { type: 'object', properties: { tz: { type: 'string' } } } },
  ])
  assert.equal(tools.length, 1)
  assert.equal(tools[0].type, 'function')
  assert.equal(tools[0].function.name, 'get_time')
  assert.deepEqual(tools[0].function.parameters.properties.tz, { type: 'string' })
})

test('C-ADP18 tools without a name are dropped, and a missing schema defaults to an object', () => {
  const { adapter } = adapterWith([])
  const tools = adapter.toCloudTools([{ description: 'nameless' }, { name: 'ok' }])
  assert.equal(tools.length, 1)
  assert.deepEqual(tools[0].function.parameters, { type: 'object', properties: {} })
})

test('C-ADP19 a non-array tools value yields an empty list', () => {
  const { adapter } = adapterWith([])
  assert.deepEqual(adapter.toCloudTools(undefined), [])
  assert.deepEqual(adapter.toCloudTools('nope'), [])
})

test('C-ADP20 a text-only response emits start/delta/end, usage, then finish', async () => {
  const { adapter } = adapterWith([
    chatResponse({
      choices: [{ message: { content: '你好' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 3 },
    }),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(chunks[1].text, '你好')
  assert.equal(chunks[3].usage.inputTokens, 20)
  assert.deepEqual(chunks[4].reason, { kind: 'stop' })
})

test('C-ADP21 reasoning is emitted in its own block before text', async () => {
  const { adapter } = adapterWith([
    chatResponse({ choices: [{ message: { reasoning_content: 'thinking', content: 'answer' }, finish_reason: 'stop' }] }),
  ], { showReasoning: true })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.map((c) => c.type), [
    'block-start', 'reasoning-delta', 'block-end',
    'block-start', 'text-delta', 'block-end',
    'finish',
  ])
  assert.equal(chunks[0].blockType, 'reasoning')
  assert.equal(chunks[3].blockType, 'text')
})

test('C-ADP22 every block-start is closed by a matching block-end of the same type', async () => {
  const { adapter } = adapterWith([
    chatResponse({ choices: [{ message: { reasoning_content: 'r', content: 'c' }, finish_reason: 'stop' }] }),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  const open = []
  for (const chunk of chunks) {
    if (chunk.type === 'block-start') open.push({ index: chunk.index, blockType: chunk.blockType })
    if (chunk.type === 'block-end') {
      const last = open.pop()
      assert.ok(last, `block-end ${chunk.index} with nothing open`)
      assert.equal(chunk.index, last.index)
      assert.equal(chunk.block.type, last.blockType)
    }
  }
  assert.equal(open.length, 0)
})

test('C-ADP23 block indexes increase from zero without gaps', async () => {
  const { adapter } = adapterWith([
    chatResponse({ choices: [{ message: { reasoning_content: 'r', content: 'c' }, finish_reason: 'stop' }] }),
  ], { showReasoning: true })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  const starts = chunks.filter((c) => c.type === 'block-start').map((c) => c.index)
  assert.deepEqual(starts, [0, 1])
})

test('C-ADP24 a tool-call response opens a tool-call block and finishes with tool-calls', async () => {
  const { adapter } = adapterWith([
    chatResponse({
      choices: [{
        message: { content: null, tool_calls: [{ id: 'call_x', type: 'function', function: { name: 'get_time', arguments: '{}' } }] },
        finish_reason: 'tool_calls',
      }],
    }),
  ])
  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'time?' }] }],
    tools: [{ name: 'get_time', parameters: { type: 'object', properties: {} } }],
  }))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'tool-call-delta', 'block-end', 'finish'])
  assert.equal(chunks[0].blockType, 'tool-call')
  assert.equal(chunks[1].id, 'call_x')
  assert.equal(chunks[1].name, 'get_time')
  assert.equal(chunks[2].block.type, 'tool-call')
  assert.equal(chunks[2].block.arguments, '{}')
  assert.deepEqual(chunks[3].reason, { kind: 'tool-calls' })
})

test('C-ADP25 an empty body is not a success: it finishes with EMPTY_RESPONSE', async () => {
  const { adapter } = adapterWith([chatResponse({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] })])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].type, 'finish')
  assert.equal(chunks[0].reason.kind, 'error')
  assert.equal(chunks[0].reason.failure.code, CODES.EMPTY_RESPONSE)
})

test('C-ADP26 finish_reason length maps to max-tokens', async () => {
  const { adapter } = adapterWith([chatResponse({ choices: [{ message: { content: 'cut' }, finish_reason: 'length' }] })])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.at(-1).reason, { kind: 'max-tokens' })
})

test('C-ADP27 an unknown model fails with CONFIG before any request is sent', async () => {
  const { adapter, calls } = adapterWith([])
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-1-flash-261017', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks[0].reason.kind, 'error')
  assert.equal(chunks[0].reason.failure.code, CODES.CONFIG)
  assert.equal(calls.length, 0)
})

test('C-ADP28 an image on a non-vision model fails with CONFIG before any request', async () => {
  const { adapter, calls } = adapterWith([])
  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    messages: [{ role: 'user', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }],
  }))
  assert.equal(chunks[0].reason.failure.code, CODES.CONFIG)
  assert.match(String(chunks[0].reason.failure.message), /HY-Vision-2\.0-instruct/)
  assert.equal(calls.length, 0)
})

test('C-ADP29 an already-aborted signal finishes as aborted without a request', async () => {
  const { adapter, calls } = adapterWith([])
  const controller = new AbortController()
  controller.abort()
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }], signal: controller.signal }))
  assert.equal(chunks[0].reason.kind, 'aborted')
  assert.equal(calls.length, 0)
})

test('C-ADP30 a transport error finishes with TRANSPORT and marks the provider code', async () => {
  const { adapter } = adapterWith([new Error('recv failed with error: 10054')])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  const finish = chunks.at(-1)
  assert.equal(finish.reason.kind, 'error')
  assert.equal(finish.reason.failure.code, CODES.TRANSPORT)
  assert.equal(finish.reason.failure.providerCode, CODES.TRANSPORT)
  // v1.24.43: the cloud path is plain HTTPS, not a local gateway/WebSocket.
  assert.doesNotMatch(String(finish.reason.failure.message), /CDP|9222|10123|WebSocket|gateway/i)
  assert.match(String(finish.reason.failure.message), /cloud endpoint|云端/i)
})

test('C-ADP31 the aborted finish never carries a providerCode', async () => {
  const { adapter } = adapterWith([])
  const controller = new AbortController()
  controller.abort()
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }], signal: controller.signal }))
  assert.equal('providerCode' in chunks[0].reason.failure, false)
})

test('C-ADP32 the request body never exceeds the model ceiling', async () => {
  const { adapter, calls } = adapterWith([chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })])
  await drain(adapter.stream({
    model: 'main-auto',
    maxTokens: 999999,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
  }))
  assert.equal(calls[0].body.max_completion_tokens, 32000)
})

test('C-ADP33 a vision model receives the image as a data URL', async () => {
  const { adapter, calls } = adapterWith([chatResponse({ choices: [{ message: { content: 'red' }, finish_reason: 'stop' }] })])
  await drain(adapter.stream({
    model: 'HY-Vision-2.0-instruct',
    messages: [{ role: 'user', content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] }],
  }))
  const content = calls[0].body.messages[0].content
  assert.equal(Array.isArray(content), true)
  assert.equal(content[0].type, 'image_url')
  assert.match(content[0].image_url.url, /^data:image\/png;base64,AAAA$/)
})

test('C-ADP34 an invalid JSON body finishes with EMPTY_RESPONSE rather than throwing', async () => {
  const { adapter } = adapterWith([new Response('not json', { status: 200 })])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks.at(-1).reason.failure.code, CODES.EMPTY_RESPONSE)
})

// ---- streaming path (SSE) --------------------------------------------------

/** Build a streaming response body from raw SSE lines. */
function sseResponse(lines, init = {}) {
  const body = lines.join('\n')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, ...init })
}

const textFrame = (t) => `data: {"choices":[{"index":0,"delta":{"content":${JSON.stringify(t)}}}]}`
const reasoningFrame = (t) => `data: {"choices":[{"index":0,"delta":{"reasoning_content":${JSON.stringify(t)}}}]}`
const finishFrame = (r) => `data: {"choices":[{"index":0,"delta":{},"finish_reason":"${r}"}]}`
const usageFrame = (p, c) => `data: {"choices":[],"usage":{"prompt_tokens":${p},"completion_tokens":${c}}}`

test('C-ADP35 the adapter asks for a streaming response', async () => {
  const { adapter, calls } = adapterWith([sseResponse([textFrame('a'), finishFrame('stop')])])
  await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(calls[0].body.stream, true)
  assert.deepEqual(calls[0].body.stream_options, { include_usage: true })
})

test('C-ADP36 streamed text arrives as separate deltas inside one text block', async () => {
  const { adapter } = adapterWith([
    sseResponse([textFrame('你'), textFrame('好'), finishFrame('stop'), usageFrame(20, 2)]),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'text-delta', 'block-end', 'usage', 'finish'])
  // One block, two deltas: opening a block per frame would break the invariant.
  assert.equal(chunks[0].index, chunks[1].index)
  assert.equal(chunks[1].text, '你')
  assert.equal(chunks[2].text, '好')
  assert.equal(chunks[3].block.text, '你好')
  assert.equal(chunks[4].usage.inputTokens, 20)
  assert.deepEqual(chunks[5].reason, { kind: 'stop' })
})

test('C-ADP37 streamed reasoning closes before the text block opens', async () => {
  const { adapter } = adapterWith([
    sseResponse([reasoningFrame('想'), reasoningFrame('一下'), textFrame('答'), finishFrame('stop')]),
  ], { showReasoning: true })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.map((c) => c.type), [
    'block-start', 'reasoning-delta', 'reasoning-delta', 'block-end',
    'block-start', 'text-delta', 'block-end',
    'finish',
  ])
  assert.equal(chunks[0].blockType, 'reasoning')
  assert.equal(chunks[3].block.text, '想一下')
  assert.equal(chunks[4].blockType, 'text')
})

test('C-ADP38 streamed tool calls accumulate fragments into one closed block', async () => {
  const { adapter } = adapterWith([
    sseResponse([
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_time","arguments":"{\\"z\\":"}}]}}]}',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"UTC\\"}"}}]}}]}',
      finishFrame('tool_calls'),
      usageFrame(30, 5),
    ]),
  ])
  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }],
    tools: [{ name: 'get_time', parameters: { type: 'object' } }],
  }))
  const starts = chunks.filter((c) => c.type === 'block-start' && c.blockType === 'tool-call')
  const ends = chunks.filter((c) => c.type === 'block-end' && c.block.type === 'tool-call')
  assert.equal(starts.length, 1)
  assert.equal(ends.length, 1)
  assert.equal(ends[0].block.id, 'call_1')
  assert.equal(ends[0].block.name, 'get_time')
  // Both argument fragments must be present, in order.
  assert.equal(ends[0].block.arguments, '{"z":"UTC"}')
  assert.deepEqual(chunks.at(-1).reason, { kind: 'tool-calls' })
})

test('C-ADP39 finish_reason length maps to max-tokens', async () => {
  const { adapter } = adapterWith([sseResponse([textFrame('partial'), finishFrame('length')])])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.at(-1).reason, { kind: 'max-tokens' })
})

test('C-ADP40 an empty stream fails with EMPTY_RESPONSE after closing nothing', async () => {
  const { adapter } = adapterWith([sseResponse([])])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].type, 'finish')
  assert.equal(chunks[0].reason.kind, 'error')
  assert.equal(chunks[0].reason.failure.code, CODES.EMPTY_RESPONSE)
})

test('C-ADP41 a stream of only keep-alives also fails as EMPTY_RESPONSE', async () => {
  const { adapter } = adapterWith([sseResponse([': ping', ': ping'])])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks.at(-1).reason.failure.code, CODES.EMPTY_RESPONSE)
})

test('C-ADP42 a mid-stream transport failure still closes the open block', async () => {
  // The first frame opens a text block, then the body errors: DSH would reject an
  // unterminated block, so the adapter must emit block-end before the failure.
  // Pull-based so the first frame is actually consumed before the socket dies — an
  // `error()` right after `enqueue()` discards the queued chunk.
  let pulls = 0
  const stream = new ReadableStream({
    pull(c) {
      pulls += 1
      if (pulls === 1) c.enqueue(new TextEncoder().encode(`${textFrame('partial')}\n`))
      else c.error(new Error('socket reset'))
    },
  })
  const { adapter } = adapterWith([new Response(stream, { status: 200, headers: { 'content-type': 'text/plain' } })])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  const types = chunks.map((c) => c.type)
  assert.deepEqual(types.slice(0, 3), ['block-start', 'text-delta', 'block-end'])
  assert.equal(chunks.at(-1).type, 'finish')
  assert.equal(chunks.at(-1).reason.kind, 'error')
})

test('C-ADP43 a JSON body from a proxy still takes the whole-answer path', async () => {
  const { adapter } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.map((c) => c.type), ['block-start', 'text-delta', 'block-end', 'usage', 'finish'])
  assert.equal(chunks[1].text, 'ok')
})

test('C-ADP43b a socket that closes without finish_reason is a retriable transport failure', async () => {
  // The endpoint never sends [DONE] (CLOUD-FACTS §4.1): a socket cut after a few text frames
  // used to be reported as `stop`, hiding a truncated answer from the user. The partial block
  // must still be closed, and the failure must be retryable (no account switch — text was seen).
  const { adapter } = adapterWith([
    sseResponse([textFrame('partial'), textFrame(' answer')]),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.deepEqual(chunks.slice(0, 3).map((c) => c.type), ['block-start', 'text-delta', 'text-delta'])
  assert.equal(chunks[3].type, 'block-end')
  assert.equal(chunks[3].block.text, 'partial answer')
  const last = chunks.at(-1)
  assert.equal(last.type, 'finish')
  assert.equal(last.reason.kind, 'error')
  assert.equal(last.reason.failure.code, CODES.TRANSPORT)
  assert.match(String(last.reason.failure.message), /finish_reason/)
})

test('C-ADP43c a 429 with Retry-After reaches the failure and the shared gate', async () => {
  // The server's wait must be reported to the machine-wide gate (so concurrent turns back off)
  // and copied into the DSH failure so the retry gate can show/use it.
  const reported = []
  const failure = new Response(JSON.stringify({ code: 429, msg: 'too many' }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': '5' },
  })
  const { adapter } = adapterWith([sseResponse([textFrame('a'), finishFrame('stop')]), failure], {
    paceRateLimit: (ms) => reported.push(ms),
  })
  const request = { model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }
  // First turn consumes the canned success; the second receives the 429.
  await drain(adapter.stream(request))
  const chunks = await drain(adapter.stream(request))
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'error')
  assert.equal(last.reason.failure.code, 'RATE_LIMIT') // DSH's retry vocabulary (dshCodeFor)
  assert.equal(last.reason.failure.providerRetryAfterMs, 5000)
  assert.deepEqual(reported, [5000])
})

// ---- v0.7.1: the cloud path honours the same budget gate and the usage ledger -----------
// Before v0.7.1 `marvis-cloud` opened an HTTP call with no budget check and never wrote to
// `usage.json`: `stats`/`daily` under-reported and the daily budget could be exceeded simply
// by choosing the cloud provider. These three tests pin both halves of that fix.

test('C-ADP44 an exhausted daily budget blocks the cloud call before any HTTP request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-cloud-budget-'))
  try {
    const today = todayKey()
    writeFileSync(join(dir, 'usage.json'), JSON.stringify({ version: 1, days: {}, budget: { date: today, usedTokens: 500 } }))
    const { adapter, calls } = adapterWith(
      [chatResponse({ choices: [{ message: { content: 'unreachable' }, finish_reason: 'stop' }] })],
      { config: { budgetEnabled: true, budgetDailyTokens: 100, budgetFailClosed: true, stateDir: dir }, home: dir },
    )
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
    const last = chunks.at(-1)
    assert.equal(last.type, 'finish')
    assert.equal(last.reason.kind, 'error')
    assert.equal(last.reason.failure.providerCode, CODES.BUDGET_EXCEEDED)
    assert.equal(calls.length, 0, 'no HTTP request may happen once the budget is exhausted')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-ADP45 a successful cloud turn is written to the shared usage ledger', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marvis-cloud-ledger-'))
  try {
    const { adapter } = adapterWith(
      [chatResponse({
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 274, completion_tokens: 42, prompt_tokens_details: { cached_tokens: 256 } },
      })],
      { config: { budgetEnabled: true, budgetDailyTokens: 1000000, stateDir: dir }, home: dir },
    )
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
    assert.equal(chunks.at(-1).reason.kind, 'stop')
    const state = JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8'))
    // v1.24.29 split the calendars: `days` keeps UTC history, `localDays` is the local day
    // the budget reads. The old assertion read days[localToday], which only coincides with
    // the UTC key from 08:00 CST onwards — it failed every run before eight in the morning.
    const utcToday = new Date().toISOString().slice(0, 10)
    assert.equal(state.days[utcToday].input, 18, 'input = prompt_tokens - cached_tokens')
    assert.equal(state.days[utcToday].cached, 256)
    assert.equal(state.days[utcToday].output, 42)
    assert.equal(state.localDays[todayKey()].input, 18, 'the local calendar carries the same turn')
    // v1.17: cache reads are ledger-only, so the gate counted 18 + 42.
    assert.equal(state.budget.usedTokens, 18 + 42)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C-ADP46 without an injected config the gate and ledger are skipped (unit-test path)', async () => {
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
  ])
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(calls.length, 1)
})

// --- v0.9: a successful renewal lands in the vault, not only in memory ---------------------

/**
 * A vault fixture plus the credentials the adapter will read from it. The adapter resolves the
 * state directory through `home` + `MARVIS_STATE_DIR`, exactly like production.
 */
/**
 * A vault fixture plus the credentials the adapter will read from it.
 *
 * The adapter resolves the state directory from `process.env` on the write-back path, exactly as
 * it does in production, so the fixture points `MARVIS_STATE_DIR` at a temp directory for the
 * duration of the test and restores whatever was there before.
 */
function vaultFixture({ expiresAt, savedAt }) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-adp-vault-'))
  const stateDir = join(home, 'state')
  const previous = process.env.MARVIS_STATE_DIR
  process.env.MARVIS_STATE_DIR = stateDir
  const env = { MARVIS_STATE_DIR: stateDir }
  const leased = { ...credentials, expiresAt, savedAt }
  upsertAccount(
    {
      openid: leased.openid,
      label: 'tester',
      loginType: 'WX',
      accessToken: leased.accessToken,
      refreshToken: '',
      guid: leased.guid,
      expiresAt: leased.expiresAt,
      savedAt: leased.savedAt,
    },
    { home, env },
  )
  return {
    home,
    env,
    leased,
    dispose: () => {
      if (previous === undefined) delete process.env.MARVIS_STATE_DIR
      else process.env.MARVIS_STATE_DIR = previous
      rmSync(home, { recursive: true, force: true })
    },
  }
}

test('C-ADP47 a renewed token is written back to cloud-accounts.json', async () => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const box = vaultFixture({ expiresAt: nowSeconds + 600, savedAt: (nowSeconds - 2_592_000 + 600) * 1000 })
  try {
    const renewed = 'mv_renewed_by_refresh_0000000002'
    const { adapter } = adapterWith(
      [chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } })],
      {
        credentials: () => box.leased,
        home: box.home,
        env: box.env,
        refresh: async () => ({ ok: true, expiresInSeconds: 2_592_000, accessToken: renewed, tokenChanged: true }),
      },
    )
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
    assert.equal(chunks.at(-1).reason.kind, 'stop')
    const account = activeAccount({ home: box.home, env: box.env })
    assert.equal(account.accessToken, renewed, 'the vault must hold the token that was actually used')
    assert.ok(account.expiresAt > nowSeconds + 2_500_000, `expiry should have moved a full lease forward, got ${account.expiresAt}`)
    // This fixture really does get a new lease (ten minutes left, thirty days granted), so the
    // start moves with it. K-REN06 pins the opposite half: a short reply must never shorten a
    // long lease, and must never move the start either.
    assert.ok(account.savedAt >= Date.now() - 60_000, 'the lease start moves with a genuinely new lease')
    // The file on disk, not just the read-through cache.
    const onDisk = JSON.parse(readFileSync(cloudAccountsPath({ home: box.home, env: box.env }), 'utf8'))
    assert.equal(onDisk.accounts[0].accessToken, renewed)
  } finally {
    box.dispose()
  }
})

test('C-ADP48 a renewal for an account that is not in the vault reports, and does not throw', async () => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const box = vaultFixture({ expiresAt: nowSeconds + 600, savedAt: (nowSeconds - 2_592_000 + 600) * 1000 })
  try {
    const seen = []
    const { adapter } = adapterWith(
      [chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } })],
      {
        // A live cookie-jar read: same session, but no vault row behind it.
        credentials: () => ({ ...box.leased, openid: 'openid-from-the-cookie-jar' }),
        home: box.home,
        env: box.env,
        onRenewalPersistError: (err) => seen.push(err),
        refresh: async () => ({ ok: true, expiresInSeconds: 2_592_000, accessToken: 'mv_live', tokenChanged: true }),
      },
    )
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
    assert.equal(chunks.at(-1).reason.kind, 'stop', 'an account with no vault row must still answer')
    assert.equal(seen.length, 1, 'the failed write-back is observable')
    assert.match(String(seen[0]?.message ?? seen[0]), /no such account/)
  } finally {
    box.dispose()
  }
})

test('C-ADP49 a failed renewal leaves the vault exactly as it was', async () => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const box = vaultFixture({ expiresAt: nowSeconds + 600, savedAt: (nowSeconds - 2_592_000 + 600) * 1000 })
  try {
    const file = cloudAccountsPath({ home: box.home, env: box.env })
    const before = readFileSync(file, 'utf8')
    const { adapter } = adapterWith(
      [chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } })],
      {
        credentials: () => box.leased,
        home: box.home,
        env: box.env,
        refresh: async () => { throw new Error('RC_NO_AUTH_ERR') },
      },
    )
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] }))
    assert.equal(chunks.at(-1).reason.kind, 'stop', 'renewal stays advisory even when it fails')
    assert.equal(readFileSync(file, 'utf8'), before, 'a rejected renewal must not touch a working vault')
  } finally {
    box.dispose()
  }
})

// C-ADP50: the host takes providerRetryPolicy() verbatim — it never runs resolveRetryPolicy()
// over a non-nullish answer — and dsh-llm-retry reads `policy.initialDelayMs` at the top level.
// v1.20.0 nested them under `backoff`, so localDelay() produced NaN, the `llm/retry` session
// event failed the lossless-JSON guard, and the whole turn died with
// `session event "llm/retry" carries non-JSON-serializable data`.
test('C-ADP50 the retry policy is the resolved flat shape the host reads, never nested', () => {
  const { adapter } = adapterWith([])
  const policy = adapter.providerRetryPolicy()
  assert.equal(policy.mode, 'normal')
  assert.equal(typeof policy.maxRetries, 'number')
  assert.ok(Array.isArray(policy.retryableCodes) && policy.retryableCodes.length > 0)
  // Flat: exactly what dsh-llm-retry's localDelay() dereferences.
  assert.equal(typeof policy.initialDelayMs, 'number', 'initialDelayMs must be top level')
  assert.equal(typeof policy.maxDelayMs, 'number', 'maxDelayMs must be top level')
  assert.equal(typeof policy.jitterRatio, 'number', 'jitterRatio must be top level')
  assert.equal('backoff' in policy, false, 'a nested backoff object is configuration shape, not resolved shape')

  // Replicate the host's localDelay() against this policy and prove the delay is a real number.
  const retry = 1
  const random = () => 0.5
  const exponential = Math.min(policy.initialDelayMs * 2 ** Math.min(retry - 1, 1024), policy.maxDelayMs)
  const jitter = 1 - policy.jitterRatio + 2 * policy.jitterRatio * random()
  const delayMs = Math.min(exponential * jitter, policy.maxDelayMs)
  assert.ok(Number.isFinite(delayMs), `delayMs must be finite, got ${String(delayMs)}`)

  // The event the host appends must survive a lossless JSON round trip (NaN does not).
  const eventData = {
    retryId: 'r', turn: 1, step: 1, provider: CLOUD_PROVIDER_ID, mode: policy.mode,
    policyKey: 'k', retry, maxRetries: policy.maxRetries, delayMs,
    failure: { message: 'quota exhausted', code: CODES.QUOTA, status: 402 },
  }
  assert.deepEqual(JSON.parse(JSON.stringify(eventData)), eventData)
  assert.equal(JSON.stringify(eventData).includes('"delayMs":null'), false, 'no NaN may reach the session log')
})

// C-ADP51: v1.21 — a risk block must not behave like an auth failure anywhere in the adapter.
// The endpoint answers 403/4100404 for requests it classifies as machine traffic while the same
// token keeps answering 200 from the wallet and refresh endpoints, so the adapter has to:
//   1. arm the local cooldown the moment it sees the code,
//   2. never spend a rotation on it,
//   3. refuse the next call without sending a request while the cooldown runs.
test('C-ADP51 a risk block arms the local cooldown, never rotates, and refuses the next call', async () => {
  resetRiskGuard()
  try {
    const rotated = []
    const { adapter, calls } = adapterWith(
      [chatFailure(403, { code: 4100404, msg: '客户端通用错误:请求被风控拦截' })],
      {
        rotate: (failed, error) => {
          rotated.push({ openid: failed.openid, code: error.code })
          return { ...credentials, openid: 'rotated-account', accessToken: 'mv_rotated' }
        },
      },
    )
    const first = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
    assert.equal(first.at(-1).reason.kind, 'error')
    assert.equal(first.at(-1).reason.failure.code, CODES.RISK_BLOCKED, '4100404 must not be reported as MARVIS_AUTH')
    assert.equal(calls.length, 1, 'the first attempt does reach the endpoint')
    assert.deepEqual(rotated, [], 'a risk block must never spend a rotation')
    assert.ok(riskRemainingMs() > 0, 'the block must arm the local cooldown')

    // While the cooldown runs, a second call must not touch the network at all.
    const before = calls.length
    const second = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
    assert.equal(second.at(-1).reason.kind, 'error')
    assert.equal(second.at(-1).reason.failure.code, CODES.RISK_BLOCKED)
    assert.equal(calls.length, before, 'a call inside the cooldown must not send a request')
    assert.equal(rotated.length, 0, 'still no rotation during the cooldown')
  } finally {
    resetRiskGuard()
  }
})

test('C-ADP52 a response that arrives clears the cooldown and the strike count', async () => {
  resetRiskGuard()
  try {
    // Arm and immediately clear to get a non-zero ladder without a network call.
    noteRiskBlock()
    noteRiskBlock()
    assert.equal(riskStrikes(), 2)
    resetRiskGuard()
    const { adapter, calls } = adapterWith([
      chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
    ])
    const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
    assert.equal(chunks.at(-1).reason.kind, 'stop')
    assert.equal(calls.length, 1)
    assert.equal(riskRemainingMs(), 0)
    assert.equal(riskStrikes(), 0, 'a call that got an answer resets the ladder')
  } finally {
    resetRiskGuard()
  }
})

test('C-ADP53 the retry policy makes a risk block retryable but not a dead login', () => {
  const { adapter } = adapterWith([])
  const policy = adapter.providerRetryPolicy()
  assert.ok(policy.retryableCodes.includes(CODES.RISK_BLOCKED), 'the host must be allowed to wait and retry a risk block')
  assert.equal(policy.retryableCodes.includes('MARVIS_AUTH'), false, 'a dead login is not retried: the user has to act')
})

// C-ADP54: v1.24.32 -- a 402/3000001 says "no credit" and stops there, so on 2026-12-02 the
// screen read like a dead end while seven funded accounts sat unused behind a policy the adapter
// never reads. The caller hands back one sentence when it has one, and the adapter appends it.
test('C-ADP54 a quota refusal carries the way out when the caller knows one', async () => {
  const hint = '自动换号已关闭：在「云端账号」页点任意一行即可切换，或把自动换号打开。'
  const { adapter } = adapterWith([chatFailure(402, { code: 3000001, msg: '用户名下token不足' })], {
    quotaHint: () => hint,
  })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
  const reason = chunks.at(-1).reason
  assert.equal(reason.kind, 'error')
  assert.equal(reason.failure.code, CODES.QUOTA)
  assert.equal(reason.failure.message.includes(hint), true, 'the hint reaches the operator')
  assert.equal(reason.failure.message.includes('3000001'), true, 'and the provider code is still there')

  // No policy, no sentence: the message must not grow an empty tail.
  const silent = adapterWith([chatFailure(402, { code: 3000001, msg: '用户名下token不足' })], {
    quotaHint: () => null,
  })
  const plain = await drain(silent.adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
  assert.equal(plain.at(-1).reason.failure.message.includes(hint), false)
  assert.equal(plain.at(-1).reason.failure.message.includes('3000001'), true)

  // A hint must never leak onto an unrelated failure.
  const other = adapterWith([chatFailure(403, { code: 4100404, msg: '客户端通用错误:请求被风控拦截' })], {
    quotaHint: () => hint,
  })
  resetRiskGuard()
  const risk = await drain(other.adapter.stream({ model: 'main-auto', messages: [{ role: 'user', content: 'q' }] }))
  assert.equal(risk.at(-1).reason.failure.code, CODES.RISK_BLOCKED)
  assert.equal(risk.at(-1).reason.failure.message.includes(hint), false, 'quota words on a risk block would mislead')
})

// ---- v1.24.33: local overflow guard --------------------------------------
// The endpoint refuses `prompt_tokens + max_completion_tokens` over the model window with
// 400/3000101. Before this guard the adapter uploaded the whole prompt, classified the refusal
// as retryable GATEWAY_ERROR, and DSH retried it once. The guard must refuse locally, with the
// context-window code, and must not touch the network.

test('C-ADP55 an over-window prompt fails with CONTEXT_WINDOW_EXCEEDED before any request', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([])
  // 3.9M ASCII chars ≈ 1.1M tokens: the same size that returned 3000101 on the wire.
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'a'.repeat(3_900_000) }] }],
  }))
  const last = chunks.at(-1)
  assert.equal(last.type, 'finish')
  assert.equal(last.reason.kind, 'error')
  assert.equal(last.reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.match(last.reason.failure.message, /估算/)
  assert.match(last.reason.failure.message, /1000000/)
  assert.match(last.reason.failure.message, /无法继续/)
  assert.match(last.reason.failure.message, /\/acp/)
  assert.match(last.reason.failure.message, /acp_status/)
  assert.match(last.reason.failure.message, /compress/)
  assert.equal(calls.length, 0, 'an impossible request must not spend a round trip')
})

test('C-ADP56 a prompt that fits the window still reaches the endpoint', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
  ])
  // 3.0M ASCII chars ≈ 870k estimated + 32k reserved: under the 1M window, and 3M chars was
  // measured as an HTTP 200 on the live endpoint.
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'a'.repeat(3_000_000) }] }],
  }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(calls.length, 1)
})

// ---- v1.24.35: warn before the wall, once per conversation -----------------

test('C-ADP57 a near-window request carries one reminder, and only one per session', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
    chatResponse({ choices: [{ message: { content: 'again' }, finish_reason: 'stop' }] }),
  ], { config: { contextWarnRatio: 0.85 } })
  // Repeated ideographs measure ~1.001 tok/char on the live endpoint (re-measured 2026-12-07),
  // so 890k chars is ~891k estimated + 32k reserved: above 85% of the 1M window, still under
  // 100%. The old fixture used 1.35M chars on a 0.64 tok/char assumption; under the corrected
  // density that is a genuine overflow and would (correctly) be folded rather than warned about.
  const request = {
    model: 'deepseek-v4-pro-external',
    sessionId: 'warn-one-per-session',
    messages: [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(890_000) }] }],
  }

  const first = await drain(adapter.stream(request))
  assert.equal(first.at(-1).reason.kind, 'stop')
  const firstUser = calls[0].body.messages.find((m) => m.role === 'user')
  assert.match(String(firstUser.content), /\[上下文提醒\]/)
  // v1.26.5: the reminder no longer sends the user to compress by hand. The plugin folds
  // automatically, so those instructions (`/acp`, `compress`, `每压一段`) were removed on
  // purpose — asserting them would pin the out-of-date behaviour back in.
  assert.doesNotMatch(String(firstUser.content), /\/acp/)
  assert.doesNotMatch(String(firstUser.content), /每压一段/)
  assert.match(String(firstUser.content), /自动把最旧的历史折叠成摘要再重发/)

  const second = await drain(adapter.stream(request))
  assert.equal(second.at(-1).reason.kind, 'stop')
  const secondUser = calls[1].body.messages.find((m) => m.role === 'user')
  assert.doesNotMatch(String(secondUser.content), /\[上下文提醒\]/, 'the same session must not be reminded twice')
})

test('C-ADP58 contextWarnRatio 0 disables the near-window reminder', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
  ], { config: { contextWarnRatio: 0 } })
  const chunks = await drain(adapter.stream({
    model: 'deepseek-v4-pro-external',
    sessionId: 'warn-off',
    messages: [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(890_000) }] }],
  }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  const firstUser = calls[0].body.messages.find((m) => m.role === 'user')
  assert.doesNotMatch(String(firstUser.content), /\[上下文提醒\]/)
})

// ---- v1.24.42: the reminder must fire even when the host omits sessionId -----

test('C-ADP59 a near-window request without sessionId still warns once (conversation fingerprint)', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
    chatResponse({ choices: [{ message: { content: 'again' }, finish_reason: 'stop' }] }),
  ], { config: { contextWarnRatio: 0.85 } })
  const request = {
    model: 'deepseek-v4-pro-external',
    // no sessionId — DSH cloud loader does not reliably forward one
    messages: [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(890_000) }] }],
  }
  const first = await drain(adapter.stream(request))
  assert.equal(first.at(-1).reason.kind, 'stop')
  const firstUser = calls[0].body.messages.find((m) => m.role === 'user')
  assert.match(String(firstUser.content), /\[上下文提醒\]/, 'first turn of a fingerprinted conversation must warn')

  const second = await drain(adapter.stream(request))
  assert.equal(second.at(-1).reason.kind, 'stop')
  const secondUser = calls[1].body.messages.find((m) => m.role === 'user')
  assert.doesNotMatch(String(secondUser.content), /\[上下文提醒\]/, 'same conversation must not warn twice')
})

test('C-ADP60 a different fingerprinted conversation warns independently', async () => {
  resetRiskGuard()
  const { adapter, calls } = adapterWith([
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
    chatResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
  ], { config: { contextWarnRatio: 0.85 } })
  const big = '中'.repeat(890_000)
  await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: [{ role: 'user', content: [{ type: 'text', text: big }] }] }))
  await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: [{ role: 'user', content: [{ type: 'text', text: `不同会话开头${big}` }] }] }))
  const firstUser = calls[0].body.messages.find((m) => m.role === 'user')
  const secondUser = calls[1].body.messages.find((m) => m.role === 'user')
  assert.match(String(firstUser.content), /\[上下文提醒\]/)
  assert.match(String(secondUser.content), /\[上下文提醒\]/, 'a distinct first message must be a distinct conversation')
})
