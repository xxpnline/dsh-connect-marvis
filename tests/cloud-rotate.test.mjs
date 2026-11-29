/**
 * C-ROT01..C-ROT14: the cloud adapter's pre-flight account switch (v1.16).
 *
 * The invariant under test is: **a switch may only happen before the first byte of the
 * answer**. The request that opens a turn is the last safe place to change accounts — once a
 * `text-delta` has reached the caller, the user has already read text, and retrying the same
 * turn on another account would duplicate or contradict it. So the adapter may rotate only
 * for the opening POST, and any later failure is reported as-is.
 *
 * The switch itself is deliberately narrow: only an account-level refusal (auth, quota,
 * rate limit, cooldown) is worth another account; a request-level refusal (bad parameter,
 * context window) would be refused identically everywhere, so rotating would only cost the
 * user a second round trip. `rotate` names the next account, `tried` keeps a burned openid
 * from being picked twice, and `maxSwitchesPerCall` bounds the walk so a pool of broken
 * accounts cannot turn one turn into an unbounded retry loop.
 *
 * Everything here runs through an injected `fetchImpl` and an injected `mint`, so no socket
 * and no beacon addon is touched. `maxSwitchesPerCall` is read from the normalised config
 * (`options.config`), which is the shape `src/index.ts` passes to the real adapter.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CloudAdapter } from '../.v2-test/targets/cloud-adapter.js'
import { CODES } from '../.v2-test/targets/errors.js'

/** One queue target and one model are enough to reach every branch of the request loop. */
const PROMPT = { model: 'main-auto', messages: [{ role: 'user', content: 'hi' }] }

/** A ticket shaped like the one the beacon addon mints; the fake fetch never validates it. */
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

/** A vault credential. Tokens are derived from the openid so a header identifies its account. */
function account(openid, overrides = {}) {
  return {
    accessToken: `tok-${openid}`,
    openid,
    guid: `guid-${openid}`,
    qimei36: `qimei-${openid}`,
    loginType: 'WX',
    refreshToken: '',
    expiresAt: 0,
    savedAt: 0,
    nickname: openid,
    source: 'direct',
    cookieDb: '',
    ...overrides,
  }
}

/** A normal, non-streaming answer: `application/json` keeps the whole-answer path. */
function jsonOk(text = 'answer') {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}

/** An endpoint refusal: the body code is what `classifyCloudError` keys off. */
function httpError(status, code, msg) {
  return new Response(JSON.stringify({ code, msg }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * An SSE answer that emits one text delta and then dies, which is the only way to reach the
 * "output already exists" branch: the failure happens after the first byte.
 */
function streamThatDiesAfter(text) {
  const encoder = new TextEncoder()
  let sent = false
  const body = new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\n`))
        return
      }
      controller.error(new Error('socket died mid-answer'))
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

/**
 * Build an adapter plus the log of requests its fake fetch received.
 *
 * The log records the two headers that identify the account, because the whole point of a
 * switch is that the *next* request carries the replacement credential.
 */
function makeAdapter({ responses, rotate, onSwitch, config, home, credentials } = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({
      url,
      method: init.method,
      token: init.headers['Ual-Access-Access-Token'],
      openid: init.headers['Ual-Access-Openid'],
      body: JSON.parse(init.body),
    })
    const next = responses.shift()
    assert.ok(next, `the fake fetch was called ${calls.length} times but the test only queued ${calls.length - 1} response(s)`)
    if (next instanceof Error) throw next
    return next
  }
  const adapter = new CloudAdapter({
    credentials: credentials ?? (() => account('A')),
    fetchImpl,
    // Never touch the real beacon addon.
    mint: () => ticket,
    // Never touch the real renewal endpoint. `expiresAt: 0` means renewal is not due anyway.
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: '', tokenChanged: false }),
    ...(rotate ? { rotate } : {}),
    ...(onSwitch ? { onSwitch } : {}),
    ...(config ? { config } : {}),
    ...(home ? { home } : {}),
  })
  return { adapter, calls }
}

/** A private home so the usage ledger never lands in the developer's real state dir. */
function tempHome(t) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-rotate-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

/** The config slice the rotation tests need: budget gate off, switch bound explicit. */
function rotationConfig(maxSwitchesPerCall) {
  return { budgetEnabled: false, maxSwitchesPerCall }
}

/** Collect the whole generator, exactly as DSH's stream consumer would. */
async function drain(gen) {
  const out = []
  for await (const chunk of gen) out.push(chunk)
  return out
}

/** The one chunk a test cares about when a call is expected to fail. */
function finishOf(chunks) {
  const finish = chunks.at(-1)
  assert.equal(finish?.type, 'finish', 'the stream must always end with a finish chunk')
  return finish
}

test('C-ROT01 a first request that succeeds never switches account', async () => {
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [jsonOk('hello')],
    rotate: () => {
      rotations += 1
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(calls.length, 1, 'a first request that succeeds must not be retried on another account')
  assert.equal(rotations, 0, 'rotate must never be consulted when nothing failed')
  assert.equal(finishOf(chunks).reason.kind, 'stop', 'a healthy turn must finish normally, not as an error')
})

test('C-ROT02 an auth refusal on the opening request is retried on the next account', async () => {
  const seen = []
  const { adapter, calls } = makeAdapter({
    responses: [httpError(401, 4100403, 'expired token'), jsonOk('from B')],
    rotate: (failed, error, tried) => {
      seen.push({ failed, error, tried })
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(calls.length, 2, 'an auth refusal must be retried once on the replacement account')
  assert.equal(calls[0].token, 'tok-A', 'the first request must use the vault account')
  assert.equal(calls[1].token, 'tok-B', "the retry must carry the replacement account's access token")
  assert.equal(calls[1].openid, 'B', "the retry must carry the replacement account's openid header")
  assert.equal(seen.length, 1, 'rotate must be consulted exactly once for one refusal')
  assert.equal(seen[0].failed.openid, 'A', 'rotate must be told which account failed')
  assert.equal(seen[0].error.code, CODES.AUTH, 'rotate must receive the classified Marvis error, not a raw Response')
  assert.deepEqual(seen[0].tried, ['A'], 'rotate must be told which openids this call has already burned')
  assert.equal(finishOf(chunks).reason.kind, 'stop', 'the turn must succeed on the replacement account')
})

test('C-ROT03 HTTP 402 is a QUOTA refusal and hands the turn to an account with credits', async () => {
  const seen = []
  const { adapter, calls } = makeAdapter({
    responses: [httpError(402, 4100402, 'no credits left'), jsonOk('from B')],
    rotate: (failed, error, tried) => {
      seen.push({ failed, error, tried })
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(seen.length, 1, 'an account that ran out of credits must hand the turn over instead of failing it')
  assert.equal(seen[0].error.code, CODES.QUOTA, 'HTTP 402 must classify as CODES.QUOTA, not fall through to a generic status code')
  assert.equal(calls.length, 2, 'the turn must be retried against the second account')
  assert.equal(calls[1].token, 'tok-B', 'the retry must use the second account, not the spent one')
  assert.equal(finishOf(chunks).reason.kind, 'stop', 'the user must get an answer instead of a quota failure')
})

test('C-ROT04 a rate-limited (429) opening request switches account', async () => {
  const seen = []
  const { adapter, calls } = makeAdapter({
    responses: [httpError(429, 0, 'slow down'), jsonOk('from B')],
    rotate: (failed, error) => {
      seen.push({ failed, error })
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(seen.length, 1, 'a 429 must trigger a switch rather than immediately failing the turn')
  assert.equal(seen[0].error.code, CODES.RATE_LIMITED, 'HTTP 429 must classify as CODES.RATE_LIMITED')
  assert.equal(calls.length, 2, 'the request must be retried once on the next account')
  assert.equal(calls[1].token, 'tok-B', 'the retried request must carry the second account')
  assert.equal(finishOf(chunks).reason.kind, 'stop', 'a switch after a 429 must let the turn finish')
})

test('C-ROT05 a request-level configuration failure is reported, never switched', async () => {
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [httpError(400, 4130001, 'bad param')],
    rotate: () => {
      rotations += 1
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  assert.equal(calls.length, 1, 'another account cannot fix a malformed request, so there must be no retry')
  assert.equal(rotations, 0, 'rotate must not be consulted for a non-switchable code')
  assert.equal(finish.reason.kind, 'error', 'the refusal must be reported to the caller')
  assert.equal(finish.reason.failure.code, CODES.CONFIG, 'a 4130001 body code must surface as MARVIS_CONFIG')
  assert.equal(finish.reason.failure.providerCode, CODES.CONFIG, 'the raw provider code must be preserved for diagnostics')
  assert.equal(finish.reason.failure.status, 400, 'the HTTP status must be preserved on the failure')
})

test('C-ROT06 a context-window refusal is not an account problem and must not switch', async () => {
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [httpError(400, 3000100, 'input too long'), httpError(400, 3000100, 'input too long')],
    rotate: () => {
      rotations += 1
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  // The transport may halve the output ceiling and retry on the SAME account (cloud-client's
  // 3000100 fallback). What matters here is that no *account* switch happens.
  assert.equal(rotations, 0, 'a context-window refusal must never rotate: every account has the same window')
  assert.ok(
    calls.every((call) => call.token === 'tok-A'),
    'every attempt must stay on the original account, including the transport-level ceiling retry',
  )
  assert.equal(finish.reason.kind, 'error', 'the refusal must be reported rather than silently absorbed')
  assert.equal(finish.reason.failure.code, CODES.CONTEXT_WINDOW_EXCEEDED, '3000100 must surface as its own code')
})

test('C-ROT07 without a rotate hook the original refusal is reported', async () => {
  const { adapter, calls } = makeAdapter({ responses: [httpError(401, 4100403, 'expired token')] })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  assert.equal(calls.length, 1, 'a cloud-only harness with no pool has nobody to switch to, so it must not retry')
  assert.equal(finish.reason.kind, 'error', 'the refusal must be reported to the caller')
  assert.equal(finish.reason.failure.code, CODES.AUTH, 'the original auth error must survive unchanged')
  assert.match(finish.reason.failure.message, /4100403: expired token/, 'the endpoint detail must be preserved in the message')
})

test('C-ROT08 rotate returning null reports the original error, not an empty-pool error', async () => {
  const seen = []
  const { adapter, calls } = makeAdapter({
    responses: [httpError(401, 4100403, 'expired token')],
    rotate: (failed, error, tried) => {
      seen.push({ failed, error, tried })
      return null
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  assert.equal(seen.length, 1, 'rotate must be given the chance to hand over before the turn is failed')
  assert.equal(calls.length, 1, 'a null rotation means "nobody left", so the request must not be repeated')
  assert.equal(finish.reason.failure.code, CODES.AUTH, 'null means give up, so the ORIGINAL auth error must be reported')
  assert.notEqual(finish.reason.failure.code, CODES.NO_ACCOUNT, 'a null rotation is not a broken pool and must not be reported as one')
  assert.match(finish.reason.failure.message, /4100403: expired token/, 'the original detail must survive a null rotation')
})

test('C-ROT09 maxSwitchesPerCall 0 disables switching entirely', async (t) => {
  const home = tempHome(t)
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [httpError(401, 4100403, 'expired token'), jsonOk('from B')],
    rotate: () => {
      rotations += 1
      return account('B')
    },
    config: rotationConfig(0),
    home,
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(calls.length, 1, 'a zero switch budget must leave the refused request as the only request')
  assert.equal(rotations, 0, 'a zero switch budget must not even consult rotate')
  assert.equal(finishOf(chunks).reason.failure.code, CODES.AUTH, 'the original auth failure must be reported when switching is disabled')
})

test('C-ROT10 maxSwitchesPerCall 1 performs exactly one switch, then reports the second failure', async (t) => {
  const home = tempHome(t)
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [
      httpError(401, 4100403, 'first account refused'),
      httpError(401, 4100403, 'second account refused'),
      jsonOk('from C'),
    ],
    rotate: () => {
      rotations += 1
      return account('B')
    },
    config: rotationConfig(1),
    home,
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  assert.equal(calls.length, 2, 'a budget of one switch means exactly two requests, never three')
  assert.deepEqual(calls.map((call) => call.token), ['tok-A', 'tok-B'], 'the one switch must move from A to B and stop there')
  assert.equal(rotations, 1, 'the budget must be consumed by the single switch')
  assert.equal(finish.reason.kind, 'error', 'the second refusal must be reported instead of exhausted silently')
  assert.match(finish.reason.failure.message, /second account refused/, 'the reported error must be the LAST failure, not the first')

  // The same walk without an explicit bound must stop after the documented default of two.
  const defaults = makeAdapter({
    responses: [
      httpError(401, 4100403, 'A refused'),
      httpError(401, 4100403, 'B refused'),
      httpError(401, 4100403, 'C refused'),
      httpError(401, 4100403, 'D refused'),
    ],
    rotate: (() => {
      const pool = [account('B'), account('C'), account('D'), account('E')]
      return () => pool.shift()
    })(),
    config: { budgetEnabled: false },
    home,
  })
  const defaultChunks = await drain(defaults.adapter.stream(PROMPT))

  assert.equal(defaults.calls.length, 3, 'with no explicit bound the default of two switches must cap the walk at three requests')
  assert.equal(
    finishOf(defaultChunks).reason.failure.code,
    CODES.AUTH,
    'the last account to refuse must supply the reported error once the default budget is spent',
  )
})

test('C-ROT11 rotate returning the account that just failed cannot loop the call', async () => {
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [
      httpError(401, 4100403, 'bad account'),
      httpError(401, 4100403, 'bad account again'),
      httpError(401, 4100403, 'bad account a third time'),
      jsonOk('must never be reached'),
    ],
    rotate: () => {
      rotations += 1
      // The misbehaving pool hands back the account that just failed.
      return account('A')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)

  assert.equal(rotations, 1, 'rotate is consulted once, and its answer is then rejected by the tried guard')
  assert.equal(calls.length, 1, 'the tried guard must stop the walk before a second request leaves for the same account')
  assert.equal(finish.reason.failure.code, CODES.AUTH, 'the original auth failure must be reported once the walk is refused')
})

test('C-ROT12 onSwitch reports each successful hand-over once, with both openids', async (t) => {
  const home = tempHome(t)
  const events = []
  const next = [account('B'), account('C')]
  const { adapter, calls } = makeAdapter({
    responses: [httpError(401, 4100403, 'A expired'), httpError(429, 0, 'B throttled'), jsonOk('from C')],
    rotate: () => next.shift(),
    onSwitch: (from, to, error) => events.push({ from: from.openid, to: to.openid, code: error.code }),
    // No explicit bound: the default of two switches must be enough for this walk.
    config: { budgetEnabled: false },
    home,
  })

  const chunks = await drain(adapter.stream(PROMPT))

  assert.equal(calls.length, 3, 'the default budget of two switches must allow a two-step walk (A -> B -> C)')
  assert.equal(events.length, 2, 'onSwitch must fire exactly once per switch, never for the initial attempt')
  assert.equal(events.length, calls.length - 1, 'every request after the first must correspond to exactly one observed switch')
  assert.deepEqual(
    events,
    [
      { from: 'A', to: 'B', code: CODES.AUTH },
      { from: 'B', to: 'C', code: CODES.RATE_LIMITED },
    ],
    'each event must name the account left behind, the account taken up, and the reason it was refused',
  )
  assert.equal(finishOf(chunks).reason.kind, 'stop', 'the third account must be allowed to finish the turn')
})

test('C-ROT13 the switched-to account is scoped to one call', async () => {
  const { adapter, calls } = makeAdapter({
    responses: [httpError(401, 4100403, 'expired token'), jsonOk('from B'), jsonOk('from A')],
    rotate: () => account('B'),
  })

  const first = await drain(adapter.stream(PROMPT))
  const second = await drain(adapter.stream(PROMPT))

  assert.equal(finishOf(first).reason.kind, 'stop', 'the first call must finish on the replacement account')
  assert.equal(finishOf(second).reason.kind, 'stop', 'the second call must finish as well')
  assert.deepEqual(
    calls.map((call) => call.token),
    ['tok-A', 'tok-B', 'tok-A'],
    'the override is per-call: the next call must start from credentials() again, not from the last switch',
  )
})

test('C-ROT14 a failure after the first delta is reported, not retried on another account', async () => {
  let rotations = 0
  const { adapter, calls } = makeAdapter({
    responses: [streamThatDiesAfter('partial'), jsonOk('from B')],
    rotate: () => {
      rotations += 1
      return account('B')
    },
  })

  const chunks = await drain(adapter.stream(PROMPT))
  const finish = finishOf(chunks)
  const text = chunks.filter((chunk) => chunk.type === 'text-delta').map((chunk) => chunk.text).join('')

  assert.equal(calls.length, 1, 'switching after the user has seen text would duplicate the answer, so there must be no retry')
  assert.equal(rotations, 0, 'rotate must not be consulted once output has been emitted')
  assert.equal(text, 'partial', 'the text the user already saw must be delivered exactly once')
  assert.equal(finish.reason.kind, 'error', 'the mid-stream failure must be reported rather than hidden by a silent retry')
  assert.match(String(finish.reason.failure.message), /socket died mid-answer/, 'the underlying transport failure must be preserved')
  assert.ok(
    chunks.some((chunk) => chunk.type === 'block-end' && chunk.block?.type === 'text'),
    'the open text block must be closed before the error finish, or the stream contract is violated',
  )
})
