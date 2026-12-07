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
import { readFileSync } from 'node:fs'

import {
  CLOUD_BASE_URL,
  CLOUD_CHAT_PATH,
  CLOUD_MAX_OUTPUT_TOKENS,
  CLOUD_MIN_OUTPUT_TOKENS,
  CLOUD_USER_AGENT,
  CloudClient,
  buildHeaders,
  clientVersionOf,
  classifyCloudError,
  estimateCloudTokens,
  foldSystemIntoUser,
  parseSseLine,
  platformOsVersion,
  readSse,
  toCloudUsage,
} from '../.v2-test/targets/cloud-client.js'
import { CODES, contextOverflowDetail } from '../.v2-test/targets/errors.js'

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

// The UA used to be a hand-written `0.7.0` literal while package.json still said `0.6.0`, so one
// build identified itself as two versions and `npm version` could never fix it. This pins the UA
// to the manifest so the drift cannot come back silently.
test('C-CLI03b the user agent version comes from package.json, not a literal', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(CLOUD_USER_AGENT, `deepseek-harness/${manifest.version} (+https://github.com/deepseek-ai/deepseek-harness)`)
  assert.ok(CLOUD_USER_AGENT.includes(manifest.version))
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
  // v1.23: the two version fields are derived, not literals. The ticket was minted from the addon
  // found on this machine, so this header follows a Marvis client auto-update by itself.
  assert.equal(ext.clientVersion, ticket.addonVersion, 'clientVersion mirrors the installed build')
  assert.match(ext.osVersion, /^Windows-\d+-\d+\.\d+/, 'osVersion is the real kernel release')
})

test('C-CLI07b version fields are derived, and survive a missing addon', () => {
  assert.equal(clientVersionOf(ticket), '1.60.3200.327')
  assert.equal(clientVersionOf({ addonVersion: '1.60.4200.11' }), '1.60.4200.11', 'a newer build is reported as is')
  assert.equal(clientVersionOf({ addonVersion: '' }), '1.60.3700.78', 'no addon -> placeholder')
  assert.equal(clientVersionOf(null), '1.60.3700.78')
  assert.equal(clientVersionOf({ addonVersion: 'not-a-version' }), '1.60.3700.78', 'garbage is not forwarded')
  // The shape must stay Windows-<major>-<release>: the client sends that, and a change here is
  // exactly the kind of "obviously synthetic field" a fingerprint check could single out.
  assert.equal(platformOsVersion('10.0.26300'), 'Windows-10-10.0.26300')
  assert.equal(platformOsVersion(''), 'Windows-10-10.0.19045')
  assert.equal(platformOsVersion('nonsense'), 'Windows-10-10.0.19045')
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

test('C-CLI10 403 and 4100404 are a risk block, never an auth failure', () => {
  // v1.21: the endpoint answers 4100404 for *any* request it dislikes, including one with no
  // Ual headers at all (that one actually returns 401/4100403), while the wallet and refresh
  // endpoints keep answering 200 with the same token. Calling it AUTH sent the user to
  // "log in again" and benched eight healthy accounts for 30 minutes.
  assert.equal(classifyCloudError(403, null).code, CODES.RISK_BLOCKED)
  assert.equal(classifyCloudError(403, { code: 4100404, msg: 'risk' }).code, CODES.RISK_BLOCKED)
  assert.notEqual(classifyCloudError(403, { code: 4100404, msg: 'risk' }).code, CODES.AUTH)
  // 401 / 4100403 keep meaning "the login is gone".
  assert.equal(classifyCloudError(401, { code: 4100403 }).code, CODES.AUTH)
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

test('C-CLI14b a 429 carries a usable Retry-After deadline', () => {
  // The delay must survive into MarvisError.retryAfterMs so the adapter can hold the shared
  // gate and DSH's retry gate can show/use the server's wait instead of guessing.
  const seconds = classifyCloudError(429, null, new Headers({ 'retry-after': '7' }))
  assert.equal(seconds.retryAfterMs, 7000)
  assert.match(String(seconds.detail), /7000ms/)
  const bodyMs = classifyCloudError(429, { code: 429, msg: 'slow down', retryAfterMs: 2500 })
  assert.equal(bodyMs.retryAfterMs, 2500)
  assert.match(String(bodyMs.detail), /2500ms/)
  // A nonsense value must not become an authoritative zero wait.
  assert.equal(classifyCloudError(429, null, new Headers({ 'retry-after': 'nonsense' })).retryAfterMs, undefined)
})

test('C-CLI14c a rate-limit error frame inside a 200 stream is RATE_LIMITED', () => {
  // CLOUD-FACTS §4.1: the endpoint can put a failure inside an SSE frame while the HTTP status
  // stays 200. Classifying by body code keeps a mid-stream 429 out of GATEWAY_ERROR.
  assert.equal(classifyCloudError(200, { code: 429, msg: 'too many' }).code, CODES.RATE_LIMITED)
  assert.equal(classifyCloudError(200, { code: 4100002, msg: '限流', retryAfter: '3' }).code, CODES.RATE_LIMITED)
  assert.equal(classifyCloudError(200, { code: 4100002, msg: '限流', retryAfter: '3' }).retryAfterMs, 3000)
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

test('C-CLI16b 3000101 is a context-window failure, never a retryable gateway error', () => {
  // Measured 2026-12: 900039 prompt tokens -> 200, 1.09M -> 400/3000101. A retry cannot fix a
  // request that is over the window; classifying it as GATEWAY_ERROR made DSH retry it once.
  const err = classifyCloudError(400, { code: 3000101, msg: 'invalid parameter' })
  assert.equal(err.code, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(err.retryable, false)
  assert.match(String(err.detail), /3000101/)
  assert.match(String(err.detail), /无法继续/)
  assert.match(String(err.detail), /\/acp/)
  assert.match(String(err.detail), /acp_status/)
  assert.match(String(err.detail), /compress/)
})

test('C-CLI16c the overflow sentence never tells the user to send a message after the wall', () => {
  const local = contextOverflowDetail({
    estimated: 1_084_222,
    reserved: 32_000,
    window: 1_000_000,
    model: 'deepseek-v4-pro-external',
  })
  assert.match(local, /全新会话|新开会话/)
  assert.match(local, /\/acp/)
  assert.match(local, /未发送、未重试、未扣额度/)
  assert.doesNotMatch(local, /请立即压缩/)

  const server = contextOverflowDetail({ serverCode: 3000101, serverMessage: 'invalid parameter' })
  assert.match(server, /3000101: invalid parameter/)
  assert.match(server, /无法继续/)
  assert.match(server, /acp_status/)
  assert.match(server, /compress/)
  assert.match(server, /未重试、未扣额度/)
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
  // The endpoint does not accept system turns for DSH-shaped prompts, so they must collapse.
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
  assert.equal(body.stream_options, undefined)
  assert.equal(body.max_completion_tokens, 32000)
})

test('C-CLI24b stream:true asks for SSE and requests usage in the trailing frame', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { choices: [] })])
  await client(fetchImpl).post(
    { model: 'main-auto', messages: [{ role: 'user', content: 'hi' }], stream: true },
    buildHeaders(credentials, ticket),
  )
  const body = fetchImpl.calls[0].body
  assert.equal(body.stream, true)
  // Without include_usage the endpoint omits usage entirely on the streaming path.
  assert.deepEqual(body.stream_options, { include_usage: true })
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

test('C-CLI35 a cache count larger than the prompt is clamped, never netted against a negative input', () => {
  // v1.20: the old code did `max(0, prompt - cached)`, so a bogus report of 50 cached tokens on
  // a 10-token prompt produced input=0 and cached=50 — the ledger counted more cache than the
  // prompt ever held. Clamp the cache to the prompt instead.
  const usage = toCloudUsage({ prompt_tokens: 10, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 50 } })
  assert.equal(usage.cacheReadTokens, 10)
  assert.equal(usage.inputTokens, 0)
})

test('C-CLI36 missing or non-object usage yields undefined', () => {
  assert.equal(toCloudUsage(null), undefined)
  assert.equal(toCloudUsage(undefined), undefined)
  assert.equal(toCloudUsage('nope'), undefined)
})

// ---- server-sent events ----------------------------------------------------

/** Build an SSE response from raw lines (no automatic framing added). */
function sseResponse(lines, init = {}) {
  const body = lines.join('\n')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, ...init })
}

test('C-SSE01 blank lines, comments and non-data lines are ignored', () => {
  assert.equal(parseSseLine(''), null)
  assert.equal(parseSseLine('   '), null)
  assert.equal(parseSseLine(': keep-alive'), null)
  assert.equal(parseSseLine('event: message'), null)
  assert.equal(parseSseLine('data:'), null)
})

test('C-SSE02 a text frame yields only content', () => {
  const delta = parseSseLine('data: {"choices":[{"index":0,"delta":{"content":"好"}}]}')
  assert.equal(delta.content, '好')
  assert.equal(delta.reasoning, undefined)
  assert.equal(delta.finishReason, undefined)
})

test('C-SSE03 a reasoning frame is separated from content', () => {
  const delta = parseSseLine('data: {"choices":[{"index":0,"delta":{"reasoning_content":"想一下"}}]}')
  assert.equal(delta.reasoning, '想一下')
  assert.equal(delta.content, undefined)
})

test('C-SSE04 tool-call deltas carry index, id, name and an arguments fragment', () => {
  const first = parseSseLine(
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_time","arguments":"{}"}}]}}]}',
  )
  assert.deepEqual(first.toolCalls, [{ index: 0, id: 'call_1', name: 'get_time', argumentsDelta: '{}' }])

  const fragment = parseSseLine('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"a\\":1}"}}]}}]}')
  assert.deepEqual(fragment.toolCalls, [{ index: 0, argumentsDelta: '{"a":1}' }])
})

test('C-SSE05 the terminal frame carries finish_reason and the usage frame carries usage', () => {
  const stop = parseSseLine('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}')
  assert.equal(stop.finishReason, 'stop')

  const usage = parseSseLine('data: {"choices":[],"usage":{"prompt_tokens":13,"completion_tokens":2,"total_tokens":15}}')
  assert.deepEqual(usage.usage, { prompt_tokens: 13, completion_tokens: 2, total_tokens: 15 })
})

test('C-SSE06 [DONE] is recognised even though the endpoint never sends it', () => {
  assert.deepEqual(parseSseLine('data: [DONE]'), { done: true })
})

test('C-SSE07 a truncated frame is ignored rather than thrown', () => {
  assert.equal(parseSseLine('data: {"choices":[{"index":0,"delta":{"content":"x'), null)
})

test('C-SSE08 readSse reassembles frames split across chunk boundaries', async () => {
  // The transport splits mid-JSON; the reader must not lose or duplicate a frame.
  const frames = [
    'data: {"choices":[{"index":0,"delta":{"content":"你"}}]}\n',
    'data: {"choices":[{"index":0,"delta":{"content":"好"}}]}\n',
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n',
    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n',
  ]
  const chunks = [frames[0].slice(0, 20), frames[0].slice(20) + frames[1], frames[2] + frames[3]]
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })
  const out = []
  for await (const delta of readSse(new Response(stream, { headers: { 'content-type': 'text/plain' } }))) out.push(delta)
  assert.equal(out.map((d) => d.content).filter(Boolean).join(''), '你好')
  assert.equal(out.at(-2).finishReason, 'stop')
  assert.equal(out.at(-1).usage.prompt_tokens, 5)
})

test('C-SSE09 readSse stops at [DONE] and ignores anything after it', async () => {
  const body = 'data: {"choices":[{"index":0,"delta":{"content":"a"}}]}\ndata: [DONE]\ndata: {"choices":[{"index":0,"delta":{"content":"b"}}]}\n'
  const out = []
  for await (const delta of readSse(new Response(body, { headers: { 'content-type': 'text/plain' } }))) out.push(delta)
  assert.equal(out.map((d) => d.content).filter(Boolean).join(''), 'a')
  assert.equal(out.at(-1).done, true)
})

test('C-SSE10 readSse yields a final frame that arrived without a trailing newline', async () => {
  const body = 'data: {"choices":[{"index":0,"delta":{"content":"a"}}]}\ndata: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}'
  const out = []
  for await (const delta of readSse(new Response(body, { headers: { 'content-type': 'text/plain' } }))) out.push(delta)
  assert.equal(out.at(-1).finishReason, 'stop')
})

test('C-SSE11 readSse stops when the signal aborts mid-stream', async () => {
  const controller = new AbortController()
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"a"}}]}\n'))
      // Abort after the first frame: the generator must return instead of hanging.
      controller.abort()
      c.close()
    },
  })
  const out = []
  for await (const delta of readSse(new Response(stream, { headers: { 'content-type': 'text/plain' } }), controller.signal)) out.push(delta)
  assert.ok(out.length <= 1)
})

// ---- output-ceiling fallback (Gate0 R2 N6: this branch had no regression guard) ----

test('C-CLI37 a 3000100 rejection halves the ceiling once and retries', async () => {
  const fetchImpl = fakeFetch([
    jsonResponse(400, { code: 3000100, msg: 'max input token error' }),
    jsonResponse(200, { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
  ])
  const response = await client(fetchImpl).post(
    { model: 'main-auto', messages: [{ role: 'user', content: 'hi' }], maxTokens: 32000 },
    buildHeaders(credentials, ticket),
  )
  assert.equal(response.status, 200)
  assert.equal(fetchImpl.calls.length, 2)
  assert.equal(fetchImpl.calls[0].body.max_completion_tokens, 32000)
  // Exactly half, and never below the floor.
  assert.equal(fetchImpl.calls[1].body.max_completion_tokens, 16000)
  // The retry must keep the rest of the request intact.
  assert.equal(fetchImpl.calls[1].body.model, fetchImpl.calls[0].body.model)
  assert.deepEqual(fetchImpl.calls[1].body.messages, fetchImpl.calls[0].body.messages)
})

test('C-CLI38 halving stops at CLOUD_MIN_OUTPUT_TOKENS and retries at most once', async () => {
  const fetchImpl = fakeFetch([
    jsonResponse(400, { code: 3000100, msg: 'max input token error' }),
    jsonResponse(400, { code: 3000100, msg: 'max input token error' }),
  ])
  await assert.rejects(
    () =>
      client(fetchImpl).post(
        { model: 'main-auto', messages: [{ role: 'user', content: 'hi' }], maxTokens: 32000 },
        buildHeaders(credentials, ticket),
      ),
    (err) => err.code === CODES.CONTEXT_WINDOW_EXCEEDED,
  )
  // One original + one retry; no loop.
  assert.equal(fetchImpl.calls.length, 2)
})

test('C-CLI39 a request already at the floor is not retried', async () => {
  const fetchImpl = fakeFetch([jsonResponse(400, { code: 3000100, msg: 'max input token error' })])
  await assert.rejects(
    () =>
      client(fetchImpl).post(
        { model: 'main-auto', messages: [{ role: 'user', content: 'hi' }], maxTokens: CLOUD_MIN_OUTPUT_TOKENS },
        buildHeaders(credentials, ticket),
      ),
    (err) => err.code === CODES.CONTEXT_WINDOW_EXCEEDED,
  )
  assert.equal(fetchImpl.calls.length, 1)
})

// ---- prompt-size estimate (v1.24.33) --------------------------------------

test('C-CLI40 estimateCloudTokens prices ASCII and Chinese at the measured densities', () => {
  // 3550 ASCII letters at 3.6 chars/token -> ~990, plus message overhead and 3% safety.
  const ascii = estimateCloudTokens([{ role: 'user', content: 'a'.repeat(3550) }])
  assert.ok(ascii >= 1000 && ascii <= 1060, String(ascii))

  // RE-MEASURED 2026-12-07 against the live endpoint. This test used to claim repeated
  // ideographs were a "1.0 outlier" and prose the target, then assert 0.64 for a string of
  // repeated 汉 — the confusion that shipped an under-counting constant. The endpoint puts
  // repeated ideographs at ~1.001 tok/char and natural prose at ~0.573; the estimator now uses
  // the DENSER value for every non-ASCII character, because under-counting a safety gate is
  // the one error that kills a session.
  const ideographs = estimateCloudTokens([{ role: 'user', content: '汉'.repeat(1000) }])
  assert.ok(ideographs >= 1000 && ideographs <= 1080, String(ideographs))
  assert.ok(ideographs > 950, 'the old 0.64 constant under-counted this by 36%')
  // Natural prose is cheaper than repeated characters, and the estimator stays ABOVE it
  // (conservative), never below.
  const proseText = '这是一段自然的中文散文，用于测试分词密度。'
  const prose = estimateCloudTokens([{ role: 'user', content: proseText.repeat(100) }])
  const proseChars = [...proseText.repeat(100)].length
  assert.ok(prose >= proseChars * 0.95, 'prose estimate must not under-count: ' + prose + ' for ' + proseChars + ' chars')
})

test('C-CLI41 estimateCloudTokens charges tool schemas and images', () => {
  const messages = [{ role: 'user', content: 'hi' }]
  const tools = [{
    type: 'function',
    function: { name: 'search', description: 'd'.repeat(355), parameters: { type: 'object', properties: {} } },
  }]
  const without = estimateCloudTokens(messages)
  const withTools = estimateCloudTokens(messages, tools)
  assert.ok(withTools - without >= 90, `${without} -> ${withTools}`)

  const withImage = estimateCloudTokens([{
    role: 'user',
    content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }],
  }])
  assert.ok(withImage >= 1100, String(withImage))
})
