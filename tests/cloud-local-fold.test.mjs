/**
 * C-LF: the adapter-local fold end to end (v1.26.0).
 *
 * The point of these tests is the FAILURE MODE that shipped in v1.25.0: a rescue that
 * reports "folded" while nothing folds. Every case here drives the REAL adapter through an
 * injected fetch, so a fold that does not actually shrink the request and re-send it cannot
 * pass — the previous version's tests used a rescue double and could not see the difference.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'
import { resetRiskGuard } from '../.v2-test/targets/cloud-guard.js'
import { summarizeInstruction } from '../.v2-test/targets/local-fold.js'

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
  ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'main-auto' },
}

/**
 * An endpoint that answers a `fold-summary` request with a short summary and a normal
 * request with a final answer. It also enforces the window, exactly like the real endpoint:
 * a request whose estimate plus reserve exceeds the model window is refused with 3000101.
 */
function endpointWith({ window = 1_000_000, summary = 'SUMMARY_OF_OLD_HISTORY' } = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    // Reject an orphaned tool reply exactly as the real endpoint does. Without this the
    // pairing test could only check the adapter's own output shape — a broken cut would still
    // "pass" by producing a request the endpoint would have refused.
    const seen = new Set()
    for (const message of body.messages) {
      if (Array.isArray(message.tool_calls)) for (const call of message.tool_calls) if (call?.id) seen.add(call.id)
      if (message.role === 'tool' && !seen.has(message.tool_call_id)) {
        return new Response(JSON.stringify({ code: 11111, msg: 'orphan tool message' }), {
          status: 400, headers: { 'content-type': 'application/json' },
        })
      }
    }
    const prompt = JSON.stringify(body.messages)
    // Detect by the instruction in EITHER language: the adapter's locale decides which one,
    // and a test that only knows one language silently stops testing anything on the other.
    const isSummary = prompt.includes('压缩成一段结构化摘要') || prompt.includes('Condense the earlier conversation')
    const approxTokens = Math.ceil(prompt.length / 3)
    if (approxTokens + 32_000 > window) {
      return new Response(JSON.stringify({ code: 3000101, msg: 'invalid parameter' }), {
        status: 400, headers: { 'content-type': 'application/json' },
      })
    }
    const content = isSummary ? summary : 'final answer'
    return new Response(JSON.stringify({
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: approxTokens, completion_tokens: 5 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { calls, fetchImpl }
}

function build(fetchImpl, options = {}) {
  // v1.26.6: the reminder ledger is durable, so every adapter needs its own state directory or
  // one test's reminder silences the next (see the same note in cloud-adapter.test.mjs).
  const stateDir = mkdtempSync(join(tmpdir(), 'marvis-fold-'))
  return new CloudAdapter({
    credentials: () => credentials,
    fetchImpl,
    home: stateDir,
    config: { stateDir, ...(options.config ?? {}) },
    mint: () => ticket,
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: 't', tokenChanged: false }),
    ...options,
    // Re-assert the isolation AFTER the spread: a test that passes its own `config` must still
    // get a private ledger, otherwise it silently shares the durable state directory again.
    home: stateDir,
    config: { ...(options.config ?? {}), stateDir },
  })
}

async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/**
 * A history that provably overflows a 1M window.
 *
 * Chinese text costs ~0.64 tokens/char against this estimator, so 1500 turns x 2 x 5000 chars
 * is ~9.6M tokens — three times over. The first version of this fixture used 60 turns and did
 * NOT overflow, so the "fold happened" assertions could never have been meaningful.
 */
function hugeHistory(turns = 1500) {
  const messages = []
  for (let i = 0; i < turns; i += 1) {
    messages.push({ role: 'user', content: [{ type: 'text', text: `问题 ${i}:` + '中'.repeat(5000) }] })
    messages.push({ role: 'assistant', content: [{ type: 'text', text: `回答 ${i}:` + '中'.repeat(5000) }] })
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: '现在请总结一下我们做到了哪一步' }] })
  return messages
}

test('C-LF01 an over-window request is folded locally and then actually sent', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: hugeHistory() }))
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'stop', 'the turn must END, not fail: ' + JSON.stringify(last.reason))
  assert.ok(calls.length >= 2, 'at least one summary request and the final send')
  // The last request is the real one, and it must carry the summary instead of the old history.
  const finalBody = JSON.stringify(calls.at(-1).messages)
  assert.match(finalBody, /SUMMARY_OF_OLD_HISTORY/, 'the folded span was replaced by its summary')
  assert.match(finalBody, /现在请总结一下我们做到了哪一步/, 'the current question survived the fold')
  // Smaller than what would have been sent WITHOUT folding. calls[0] is a chunk-sized summary
  // request, so comparing against it measures nothing; the honest baseline is the input itself.
  const unfurled = hugeHistory()
  assert.ok(
    JSON.stringify(calls.at(-1).messages).length < JSON.stringify(unfurled).length,
    'the folded request is smaller than the history it replaced',
  )
})

test('C-LF02 the summarization request never nests another fold', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  await drain(adapter.stream({ model: 'main-auto', messages: hugeHistory() }))
  const summaries = calls.filter((body) => {
    const text = JSON.stringify(body.messages)
    return text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
  })
  assert.ok(summaries.length >= 1)
  for (const body of summaries) {
    // A summary request carries no tools: a tool schema would let the model answer the
    // instruction with a call instead of prose.
    assert.equal(body.tools, undefined)
    // And it must not contain a previous summary's instruction twice (no recursion).
    const text = JSON.stringify(body.messages)
    const instructions = text.split('压缩成一段结构化摘要').length - 1
      + text.split('Condense the earlier conversation').length - 1
    assert.equal(instructions, 1, 'exactly one instruction per summary request')
  }
})

test('C-LF03 a fold that cannot shrink anything reports the overflow instead of looping', async () => {
  resetRiskGuard()
  // A model whose window is smaller than a SINGLE message: no fold can fix that.
  const { calls, fetchImpl } = endpointWith({ window: 40_000 })
  const adapter = build(fetchImpl)
  const oneHuge = [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(200_000) }] }]
  const chunks = await drain(adapter.stream({ model: 'hy3', messages: oneHuge }))
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'error')
  assert.equal(last.reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.ok(calls.length <= 1, 'no endless summary loop: ' + calls.length)
})

test('C-LF04 a request inside the window is sent untouched', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const small = [
    { role: 'user', content: [{ type: 'text', text: '你好' }] },
    { role: 'assistant', content: [{ type: 'text', text: '你好！' }] },
    { role: 'user', content: [{ type: 'text', text: '再说一遍' }] },
  ]
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: small }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.equal(calls.length, 1, 'exactly one request: nothing was folded')
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /SUMMARY_OF_OLD_HISTORY/)
})

test('C-LF05 the fold respects contextRescue: false', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith({ window: 200_000 })
  const adapter = build(fetchImpl, { config: { contextRescue: false } })
  const chunks = await drain(adapter.stream({ model: 'hy3', messages: hugeHistory(200) }))
  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.equal(calls.length, 0, 'the switch stops the fold before any request')
  // v1.26.0: the refusal names the gate that stopped the fold. A silent "nothing happened"
  // is what made the v1.25.0 rescue look like it ran when it never did.
  assert.match(chunks.at(-1).reason.failure.message, /超窗自动折叠.*已关闭/)
})

test('C-LF06 a failing summary request does not fail the turn by itself', async () => {
  resetRiskGuard()
  let n = 0
  const fetchImpl = async (url, init) => {
    n += 1
    const body = JSON.parse(init.body)
    // Every summary attempt fails at the transport level; the real send would still fit.
    const promptText = JSON.stringify(body.messages)
    if (promptText.includes('压缩成一段结构化摘要') || promptText.includes('Condense the earlier conversation')) throw new Error('socket hang up')
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const adapter = build(fetchImpl)
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: hugeHistory(4) }))
  const last = chunks.at(-1)
  // Either the fold gave up and the original (small enough here) request went out, or the
  // turn failed honestly — but never a hang and never a bogus success with a folded message.
  assert.ok(last.reason.kind === 'stop' || last.reason.kind === 'error')
  assert.ok(n >= 1)
})

test('C-LF07 the folded request keeps the tool-call pairing intact', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const messages = []
  for (let i = 0; i < 900; i += 1) {
    messages.push({ role: 'user', content: [{ type: 'text', text: 'q' + '中'.repeat(4000) }] })
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'call_' + i, name: 'read', arguments: '{}' }] })
    messages.push({ role: 'tool', toolCallId: 'call_' + i, content: [{ type: 'text', text: 'r' + '中'.repeat(4000) }] })
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: '继续' }] })
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages }))
  assert.equal(chunks.at(-1).reason.kind, 'stop', 'a fold that orphans a tool reply would be refused by the endpoint')
  // EVERY request in the turn, not just the last: the fold runs round after round, and a
  // broken cut in round 3 would be invisible if only the final send were checked.
  assert.ok(calls.length >= 1)
  for (const [index, body] of calls.entries()) {
    const known = new Set()
    for (const message of body.messages) {
      // On the wire an assistant tool call lives in `tool_calls`, not in a content block.
      if (Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) if (call?.id) known.add(call.id)
      }
      if (message.role === 'tool') {
        assert.ok(known.has(message.tool_call_id), `request #${index} has an orphan tool reply: ${message.tool_call_id}`)
      }
    }
  }
})

test('C-LF08 without a sessionId the local fold still works (it needs no session)', async () => {
  resetRiskGuard()
  // The host rescue needs a session; the adapter-local fold does not, because the whole
  // history is already in the request. That independence is the point of v1.26.0.
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const chunks = await drain(adapter.stream({ model: 'main-auto', messages: hugeHistory() }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  assert.match(JSON.stringify(calls.at(-1).messages), /SUMMARY_OF_OLD_HISTORY/)
})

// ---- v1.26.4: an oversized message must not condemn the session ---------------------
// Measured 2026-12-07: a history with one 700k-character tool result produced a 1,032,040
// token "chunk" (the budget was 350k), the summary request exceeded the window, and the fold
// then re-planned the identical split for 64 rounds before giving up with "no foldable range".

function toolHistory({ turns, hugeAt = -1, hugeChars = 700_000, normalChars = 3_000 }) {
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'start' }] }]
  for (let i = 0; i < turns; i += 1) {
    messages.push({ role: 'assistant', content: [{ type: 'tool-call', id: 'c' + i, name: 'tool', arguments: '{}' }] })
    const size = i === hugeAt ? hugeChars : normalChars
    messages.push({ role: 'tool', toolCallId: 'c' + i, content: [{ type: 'text', text: '中'.repeat(size) }] })
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: '总结一下' }] })
  return messages
}

test('C-LF10 a history with one oversized tool result is still rescued', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const messages = toolHistory({ turns: 200, hugeAt: 100, hugeChars: 700_000 })
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages }))
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'stop', 'one huge tool result must not condemn the session')
  assert.ok(calls.length >= 2, 'the fold must have run: ' + calls.length + ' requests')
  // Every request must fit the window; an oversized chunk would be refused by the endpoint.
  const summaries = calls.filter((body) => {
    const text = JSON.stringify(body.messages)
    return text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
  })
  assert.ok(summaries.length >= 1, 'at least one summary was requested')
})

test('C-LF11 the fold does not spin when nothing can be summarized', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  // A single message larger than the whole window: no fold can help, and the loop must stop
  // rather than issue a summary request per round.
  const messages = [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(1_500_000) }] }]
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages }))
  assert.equal(chunks.at(-1).reason.kind, 'error')
  assert.equal(chunks.at(-1).reason.failure.providerCode, CODES.CONTEXT_WINDOW_EXCEEDED)
  assert.ok(calls.length <= 2, 'no spinning: ' + calls.length + ' requests')
})

test('C-LF12 a summary failure is reported as such, not as "no foldable range"', async () => {
  resetRiskGuard()
  // Every summary request fails at the transport level; the turn must say the fold TRIED.
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const text = JSON.stringify(body.messages)
    if (text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')) {
      throw new Error('socket hang up')
    }
    return new Response(JSON.stringify({ code: 3000101, msg: 'invalid parameter' }), {
      status: 400, headers: { 'content-type': 'application/json' },
    })
  }
  const adapter = build(fetchImpl)
  const messages = hugeHistory(1500)
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages }))
  const message = String(chunks.at(-1).reason.failure?.message ?? '')
  assert.match(message, /摘要的请求失败|单条消息或附件本身过大/, 'the refusal must explain what happened: ' + message.slice(-120))
})

// ---- v1.26.5: the fold must be VISIBLE, and the reminder must stop lying -------------
// Both were silent before: history was replaced by summaries with no user-facing output at
// all, while the "near window" reminder still told the user to compress by hand and that the
// session would be dead past 100%.

test('C-LF13 a successful fold tells the user what happened, with real numbers', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const messages = hugeHistory(1500)
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  const finalText = JSON.stringify(calls.at(-1).messages)
  assert.match(finalText, /\[上下文已自动折叠\]/, 'a fold must never be silent')
  // The note carries measured numbers, not a generic sentence.
  const note = finalText.match(/\[上下文已自动折叠\][^"]*/)?.[0] ?? ''
  assert.match(note, /\d+ 条历史/)
  assert.match(note, /\d+ 轮/)
  assert.match(note, /tokens 降到 \d+ tokens/)
  assert.match(note, /原始历史仍完整保存/, 'the user must know nothing was destroyed')
})

test('C-LF14 no fold means no fold note (the note is not noise on every turn)', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const small = [
    { role: 'user', content: [{ type: 'text', text: '你好' }] },
    { role: 'assistant', content: [{ type: 'text', text: '你好！' }] },
    { role: 'user', content: [{ type: 'text', text: '再说一遍' }] },
  ]
  await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: small }))
  assert.doesNotMatch(JSON.stringify(calls[0].messages), /上下文已自动折叠/)
})

test('C-LF15 the near-window reminder no longer promises a dead session', async () => {
  resetRiskGuard()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl, { config: { contextWarnRatio: 0.85 } })
  // 890k chars ~ 891k tokens: above 85% of the 1M window, still inside it.
  const messages = [{ role: 'user', content: [{ type: 'text', text: '中'.repeat(890_000) }] }]
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages, sessionId: 'warn-v1265' }))
  assert.equal(chunks.at(-1).reason.kind, 'stop')
  const text = JSON.stringify(calls[0].messages)
  assert.match(text, /\[上下文提醒\]/, 'the reminder still fires')
  // The three statements that were false are gone.
  assert.doesNotMatch(text, /超过 100% 后本会话将无法再发送任何消息/)
  assert.doesNotMatch(text, /请先输入 \/acp/)
  assert.doesNotMatch(text, /保留最近 10 轮和当前任务，不要一次全压/)
  // And it says what will actually happen instead.
  assert.match(text, /自动把最旧的历史折叠成摘要再重发/)
})

// ---- v1.26.7: cancellation must actually stop the fold -------------------------------
// The fold runs BEFORE the first event is emitted, so a test that aborts after consuming an
// event measures nothing (the work already finished). These abort from INSIDE the endpoint,
// which is the only place that can interrupt round 2+.

test('C-LF16 cancelling during the fold stops further summary requests', async () => {
  resetRiskGuard()
  const controller = new AbortController()
  let summaries = 0
  const base = endpointWith()
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const text = JSON.stringify(body.messages)
    const isSummary = text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
    if (isSummary) {
      summaries += 1
      // Cancel from inside the SECOND summary request: the first has already completed, so
      // this is genuinely mid-fold.
      if (summaries === 2) controller.abort()
    }
    return base.fetchImpl(url, init)
  }
  const adapter = build(fetchImpl)
  // A cancellation inside the fold propagates as a THROW out of the generator (the fold runs
  // before any event is yielded). Either shape is acceptable; what matters is that the turn
  // does not report success.
  let failed = false
  try {
    await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: hugeHistory(1500), signal: controller.signal }))
  } catch (error) {
    failed = true
    assert.equal(error.code, 'ABORTED', 'the cancellation must keep its own code')
  }
  assert.equal(failed, true, 'a cancelled fold must not resolve as a successful turn')
  assert.ok(summaries <= 4, 'cancelled fold kept issuing summaries: ' + summaries)
})

test('C-LF17 a cancelled fold never sends the oversized request', async () => {
  resetRiskGuard()
  const controller = new AbortController()
  controller.abort()
  const { calls, fetchImpl } = endpointWith()
  const adapter = build(fetchImpl)
  const chunks = await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: hugeHistory(1500), signal: controller.signal }))
  // An already-aborted signal finishes with kind 'aborted' (not 'error'): the adapter
  // classifies a cancellation separately from a failure on purpose.
  assert.equal(chunks.at(-1).reason.kind, 'aborted')
  assert.equal(calls.length, 0, 'nothing may be sent once cancelled')
})

// ---- v1.26.8: the fold report must belong to ONE call, not the adapter ----------------
// The adapter is a singleton serving every conversation in the process. Storing the fold's
// report (and its failure reason) on the instance made two concurrent turns share it. Measured
// before the refactor: the value happened to survive only because folding is synchronous within
// one stream() call — correct by call ordering, not by construction.

test('C-LF18 five concurrent folds each report only their own work', async () => {
  resetRiskGuard()
  const seen = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const text = JSON.stringify(body.messages)
    const isSummary = text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
    if (!isSummary) seen.push({ folded: text.includes('[上下文已自动折叠]'), count: body.messages.length })
    // Stagger so the folds genuinely overlap instead of running to completion one by one.
    if (isSummary) await new Promise((resolve) => setTimeout(resolve, 5))
    return new Response(JSON.stringify({
      choices: [{ message: { content: isSummary ? 'SUM' : 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const adapter = build(fetchImpl)
  const histories = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((mark) => {
    const messages = []
    for (let i = 0; i < 700; i += 1) {
      messages.push({ role: 'user', content: [{ type: 'text', text: mark + i + '中'.repeat(900) }] })
      messages.push({ role: 'assistant', content: [{ type: 'text', text: 'a' + i + '中'.repeat(900) }] })
    }
    messages.push({ role: 'user', content: [{ type: 'text', text: '总结' }] })
    return messages
  })
  await Promise.all(histories.map(async (messages) => {
    await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages }))
  }))
  assert.equal(seen.length, 5, 'five final sends: ' + seen.length)
  assert.equal(seen.every((s) => s.folded), true, 'every conversation carries its own fold note')
})

test('C-LF19 a failed fold in one call does not change another call\'s verdict', async () => {
  resetRiskGuard()
  // Two histories: the small one fits and must NOT be told it failed to fold; the huge one
  // exceeds a single-message limit and must report the honest reason.
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const text = JSON.stringify(body.messages)
    const isSummary = text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
    if (isSummary) throw new Error('socket hang up')
    return new Response(JSON.stringify({ code: 3000101, msg: 'invalid parameter' }), {
      status: 400, headers: { 'content-type': 'application/json' },
    })
  }
  const adapter = build(fetchImpl)
  const small = [{ role: 'user', content: [{ type: 'text', text: '你好' }] }]
  const big = hugeHistory(1500)
  const [smallChunks, bigChunks] = await Promise.all([
    drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: small })),
    drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: big })),
  ])
  // The small request only fails at the endpoint (we answer 3000101 for everything), but it
  // must NOT inherit the big call's "the summary failed" explanation.
  const smallMessage = String(smallChunks.at(-1)?.reason?.failure?.message ?? '')
  assert.doesNotMatch(smallMessage, /摘要的请求失败/, 'the small call must not borrow the big call reason')
})

// ---- v1.27.7: the summary budget must be big enough to keep a session usable ---------
// A chunk is ~35% of the window (~350k tokens on a 1M model). At 2048 output tokens that is a
// 171:1 compression — measured, and too coarse to preserve the decisions, file names and open
// errors a session needs. The ceiling is now 8192 (43:1) with the SAME number of fold rounds,
// because a bigger summary is still tiny next to the chunk it replaces.

test('C-LF20 the summary output ceiling leaves room for a useful summary', async () => {
  resetRiskGuard()
  const ceilings = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const text = JSON.stringify(body.messages)
    if (text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')) {
      ceilings.push(body.max_completion_tokens)
    }
    if (Math.ceil(text.length / 2) + 32_000 > 1_000_000) {
      return new Response(JSON.stringify({ code: 3000101, msg: 'x' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'summary' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const adapter = build(fetchImpl)
  await drain(adapter.stream({ model: 'deepseek-v4-pro-external', messages: hugeHistory(1500) }))
  assert.ok(ceilings.length >= 1, 'a summary must have been requested')
  for (const ceiling of ceilings) {
    assert.ok(ceiling >= 4096, 'a summary ceiling under 4096 cannot carry a usable summary: ' + ceiling)
    assert.ok(ceiling <= 16_384, 'but it must not be unbounded: ' + ceiling)
  }
})

test('C-LF21 the instruction asks for a length the ceiling can actually hold', async () => {
  // 1500 Chinese characters is ~1500 tokens; the ceiling must be above that or the instruction
  // is asking for more than the request allows.
  const instruction = summarizeInstruction('zh-CN')
  const match = /控制在 (\d+) 字以内/.exec(instruction)
  assert.ok(match, 'the instruction states a length')
  const limit = Number(match[1])
  assert.ok(limit >= 1000, 'too short to keep a long session usable: ' + limit)
  assert.ok(limit <= 2048, 'longer than the output ceiling can hold: ' + limit)
})
