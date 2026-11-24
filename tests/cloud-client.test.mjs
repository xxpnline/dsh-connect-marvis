/**
 * C-CLI01..C-CLI30: the cloud HTTP client.
 *
 * Covers the four things measured the hard way in CLOUD-FACTS and therefore most likely to
 * regress silently: the 15 required headers, the error taxonomy (403/4100406 is a *content
 * filter*, not auth), the system-prompt fold-and-retry, and the usage normalization where
 * DSH's inputTokens must exclude cache reads.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CLOUD_BASE_URL,
  CLOUD_CHAT_PATH,
  CLOUD_MAX_OUTPUT_TOKENS,
  CLOUD_USER_AGENT,
  CloudClient,
  buildHeaders,
  classifyCloudError,
  foldSystemIntoUser,
  toCloudUsage,
} from '../.v2-test/targets/cloud-client.js'
import { CODES } from '../.v2-test/targets/errors.js'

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

/** A fetch stand-in that records calls and replays queued responses. */
function fakeFetch(responses) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    const next = responses.shift()
    if (!next) throw new Error('fakeFetch ran out of responses')
    if (next instanceof Error) throw next
    return next
  }
  impl.calls = calls
  return impl
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

function client(fetchImpl) {
  return new CloudClient({
    fetchImpl,
    credentials: () => credentials,
    mint: () => ticket,
    baseUrl: CLOUD_BASE_URL,
  })
}

// ---- constants and headers -------------------------------------------------

test('C-CLI01 the chat endpoint and base URL are the measured ones', () => {
  assert.equal(CLOUD_BASE_URL, 'https://yybadaccess.3g.qq.com')
  assert.equal(CLOUD_CHAT_PATH, '/v1/chat/completions')
})

test('C-CLI02 the output ceiling constant is 32000', () => {
  assert.equal(CLOUD_MAX_OUTPUT_TOKENS, 32000)
})

test('C-CLI03 the user agent identifies DSH for attribution', () => {
  assert.match(CLOUD_USER_AGENT, /^deepseek-harness\//)
  assert.match(CLOUD_USER_AGENT, /deepseek-harness\)?$|deepseek-harness\)/)
})

test('C-CLI04 all fifteen required headers are present', () => {
  const headers = buildHeaders(credentials, ticket)
  const expected = [
    'Content-Type',
    'Accept',
    'User-Agent',
    'Ual-Access-Openid',
    'Ual-Access-Access-Token',
    'Ual-Access-Login-Type',
    'Ual-Access-Guid',
    'Ual-Access-MarvisExt',
    'Ual-Access-Requestid',
    'Marvis-AgentTag',
    'Marvis-Conversation-ID',
    'Marvis-Response-ID',
    'Marvis-Scene',
    'Marvis-Protocol-Version',
    'X-Device-GUID',
  ]
  for (const name of expected) assert.equal(typeof headers[name], 'string', `missing ${name}`)
  assert.equal(Object.keys(headers).length, expected.length)
})

test('C-CLI05 the chat link uses login type 6, not the beacon type', () => {
  // The chat endpoint expects 6; the Beacon SDK expects 1/2 (CLOUD-FACTS §4).
  assert.equal(buildHeaders(credentials, ticket)['Ual-Access-Login-Type'], '6')
})

test('C-CLI06 the conversation id is the generated one, never empty', () => {
  // An empty Marvis-Conversation-ID is rejected (CLOUD-FACTS §7 pitfall 1).
  const headers = buildHeaders(credentials, ticket)
  assert.equal(headers['Marvis-Conversation-ID'], ticket.ticket.conversationId)
  assert.ok(headers['Marvis-Conversation-ID'].length > 10)
})

test('C-CLI07 MarvisExt carries a live uskey plus the device fields', () => {
  const ext = JSON.parse(buildHeaders(credentials, ticket)['Ual-Access-MarvisExt'])
  assert.equal(ext.uskey, ticket.uskey)
  assert.equal(ext.guid, credentials.guid)
  assert.equal(ext.qimei36, credentials.qimei36)
  assert.equal(ext.nonce, ticket.ticket.nonce)
  assert.equal(ext.reqScene, 1)
  assert.equal(ext.taskType, 'user')
  assert.equal(ext.isIoa, false)
})

test('C-CLI08 the request id is a fresh UUID per header build', () => {
  const a = buildHeaders(credentials, ticket)['Ual-Access-Requestid']
  const b = buildHeaders(credentials, ticket)['Ual-Access-Requestid']
  assert.match(a, /^[0-9a-f-]{36}$/)
  assert.notEqual(a, b)
})

// ---- error taxonomy --------------------------------------------------------

test('C-CLI09 401 and 4100403 are auth failures', () => {
  assert.equal(classifyCloudError(401, null).code, CODES.AUTH)
  assert.equal(classifyCloudError(200, { code: 4100403, msg: 'expired' }).code, CODES.AUTH)
})

test('C-CLI10 403 and 4100404 are auth failures (dead uskey)', () => {
  assert.equal(classifyCloudError(403, null).code, CODES.AUTH)
  assert.equal(classifyCloudError(403, { code: 4100404, msg: 'risk' }).code, CODES.AUTH)
})

test('C-CLI11 4100406 is a CONFIG failure, never AUTH', () => {
  // This is the content filter on the system prompt; treating it as auth would send the user
  // to re-login for nothing (CLOUD-FACTS §18).
  const err = classifyCloudError(403, { code: 4100406, msg: '非法请求' })
  assert.equal(err.code, CODES.CONFIG)
  assert.notEqual(err.code, CODES.AUTH)
})

test('C-CLI12 3000100 is a context-window failure', () => {
  const err = classifyCloudError(400, { code: 3000100, msg: 'max input token error' })
  assert.equal(err.code, CODES.CONTEXT_WINDOW_EXCEEDED)
})

test('C-CLI13 4130001 is a configuration failure (bad model id)', () => {
  const err = classifyCloudError(400, { code: 4130001, msg: '无效模型id' })
  assert.equal(err.code, CODES.CONFIG)
})

test('C-CLI14 429 is retryable RATE_LIMITED', () => {
  const err = classifyCloudError(429, null)
  assert.equal(err.code, CODES.RATE_LIMITED)
  assert.equal(err.retryable, true)
})

test('C-CLI15 5xx is retryable GATEWAY_ERROR', () => {
  for (const status of [500, 502, 503]) {
    const err = classifyCloudError(status, null)
    assert.equal(err.code, CODES.GATEWAY_ERROR, String(status))
    assert.equal(err.retryable, true, String(status))
  }
})

test('C-CLI16 the error detail keeps the endpoint code and message', () => {
  const err = classifyCloudError(400, { code: 3000101, msg: 'invalid parameter' })
  assert.match(String(err.detail), /3000101/)
  assert.match(String(err.detail), /invalid parameter/)
})

// ---- system-prompt folding -------------------------------------------------

test('C-CLI17 folding moves a single system turn into the first user turn', () => {
  const body = {
    model: 'main-auto',
    messages: [
      { role: 'system', content: 'You are an AI agent powered by DeepSeek Harness.' },
      { role: 'user', content: 'hi' },
    ],
  }
  const folded = foldSystemIntoUser(body)
  assert.equal(folded.messages.length, 1)
  assert.equal(folded.messages[0].role, 'user')
  assert.match(folded.messages[0].content, /^You are an AI agent powered by DeepSeek Harness\./)
  assert.match(folded.messages[0].content, /hi$/)
})

test('C-CLI18 folding merges multiple system turns into one prefix', () => {
  // Two system messages are rejected outright with 400/3000101, so they must collapse.
  const body = {
    messages: [
      { role: 'system', content: 'first' },
      { role: 'system', content: 'second' },
      { role: 'user', content: 'q' },
    ],
  }
  const folded = foldSystemIntoUser(body)
  assert.equal(folded.messages.length, 1)
  assert.equal(folded.messages[0].content, 'first\n\nsecond\n\nq')
})

test('C-CLI19 folding handles text-block system content', () => {
  const body = {
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'block prompt' }] },
      { role: 'user', content: 'q' },
    ],
  }
  const folded = foldSystemIntoUser(body)
  assert.equal(folded.messages[0].content, 'block prompt\n\nq')
})

test('C-CLI20 folding prefixes block-array user content with a text part', () => {
  const body = {
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'user', content: [{ type: 'text', text: 'q' }] },
    ],
  }
  const folded = foldSystemIntoUser(body)
  assert.deepEqual(folded.messages[0].content, [{ type: 'text', text: 'sys' }, { type: 'text', text: 'q' }])
})

test('C-CLI21 folding inserts a user turn when the conversation starts with assistant', () => {
  const body = {
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'assistant', content: 'prior' },
    ],
  }
  const folded = foldSystemIntoUser(body)
  assert.equal(folded.messages[0].role, 'user')
  assert.equal(folded.messages[0].content, 'sys')
  assert.equal(folded.messages[1].role, 'assistant')
})

test('C-CLI22 folding returns null when there is no system turn', () => {
  assert.equal(foldSystemIntoUser({ messages: [{ role: 'user', content: 'q' }] }), null)
  assert.equal(foldSystemIntoUser({ messages: [] }), null)
  assert.equal(foldSystemIntoUser({}), null)
  assert.equal(foldSystemIntoUser({ messages: 'nope' }), null)
})

test('C-CLI23 folding does not mutate the input body', () => {
  const body = { messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }] }
  const snapshot = JSON.stringify(body)
  foldSystemIntoUser(body)
  assert.equal(JSON.stringify(body), snapshot)
})

// ---- request shape ---------------------------------------------------------

test('C-CLI24 a plain request is non-streaming and capped at 32000', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { choices: [{ message: { content: 'ok' } }] })])
  await client(fetchImpl).post({ model: 'main-auto', messages: [{ role: 'user', content: 'hi' }], maxTokens: 128000 }, buildHeaders(credentials, ticket))
  const body = fetchImpl.calls[0].body
  assert.equal(body.stream, false)
  assert.equal(body.max_completion_tokens, 32000)
})

test('C-CLI25 a smaller maxTokens is honoured, a missing one defaults to the ceiling', async () => {
  const small = fakeFetch([jsonResponse(200, { choices: [] })])
  await client(small).post({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }], maxTokens: 100 }, buildHeaders(credentials, ticket))
  assert.equal(small.calls[0].body.max_completion_tokens, 100)

  const missing = fakeFetch([jsonResponse(200, { choices: [] })])
  await client(missing).post({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }, buildHeaders(credentials, ticket))
  assert.equal(missing.calls[0].body.max_completion_tokens, 32000)
})

test('C-CLI26 tools imply tool_choice=auto', async () => {
  // Without it the model inlines a fake XML call into reasoning (CLOUD-FACTS §17 probe9).
  const fetchImpl = fakeFetch([jsonResponse(200, { choices: [] })])
  const tools = [{ type: 'function', function: { name: 'get_time', parameters: { type: 'object' } } }]
  await client(fetchImpl).post({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }], tools }, buildHeaders(credentials, ticket))
  assert.equal(fetchImpl.calls[0].body.tool_choice, 'auto')
  assert.equal(fetchImpl.calls[0].body.tools.length, 1)
})

test('C-CLI27 no tools means no tool_choice key at all', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { choices: [] })])
  await client(fetchImpl).post({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }, buildHeaders(credentials, ticket))
  assert.equal('tool_choice' in fetchImpl.calls[0].body, false)
  assert.equal('tools' in fetchImpl.calls[0].body, false)
})

test('C-CLI28 a 4100406 rejection is retried once with the system prompt folded', async () => {
  const fetchImpl = fakeFetch([
    jsonResponse(403, { code: 4100406, msg: '非法请求' }),
    jsonResponse(200, { choices: [{ message: { content: '好' } }] }),
  ])
  const response = await client(fetchImpl).post(
    {
      model: 'main-auto',
      messages: [
        { role: 'system', content: 'You are an AI agent powered by DeepSeek Harness.' },
        { role: 'user', content: '你好' },
      ],
    },
    buildHeaders(credentials, ticket),
  )
  assert.equal(response.status, 200)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(fetchImpl.calls[0].body.messages[0].role, 'system')
  assert.equal(fetchImpl.calls[1].body.messages[0].role, 'user')
  assert.equal(fetchImpl.calls[1].body.messages.length, 1)
})

test('C-CLI29 a retry that also fails surfaces the retried error, not the original', async () => {
  const fetchImpl = fakeFetch([
    jsonResponse(403, { code: 4100406, msg: '非法请求' }),
    jsonResponse(400, { code: 3000100, msg: 'max input token error' }),
  ])
  await assert.rejects(
    () =>
      client(fetchImpl).post(
        { model: 'main-auto', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }] },
        buildHeaders(credentials, ticket),
      ),
    (err) => err.code === CODES.CONTEXT_WINDOW_EXCEEDED,
  )
})

test('C-CLI30 a transport failure is retryable TRANSPORT, and an abort is ABORTED', async () => {
  const network = fakeFetch([new Error('recv failed with error: 10054')])
  await assert.rejects(
    () => client(network).post({ model: 'main-auto', messages: [{ role: 'user', content: 'x' }] }, buildHeaders(credentials, ticket)),
    (err) => err.code === CODES.TRANSPORT && err.retryable === true,
  )

  const controller = new AbortController()
  controller.abort()
  const aborted = fakeFetch([new Error('aborted')])
  await assert.rejects(
    () =>
      client(aborted).post(
        { model: 'main-auto', messages: [{ role: 'user', content: 'x' }], signal: controller.signal },
        buildHeaders(credentials, ticket),
      ),
    (err) => err.code === CODES.ABORTED,
  )
})

// ---- usage normalization ---------------------------------------------------

test('C-CLI31 inputTokens excludes cache reads', () => {
  // prompt_tokens INCLUDES cached_tokens upstream; DSH's inputTokens must not.
  const usage = toCloudUsage({
    prompt_tokens: 274,
    completion_tokens: 42,
    total_tokens: 316,
    prompt_tokens_details: { cached_tokens: 256, cache_read_tokens: 256 },
    completion_tokens_details: { reasoning_tokens: 20 },
  })
  assert.equal(usage.inputTokens, 18)
  assert.equal(usage.cacheReadTokens, 256)
  assert.equal(usage.outputTokens, 42)
  assert.equal(usage.reasoningTokens, 20)
})

test('C-CLI32 cache_read_tokens is accepted when cached_tokens is absent', () => {
  const usage = toCloudUsage({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cache_read_tokens: 60 } })
  assert.equal(usage.inputTokens, 40)
  assert.equal(usage.cacheReadTokens, 60)
})

test('C-CLI33 no cache detail means inputTokens equals prompt_tokens', () => {
  const usage = toCloudUsage({ prompt_tokens: 13, completion_tokens: 2 })
  assert.equal(usage.inputTokens, 13)
  assert.equal(usage.cacheReadTokens, 0)
  assert.equal(usage.reasoningTokens, undefined)
})

test('C-CLI34 reasoningTokens is omitted when zero, never emitted as 0', () => {
  const usage = toCloudUsage({ prompt_tokens: 1, completion_tokens: 1, completion_tokens_details: { reasoning_tokens: 0 } })
  assert.equal('reasoningTokens' in usage, false)
})

test('C-CLI35 a cache count larger than the prompt cannot produce a negative input count', () => {
  const usage = toCloudUsage({ prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 50 } })
  assert.equal(usage.inputTokens, 0)
})

test('C-CLI36 missing or non-object usage yields undefined', () => {
  assert.equal(toCloudUsage(null), undefined)
  assert.equal(toCloudUsage(undefined), undefined)
  assert.equal(toCloudUsage('nope'), undefined)
})
