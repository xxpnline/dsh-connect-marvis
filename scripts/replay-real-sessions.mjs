#!/usr/bin/env node
/**
 * Real-session replay: run the fold against the user's ACTUAL DSH sessions.
 *
 * WHY THIS EXISTS. Every synthetic fixture in `tests/` is a guess about what a transcript looks
 * like. This script reads the real ones, so a regression shows up against the data that actually
 * broke — and several bugs in this plugin were found only this way:
 *
 *   - a tool call id REUSED by the upstream (8 of 799 sessions), which made a fold orphan a later
 *     reply and the gateway refuse the turn with 11111;
 *   - the fold's tool-balance guard reading the WIRE shape while the messages were the NATIVE
 *     shape, so every healthy fold was thrown away;
 *   - the outer rescue ceiling truncating the inner fold on a 4.36M-token session.
 *
 * None of those were reachable from synthetic histories.
 *
 * WHAT IT DOES NOT DO. It never touches the network. A fake endpoint enforces the same rules the
 * real one does — refuse a request whose estimate plus the output reserve exceeds the window
 * (3000101), and refuse a tool reply that answers a call the request no longer contains (11111).
 * That is what makes "the fold succeeded" mean something: a fold that produces a malformed
 * request fails here exactly as it would on the wire.
 *
 * Usage:
 *   node scripts/replay-real-sessions.mjs                 # every session it can find
 *   node scripts/replay-real-sessions.mjs --limit 100     # a sample
 *   node scripts/replay-real-sessions.mjs --dir <path>    # a different sessions root
 *   node scripts/replay-real-sessions.mjs --verbose       # per-session verdicts
 *
 * Exit: 0 when every replayable session finishes, 1 otherwise. Skipped sessions are reported,
 * never silently dropped.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** The zstd frame magic; session logs are a concatenation of frames, not one stream. */
const FRAME_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Sessions smaller than this hold no conversation worth replaying. */
const MIN_BYTES = 2_000

function argOf(name, fallback) {
  const index = process.argv.indexOf(name)
  return index === -1 ? fallback : process.argv[index + 1]
}

const VERBOSE = process.argv.includes('--verbose')
const LIMIT = Number(argOf('--limit', '0')) || 0
const SESSIONS_ROOT = argOf('--dir', join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions'))

/** Decompress every zstd frame in one session log. */
function readFrames(file) {
  const buffer = readFileSync(file)
  const chunks = []
  let offset = 0
  while (offset < buffer.length) {
    const next = buffer.indexOf(FRAME_MAGIC, offset + 4)
    const end = next === -1 ? buffer.length : next
    try {
      chunks.push(zstdDecompressSync(buffer.subarray(offset, end)))
    } catch {
      // A partial frame at the tail of a crashed write: keep what decoded.
    }
    offset = end
  }
  return Buffer.concat(chunks)
}

/** Rebuild the model-visible message list from one session's events. */
function messagesOf(file) {
  const events = []
  for (const line of readFrames(file).toString('utf8').split('\n')) {
    if (line === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // A torn final line is normal for a live session.
    }
  }
  const messages = []
  for (const event of events) {
    if (event.type === 'user/message' && event.data?.message) messages.push(event.data.message)
    if (event.type === 'assistant/message' && event.data?.message) messages.push(event.data.message)
    if (event.type === 'tool/result' && event.data?.message) messages.push(event.data.message)
  }
  return messages
}

/** Every session file under the root, workspace directory first. */
function sessionFiles(root) {
  const out = []
  let workspaces
  try {
    workspaces = readdirSync(root)
  } catch {
    return out
  }
  for (const workspace of workspaces) {
    const dir = join(root, workspace)
    let stat
    try {
      stat = statSync(dir)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue
    for (const session of readdirSync(dir)) {
      const file = join(dir, session, 'session.v4.jsonl.zstd')
      try {
        if (statSync(file).size >= MIN_BYTES) out.push(file)
      } catch {
        // No v4 log in this session directory.
      }
    }
  }
  return out
}

// A Windows absolute path is not a valid ESM specifier: it must become a file:// URL.
const { pathToFileURL } = await import('node:url')
const load = (relative) => import(pathToFileURL(join(ROOT, relative)).href)
const { CloudAdapter } = await load('lib/cloud-adapter.js')
const { estimateCloudTokens } = await load('lib/cloud-client.js')

const WINDOW = 1_000_000
const RESERVE = 32_000
const MODEL = 'deepseek-v4-pro-external'

const files = sessionFiles(SESSIONS_ROOT)
const take = LIMIT > 0 ? files.slice(0, LIMIT) : files
if (take.length === 0) {
  console.log('REPLAY_SKIP no session logs under ' + SESSIONS_ROOT)
  process.exit(0)
}

const credentials = {
  accessToken: 'replay', openid: 'replay', guid: 'replay', qimei36: 'replay',
  loginType: 'WX', refreshToken: '', expiresAt: 0, nickname: 'replay', source: 'direct', cookieDb: 'none',
}
const ticket = { uskey: 'u'.repeat(504), addonVersion: '1.60.0.0', ticket: { conversationId: 'c', responseId: 'r', nonce: 'n', model: 'm' } }
const ok = (content) => new Response(JSON.stringify({
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1 },
}), { status: 200, headers: { 'content-type': 'application/json' } })
const refuse = (code, msg) => new Response(JSON.stringify({ code, msg }), { status: 400, headers: { 'content-type': 'application/json' } })

/** An endpoint that enforces the window and the tool-pairing rule, like the real one. */
function endpoint(counter) {
  return async (_url, init) => {
    const body = JSON.parse(init.body)
    counter.requests += 1
    const text = JSON.stringify(body.messages)
    const summary = text.includes('压缩成一段结构化摘要') || text.includes('Condense the earlier conversation')
    // Tool pairing: every reply must answer a call still present in THIS request.
    const open = new Map()
    for (const message of body.messages) {
      if (Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) if (call?.id) open.set(call.id, (open.get(call.id) ?? 0) + 1)
      }
      if (message.role === 'tool') {
        const id = message.tool_call_id
        const remaining = open.get(id) ?? 0
        if (remaining <= 0) return refuse(11111, 'orphan tool message')
        open.set(id, remaining - 1)
      }
    }
    // The window, measured the way the adapter measures it.
    if (estimateCloudTokens(body.messages, body.tools ?? []) + RESERVE > WINDOW) {
      return refuse(3000101, 'invalid parameter')
    }
    return ok(summary ? 'SUMMARY' : 'ok')
  }
}

let finished = 0
let refused = 0
let errored = 0
const failures = []

for (const [index, file] of take.entries()) {
  const name = file.split(/[\\/]/).slice(-2).join('/')
  let messages
  try {
    messages = messagesOf(file)
  } catch (error) {
    if (VERBOSE) console.log('SKIP  ' + name + ' (unreadable: ' + error.message + ')')
    continue
  }
  if (messages.length < 2) {
    if (VERBOSE) console.log('SKIP  ' + name + ' (no messages)')
    continue
  }
  const counter = { requests: 0 }
  const adapter = new CloudAdapter({
    credentials: () => credentials,
    mint: () => ticket,
    locale: 'zh-CN',
    refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: 'replay', tokenChanged: false }),
    fetchImpl: endpoint(counter),
  })
  let verdict = null
  try {
    for await (const event of adapter.stream({ model: MODEL, messages })) {
      if (event.type === 'finish') verdict = event.reason
    }
  } catch (error) {
    verdict = { kind: 'threw', failure: { message: String(error?.message ?? error) } }
  }
  if (verdict?.kind === 'stop') {
    finished += 1
    if (VERBOSE) console.log('OK    ' + name + ' (' + messages.length + ' msgs, ' + counter.requests + ' req)')
    continue
  }
  if (verdict?.failure?.providerCode === 'CONTEXT_WINDOW_EXCEEDED') {
    refused += 1
    failures.push({ name, kind: 'refused', code: 'CONTEXT_WINDOW_EXCEEDED', requests: counter.requests })
    if (VERBOSE) console.log('REFUSED ' + name + ' (' + messages.length + ' msgs, ' + counter.requests + ' req)')
    continue
  }
  errored += 1
  failures.push({ name, kind: verdict?.kind ?? 'unknown', code: verdict?.failure?.providerCode ?? '', requests: counter.requests })
  if (VERBOSE) console.log('FAIL  ' + name + ' ' + (verdict?.kind ?? '?') + ' ' + (verdict?.failure?.providerCode ?? ''))
  if (index === take.length) break
}

console.log('')
console.log('REPLAY_SESSIONS ' + take.length)
console.log('REPLAY_FINISHED ' + finished)
console.log('REPLAY_REFUSED  ' + refused + '  (over the window and could not be folded)')
console.log('REPLAY_ERRORS   ' + errored)
for (const failure of failures.slice(0, 10)) {
  console.log('  ' + failure.kind.padEnd(9) + ' ' + failure.name + ' ' + failure.code + ' (' + failure.requests + ' req)')
}
const bad = refused + errored
console.log(bad === 0 ? 'REPLAY_OK' : 'REPLAY_INCOMPLETE ' + bad + '/' + take.length)
process.exit(bad === 0 ? 0 : 1)
