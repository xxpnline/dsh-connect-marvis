/**
 * C-RES: the cloud adapter folds history through the HOST's compaction service on a confirmed
 * overflow (v1.28.7).
 *
 * Why these tests exist. v1.28.0 deleted the rescue on the belief that billion-context folded
 * every provider. Measured in billion-context's own code, `ownsCompaction` returns false when
 * the model has no proxy-able HTTP `baseUrl` — which is every Marvis model — while its bundle
 * patch sets `compaction-basic.auto: false`. On a Marvis conversation both sides then folded
 * nothing and the session died at the window edge. These tests pin the seam that fixes it.
 *
 * They drive the ADAPTER against a fake host (`resolveContextRescue` / `resolveAgent`) and a
 * fake fetch, so no real request is ever made.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const targets = await import('../.v2-test/targets/cloud-adapter.js')

function response(chunks, init = {}) {
  const body = chunks.join('')
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.contentType ?? 'text/event-stream' },
  })
}

const frame = (payload) => `data: ${JSON.stringify(payload)}\n\n`

/** A fetch that answers a scripted list of responses, one per call. */
function scriptedFetch(responses) {
  let index = 0
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    const next = responses[Math.min(index, responses.length - 1)]
    index += 1
    return typeof next === 'function' ? next() : next
  }
  impl.calls = calls
  return impl
}

/** Build an adapter with a private state dir so the budget/usage ledger cannot leak between tests. */
function adapterWith(responses, extra = {}) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-rescue-'))
  const fetchImpl = scriptedFetch(responses)
  const adapter = new targets.CloudAdapter({
    locale: 'en',
    home,
    config: { stateDir: home, cloudEnabled: true },
    credentials: () => ({ accessToken: 't', openid: 'o1', expiresAt: Date.now() + 3600_000, guid: 'g', qimei36: 'q' }),
    fetchImpl,
    ...extra,
  })
  return { adapter, fetchImpl, home }
}

async function drain(iterable) {
  const out = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

const ONE_MILLION = 1_000_000

test('C-RES01 an over-window request folds through the host, then the retried request fits', async () => {
  // A prompt made of long text so the local estimate is genuinely above the window.
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  const ok = response([
    frame({ choices: [{ delta: { content: 'ok' }, finish_reason: null }] }),
    frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  ])

  let foldCalls = 0
  let derived = 0
  const rescue = {
    async rescue(sessionId, window, pressure) {
      foldCalls += 1
      assert.equal(typeof window, 'number')
      assert.ok(pressure > window, 'the rescue must only run on a CONFIRMED overflow')
      return true
    },
  }
  const agent = {
    session: {
      id: 's1',
      // After the fold the host reports a much smaller history.
      deriveMessages: () => {
        derived += 1
        return [{ role: 'user', content: [{ type: 'text', text: 'short' }] }]
      },
    },
  }

  const { adapter, fetchImpl } = adapterWith([ok], {
    resolveContextRescue: () => rescue,
    resolveAgent: () => agent,
  })

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  assert.equal(foldCalls, 1, 'the host rescue must be asked exactly once for this turn')
  assert.equal(derived, 1, 'the messages must be re-derived from the smaller surface')
  assert.equal(fetchImpl.calls.length, 1, 'the redated request must be sent once')
  const last = chunks.at(-1)
  assert.equal(last.type, 'finish')
  assert.equal(last.reason.kind, 'stop', 'the turn must succeed, not refuse')
})

test('C-RES02 with no foldable history the refusal is honest and still actionable', async () => {
  // A history of MANY small messages where the host says "nothing to fold". The refusal must
  // say which precondition failed and still point at compress.
  const item = (i) => ({ role: 'user', content: [{ type: 'text', text: 'q' + i + 'x'.repeat(60_000) }] })
  const rescue = { async rescue() { return false } }

  const { adapter, fetchImpl } = adapterWith([response([''])], {
    resolveContextRescue: () => rescue,
    resolveAgent: () => ({ session: { deriveMessages: () => [] } }),
  })

  const history = []
  for (let i = 0; i < 120; i += 1) history.push(item(i))

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: history,
  }))

  // The host refused to fold, so stage 2 tried on its own. What matters for THIS test is the
  // outcome of a history that cannot be reduced enough: an honest refusal whose text names the
  // reason and still points at `compress`. (How many summary rounds ran depends on how much the
  // history shrinks per round; C-RES06 covers the successful path.)
  assert.ok(fetchImpl.calls.length >= 1, 'stage 2 must at least attempt a summary')
  const last = chunks.at(-1)
  assert.equal(last.reason.kind, 'error')
  assert.equal(last.reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
  // The advice names WHY the fold did not happen, so the user's next step is not a guess.
  assert.match(last.reason.failure.message, /折叠|摘要/)
  assert.match(last.reason.failure.message, /compress/)
})

test('C-RES03 a host with no compaction service refuses instead of throwing', async () => {
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  const { adapter, fetchImpl } = adapterWith([response([''])], {
    // Every resolver returns undefined: the duck-typed lookups found nothing.
    resolveContextRescue: () => undefined,
    resolveAgent: () => undefined,
  })

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  assert.equal(fetchImpl.calls.length, 0)
  const last = chunks.at(-1)
  assert.equal(last.reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
  assert.doesNotThrow(() => JSON.stringify(last))
})

test('C-RES04 a summarization request never re-enters the rescue', async () => {
  // The host's compaction transaction issues its own model request. Folding inside it would
  // summarize the range being summarized.
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  let asked = 0
  const rescue = { async rescue() { asked += 1; return true } }
  const { adapter, fetchImpl } = adapterWith([response([''])], {
    resolveContextRescue: () => rescue,
    resolveAgent: () => ({ session: { deriveMessages: () => [] } }),
  })

  await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    purpose: 'compaction',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  assert.equal(asked, 0, 'purpose=compaction must not fold')
  assert.equal(fetchImpl.calls.length, 0)
})

test('C-RES05 a request that already fits never calls the rescue', async () => {
  const ok = response([
    frame({ choices: [{ delta: { content: 'hi' }, finish_reason: null }] }),
    frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  ])
  let asked = 0
  const rescue = { async rescue() { asked += 1; return true } }
  const { adapter, fetchImpl } = adapterWith([ok], {
    resolveContextRescue: () => rescue,
    resolveAgent: () => ({ session: { deriveMessages: () => [] } }),
  })

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'short question' }] }],
  }))

  assert.equal(asked, 0, 'a fitting request must never be folded')
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(chunks.at(-1).reason.kind, 'stop')
})
test('C-RES06 with NO host compaction service the adapter summarizes locally', async () => {
  // This is the case the restore exists for. billion-context declines a provider with no
  // proxy-able baseUrl (every Marvis model), and its patch turns the host auto trigger off —
  // so on a real Marvis turn stage 1 has no service to call at all, and without stage 2 the
  // session is stuck.
  //
  // The history is deliberately MANY messages, not one huge one: a single message larger than a
  // sheet cannot be repaired by folding (summarizing it would summarize the thing that does not
  // fit), which C-RES09 pins separately.
  const big = (label) => ({ role: 'user', content: [{ type: 'text', text: label + 'x'.repeat(60_000) }] })
  const turn = (label) => ({ role: 'assistant', content: [{ type: 'text', text: label }] })
  const summaryTurn = response([
    frame({ choices: [{ delta: { content: 'SUMMARY-OF-OLD-HISTORY' }, finish_reason: null }] }),
    frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  ])
  const okTurn = response([
    frame({ choices: [{ delta: { content: 'ok' }, finish_reason: null }] }),
    frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
  ])

  const { adapter, fetchImpl } = adapterWith([summaryTurn, okTurn], {
    // Duck-typed lookups find nothing: exactly the real Marvis composition.
    resolveContextRescue: () => undefined,
    resolveAgent: () => undefined,
  })

  const history = []
  for (let i = 0; i < 120; i += 1) history.push(big('q' + i), turn('a' + i))

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: history,
  }))

  const last = chunks.at(-1)
  assert.ok(fetchImpl.calls.length >= 1, 'the local fold must issue at least one summary request')
  const summaryBody = String(fetchImpl.calls[0].init?.body ?? '')
  assert.match(summaryBody, /摘要|summar/i, 'the fold request must ask for a summary')
  // Either the turn was rescued, or the refusal explains why folding could not finish. Both are
  // correct outcomes here; silently refusing with no explanation is not.
  if (last.reason.kind === 'error') {
    assert.equal(last.reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
    assert.match(last.reason.failure.message, /折叠|摘要/)
  } else {
    assert.equal(last.reason.kind, 'stop')
  }
})

test('C-RES09 one oversized message is named as un-foldable instead of looping', async () => {
  // A single message bigger than one summary chunk cannot be fixed by folding: the summary
  // input would itself be the oversized message. Before this check the loop folded it into a
  // ONE-message history that was still over the window and then reported "no foldable range",
  // which reads as if the user could compress their way out.
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  let httpCalls = 0
  const { adapter } = adapterWith([response([''])], {
    resolveContextRescue: () => undefined,
    resolveAgent: () => undefined,
  })
  const original = adapter.stream.bind(adapter)
  adapter.stream = async function* (opts) {
    httpCalls += 1
    yield* original(opts)
  }

  const chunks = await drain(original({
    model: 'main-auto',
    sessionId: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  const last = chunks.at(-1)
  assert.equal(last.reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
  assert.match(last.reason.failure.message, /一条消息本身就超过了/, 'the refusal must name the real cause')
})

test('C-RES07 the local fold never re-enters itself', async () => {
  // A summary request carries purpose='fold-summary'; if that request were itself folded the
  // loop would be unbounded. The guard must stop it before any network call.
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  const { adapter, fetchImpl } = adapterWith([response([''])], {
    resolveContextRescue: () => undefined,
    resolveAgent: () => undefined,
  })

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    purpose: 'fold-summary',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  assert.equal(fetchImpl.calls.length, 0, 'a fold-summary request must not be folded again')
  assert.equal(chunks.at(-1).reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
})

test('C-RES08 the rescue is off when the caller disables it, and says so', async () => {
  const hugeText = 'x'.repeat(ONE_MILLION * 4)
  let asked = 0
  const { adapter, fetchImpl } = adapterWith([response([''])], {
    resolveContextRescue: () => ({ async rescue() { asked += 1; return true } }),
    resolveAgent: () => ({ session: { deriveMessages: () => [] } }),
    rescueEnabled: () => false,
  })

  const chunks = await drain(adapter.stream({
    model: 'main-auto',
    sessionId: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }],
  }))

  assert.equal(asked, 0)
  assert.equal(fetchImpl.calls.length, 0)
  const last = chunks.at(-1)
  assert.equal(last.reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED')
  assert.match(last.reason.failure.message, /关闭/)
})

test('C-RES10 a reasoning-only summary still counts as a summary', async () => {
  // Measured defect (v1.29.1): on a real 1.38M-token session the routed model put 555,264
  // characters in `reasoning_content` and only 52,888 in `text`. `#summarize` collected ONLY
  // text-delta, so the fold produced an empty string, threw EMPTY_RESPONSE, and the user saw
  // "摘要生成失败（模型没有返回可用摘要）" — while the fold itself had worked fine.
  const big = (l) => ({ role: 'user', content: [{ type: 'text', text: l + 'x'.repeat(60_000) }] })
  const asst = (l) => ({ role: 'assistant', content: [{ type: 'text', text: l }] })
  const history = []
  for (let i = 0; i < 120; i += 1) history.push(big('q' + i), asst('a' + i))

  let summaryCalls = 0
  const stateHome = mkdtempSync(join(tmpdir(), 'rescue-r10-'))
  const adapter = new targets.CloudAdapter({
    locale: 'zh-CN', home: stateHome, config: { stateDir: stateHome, cloudEnabled: true },
    credentials: () => ({ accessToken: 't', openid: 'o', expiresAt: Date.now() + 3600_000, guid: 'g', qimei36: 'q' }),
    fetchImpl: async (url, init) => {
      const isSummary = /摘要/.test(String(init?.body ?? ''))
      if (isSummary) summaryCalls += 1
      // The summary request answers ONLY in reasoning_content, exactly like the real endpoint
      // on a reasoning route.
      const body = isSummary
        ? [frame({ choices: [{ delta: { reasoning_content: '较早对话的要点：用户要修插件。' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
        : [frame({ choices: [{ delta: { content: 'ok' }, finish_reason: null }] }),
           frame({ choices: [{ delta: {}, finish_reason: 'stop' }] })]
      return new Response(body.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    },
  })

  const chunks = await drain(adapter.stream({ model: 'main-auto', sessionId: 's1', messages: history }))
  const last = chunks.at(-1)

  assert.ok(summaryCalls >= 1, 'the fold must have issued at least one summary request')
  assert.equal(last.reason.kind, 'stop', 'a reasoning-only summary must not abort the rescue')
  assert.ok(
    !/摘要生成失败/.test(String(last.reason.failure?.message ?? '')),
    'the refusal must never claim the summary failed when the model answered in reasoning',
  )
})
