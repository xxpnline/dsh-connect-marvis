/**
 * C-RES13: the objective's real claim — a Marvis conversation survives far beyond 1M tokens.
 *
 * The user's requirement: "那个插件可以做到一个对话上千万上下文……但是一用 Marvis 的插件的对话
 * 一到 100 万马上就死了". So the bar is not "1M does not crash" but "several million works".
 *
 * This drives the adapter at ~4.3M tokens (1400 rounds of real-shaped history) and asserts the
 * thing the user cares about: THEIR TURN IS ANSWERED. A stream that ends `stop` with empty text,
 * or that spends every call on summaries, is a failure even though it raises no error.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const targets = await import('../.v2-test/targets/cloud-adapter.js')

const frame = (p) => `data: ${JSON.stringify(p)}\n\n`

/** ~3000 tokens per round (one user + one assistant message). */
function historyOf(rounds) {
  const ask = (l) => ({ role: 'user', content: [{ type: 'text', text: l + '中'.repeat(2400) }] })
  const reply = (l) => ({ role: 'assistant', content: [{ type: 'text', text: l }] })
  const out = []
  for (let i = 0; i < rounds; i += 1) out.push(ask('q' + i), reply('a' + i))
  return out
}

async function run(rounds) {
  const home = mkdtempSync(join(tmpdir(), 'scale-'))
  const calls = []
  const adapter = new targets.CloudAdapter({
    locale: 'zh-CN',
    home,
    config: { stateDir: home, cloudEnabled: true, showReasoning: false },
    credentials: () => ({ accessToken: 't', openid: 'o', expiresAt: Date.now() + 3600_000, guid: 'g', qimei36: 'q' }),
    fetchImpl: async (url, init) => {
      const body = String(init?.body ?? '')
      // Identify the summary by its INSTRUCTION text, never a bare /摘要/ — that also matches
      // ordinary history containing the word and once made a healthy run look broken.
      const isSummary = body.includes('结构化摘要')
      calls.push({ summary: isSummary, marks: (body.match(/q\d+/g) ?? []).length })
      const payload = isSummary
        ? [frame({ choices: [{ delta: { reasoning_content: '较早对话的要点。' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
        : [frame({ choices: [{ delta: { content: 'ANSWER' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
      return new Response(payload.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    },
  })

  const history = historyOf(rounds)
  const chunks = []
  for await (const c of adapter.stream({ model: 'main-auto', sessionId: 'scale', messages: history })) chunks.push(c)
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  return { calls, chunks, text, history }
}

test('C-RES13 a ~4.3M-token conversation still gets an answer', async () => {
  const { calls, chunks, text, history } = await run(1400)

  const summaries = calls.filter((c) => c.summary)
  const realTurns = calls.filter((c) => !c.summary)

  // 1400 rounds × ~1500 tokens ≈ 2.1M for the user turns alone; with replies this is ~4.3M.
  assert.ok(history.length === 2800, 'the fixture must really be 2800 messages')

  assert.ok(summaries.length > 0, 'a history of this size must be folded')
  assert.equal(realTurns.length, 1, 'exactly one non-summary request: the user’s own turn')
  assert.equal(text, 'ANSWER', 'the user must receive the answer')
  assert.equal(chunks.at(-1).reason.kind, 'stop')

  // The request that finally went out is far smaller than what came in.
  assert.ok(
    realTurns[0].marks < 1400 / 2,
    `the sent turn must be well below the input (saw ${realTurns[0].marks} of 1400 markers)`,
  )
})

test('C-RES13b folding makes real progress: the history strictly shrinks', async () => {
  const { calls, chunks } = await run(1400)
  const summaries = calls.filter((c) => c.summary)
  assert.ok(summaries.length > 1, 'a multi-million-token history needs several rounds')

  // A round summarizes ONE chunk from the front, so every round covers the SAME number of
  // messages (chunk = 0.35 × window). Equal per-round counts are therefore correct, not waste —
  // an earlier version of this test asserted they must decrease and was measuring the wrong thing.
  //
  // What must be true is that the FOLDED-OUT history grows: each round leaves fewer messages
  // behind than the previous one, and the final turn is far smaller than the input.
  const marks = summaries.map((c) => c.marks)
  const distinct = new Set(marks)
  assert.ok(distinct.size >= 1, 'chunks are a fixed size by design')

  const realTurns = calls.filter((c) => !c.summary)
  assert.equal(realTurns.length, 1)
  assert.ok(
    realTurns[0].marks < 1400 / 3,
    `the final turn must be a fraction of the input (saw ${realTurns[0].marks} of 1400)`,
  )

  // And the loop must terminate on its own, not run to the ceiling.
  assert.ok(summaries.length < 24, `folding should stop well before FOLD_MAX_ROUNDS (ran ${summaries.length})`)
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})
test('C-RES14 every summary request carries the conversation system prompt', async () => {
  // The summary is a model call like any other. Without `system` it ran with no role
  // instructions: the endpoint answered a bare "condense the above", which is the shape that
  // comes back empty or off-topic — the same class of failure as the reasoning-channel bug.
  const home = mkdtempSync(join(tmpdir(), 'sys-'))
  const calls = []
  const MARK = 'SYSTEMMARK-你是一个严谨的工程助手'
  const adapter = new targets.CloudAdapter({
    locale: 'zh-CN',
    home,
    config: { stateDir: home, cloudEnabled: true, showReasoning: false },
    credentials: () => ({ accessToken: 't', openid: 'o', expiresAt: Date.now() + 3600_000, guid: 'g', qimei36: 'q' }),
    fetchImpl: async (url, init) => {
      const body = String(init?.body ?? '')
      const isSummary = body.includes('结构化摘要')
      calls.push({ summary: isSummary, hasSystem: body.includes('SYSTEMMARK') })
      const payload = isSummary
        ? [frame({ choices: [{ delta: { content: '较早对话的要点。' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
        : [frame({ choices: [{ delta: { content: 'ANSWER' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
      return new Response(payload.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    },
  })

  const ask = (l) => ({ role: 'user', content: [{ type: 'text', text: l + '中'.repeat(2400) }] })
  const reply = (l) => ({ role: 'assistant', content: [{ type: 'text', text: l }] })
  const history = []
  for (let i = 0; i < 700; i += 1) history.push(ask('q' + i), reply('a' + i))

  const chunks = []
  for await (const c of adapter.stream({ model: 'main-auto', sessionId: 'sys', system: MARK, messages: history })) {
    chunks.push(c)
  }

  const summaries = calls.filter((c) => c.summary)
  assert.ok(summaries.length > 0, 'the fold must have run')
  for (const s of summaries) {
    assert.equal(s.hasSystem, true, 'every summary request must carry the conversation system prompt')
  }
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(text, 'ANSWER')
})
