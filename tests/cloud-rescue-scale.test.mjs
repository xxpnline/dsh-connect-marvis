/**
 * C-RES11/12: the two defects that made a real 1.38M-token session unrecoverable.
 *
 * Both were found from a real user report (session-cad48fa4), not from tests:
 *
 *   11 — The summary request re-entered the rescue loop. `#summarize` issues its own model call
 *        through `stream()`, and without a guard that call ran the pre-fold loop again, folded
 *        again, and issued ANOTHER summary. Measured on the real history: 5 HTTP calls, all
 *        summaries, and the user's own turn never went out. The stream still ended with
 *        `finish: stop` and empty text — the "处理失败" the user saw.
 *
 *   12 — The summary itself came back empty. `#summarize` collected only `text-delta`, but on a
 *        reasoning route the endpoint answers almost entirely in `reasoning_content` (measured:
 *        555,264 chars reasoning vs 52,888 text in that session), and the reasoning-delta emitter
 *        was gated behind `showReasoning`, which is off by default. So the fold worked and the
 *        summary was thrown away.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const targets = await import('../.v2-test/targets/cloud-adapter.js')

const frame = (payload) => `data: ${JSON.stringify(payload)}\n\n`
const summaryTurn = (reasoning) => [
  frame({ choices: [{ delta: { reasoning_content: reasoning }, finish_reason: null }] }),
  frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
]
const answerTurn = (text) => [
  frame({ choices: [{ delta: { content: text }, finish_reason: null }] }),
  frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
]

/** A history at the scale of the real failing session (~1.7M tokens of content). */
function bigHistory(count) {
  const row = (label) => ({ role: 'user', content: [{ type: 'text', text: label + '中'.repeat(2400) }] })
  const reply = (label) => ({ role: 'assistant', content: [{ type: 'text', text: label }] })
  const out = []
  for (let i = 0; i < count; i += 1) out.push(row('q' + i), reply('a' + i))
  return out
}

/**
 * Drive the adapter and record every request. The summary detector uses the FOLD INSTRUCTION
 * text, never a bare /摘要/ regex: that regex also matches any history containing the word,
 * which once made a healthy run look broken.
 */
async function run(history, { summaryReply }) {
  const home = mkdtempSync(join(tmpdir(), 'rescue-scale-'))
  const calls = []
  const adapter = new targets.CloudAdapter({
    locale: 'zh-CN',
    home,
    config: { stateDir: home, cloudEnabled: true, showReasoning: false },
    credentials: () => ({ accessToken: 't', openid: 'o', expiresAt: Date.now() + 3600_000, guid: 'g', qimei36: 'q' }),
    fetchImpl: async (url, init) => {
      const body = String(init?.body ?? '')
      const isSummary = body.includes('结构化摘要')
      calls.push({ summary: isSummary, qMarks: (body.match(/q\d+/g) ?? []).length })
      const payload = isSummary ? summaryReply() : answerTurn('FINAL-ANSWER')
      return new Response(payload.join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  const chunks = []
  for await (const chunk of adapter.stream({ model: 'main-auto', sessionId: 's1', messages: history })) {
    chunks.push(chunk)
  }
  return { calls, chunks }
}

test('C-RES11 a long history folds, then the real turn is sent and answered', async () => {
  const { calls, chunks } = await run(bigHistory(700), {
    summaryReply: () => summaryTurn('较早对话的要点。'),
  })

  const summaries = calls.filter((c) => c.summary)
  const realTurns = calls.filter((c) => !c.summary)

  assert.ok(summaries.length >= 1, 'a history this large must be folded')
  assert.equal(realTurns.length, 1, 'exactly one non-summary request: the user’s own turn')

  // The whole point: the answer reaches the user.
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(text, 'FINAL-ANSWER')
  assert.equal(chunks.at(-1).reason.kind, 'stop')

  // And the turn that was sent is smaller than the history it replaced.
  assert.ok(
    realTurns[0].qMarks < 700,
    `the sent turn must be folded (saw ${realTurns[0].qMarks} of 700 markers)`,
  )
})

test('C-RES12 a summary that answers only in reasoning_content still counts', async () => {
  const { calls, chunks } = await run(bigHistory(700), {
    // The real endpoint on a reasoning route: `text` stays empty, everything is reasoning.
    summaryReply: () => summaryTurn('要点：用户要修插件。'),
  })

  assert.ok(calls.some((c) => c.summary), 'the fold must have run')
  const failure = chunks.at(-1).reason.failure
  assert.ok(
    !/摘要生成失败/.test(String(failure?.message ?? '')),
    'a reasoning-only summary must never be reported as a failed summary',
  )
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})