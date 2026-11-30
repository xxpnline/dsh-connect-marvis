#!/usr/bin/env node
import { homedir } from 'node:os'
/**
 * Real integration suite (no stubs): hits the live Marvis gateway on 127.0.0.1:10123.
 *
 *   node scripts/integration.mjs [--case all|health|wallet|chat|auth|quota|reuse|purpose|cli]
 *                                [--out artifacts-integration]
 *
 * Artifacts: <out>/integration/I03.ndjson (raw frames), I03.json (summary),
 *            report.json (all cases), integration.log (stdout copy).
 * Exit code 0 only when every executed case passed.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { Gateway, checkHealth } from '../lib/gateway.js'
import { CODES, MarvisError } from '../lib/errors.js'
import { resolveToken } from '../lib/tokens.js'
import { getWallet, resetWalletCache } from '../lib/wallet.js'
import { MarvisAdapter, resetConversationCache } from '../lib/adapter.js'
import { normalizeConfig } from '../lib/config.js'
import { listModels } from '../lib/models.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
function flag(name, fallback) {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const OUT = resolve(flag('out', join(ROOT, '..', '..', '.dsh-tmp', 'marvis-plan', 'artifacts', 'm4')))
const CASE = flag('case', 'all')
const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')

// Keep the suite repeatable: budget/limiter state must not leak in from earlier runs
// (otherwise a long-lived daily budget can reject the last case and make I06/I07 flaky).
// Callers may still pin their own MARVIS_STATE_DIR explicitly.
if (!process.env.MARVIS_STATE_DIR) {
  const stateDir = join(OUT, 'state-integration')
  rmSync(stateDir, { recursive: true, force: true })
  mkdirSync(stateDir, { recursive: true })
  process.env.MARVIS_STATE_DIR = stateDir
}

/** Gateway that records every frame + every request payload, while using the real socket. */
class RecordingGateway extends Gateway {
  static frames = []
  static runs = []
  static creates = []
  static instances = 0
  constructor(options) {
    super(options)
    RecordingGateway.instances += 1
  }
  _onMessage(message) {
    try {
      RecordingGateway.frames.push(JSON.parse(String(message.data)))
    } catch {
      /* ignore malformed frame */
    }
    super._onMessage(message)
  }
  async request(event, payload, options) {
    const result = await super.request(event, payload, options)
    if (event === 'agent.run') RecordingGateway.runs.push(payload)
    if (event === 'conversations.create') RecordingGateway.creates.push(payload)
    return result
  }
}

function makeAdapter(config = {}, deps = {}) {
  return new MarvisAdapter({ config: normalizeConfig(config), home: HOME, deps: { Gateway: RecordingGateway, ...deps } })
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const results = []
function record(name, passed, detail) {
  results.push({ case: name, passed, ...detail })
  // Keep each evidence line bounded: huge tool payloads used to interleave with the final
  // summary line when stdout was a pipe.
  let text = JSON.stringify(detail)
  if (text.length > 500) text = text.slice(0, 500) + '…'
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name} ${text}`)
}

async function health() {
  const credential = await resolveToken({ config: normalizeConfig({}), home: HOME })
  const h = await checkHealth({ host: credential.host, port: credential.port, token: credential.token })
  record('I01-health', h.agentReady === true && h.code === 0, { agentReady: h.agentReady, code: h.code })
}

async function wallet() {
  resetWalletCache()
  const credential = await resolveToken({ config: normalizeConfig({}), home: HOME })
  const w = await getWallet({ host: credential.host, port: credential.port, token: credential.token, force: true, home: HOME })
  record('I02-wallet', w.total > 0 && w.avail + w.used === w.total, { avail: w.avail, used: w.used, total: w.total, requestId: w.requestId })
}

async function chat() {
  resetConversationCache()
  RecordingGateway.frames = []
  RecordingGateway.runs = []
  const adapter = makeAdapter({ quotaGuard: { enabled: false } })
  const started = Date.now()
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: '只回答两个字：你好' }], sessionId: 'integration-chat' }))
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  const usage = chunks.find((c) => c.type === 'usage')?.usage
  const finish = chunks.at(-1)
  const types = RecordingGateway.frames.map((f) => f?.data?.type).filter(Boolean)
  const runPayload = RecordingGateway.runs.at(-1) ?? {}
  const dir = join(OUT, 'integration')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'I03.ndjson'), RecordingGateway.frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  writeFileSync(
    join(dir, 'I03.json'),
    JSON.stringify({ conversationId: runPayload.conversation_id, responseId: runPayload.response_id, text, usage, finish, types, elapsedMs: Date.now() - started }, null, 2) + '\n',
  )
  const passed =
    text.includes('你好') &&
    (usage?.outputTokens ?? 0) > 0 &&
    (usage?.inputTokens ?? 0) > 0 &&
    types.includes('CUSTOM') &&
    types.includes('RUN_FINISHED') &&
    finish?.reason?.kind === 'stop'
  record('I03-chat', passed, { conversation: runPayload.conversation_id, text, usage, types: types.length, elapsedMs: Date.now() - started })
}

async function auth() {
  const started = Date.now()
  const fake = 'synthetic-bad-token-for-auth-check'
  try {
    await checkHealth({ host: '127.0.0.1', port: 10123, token: fake })
    record('I04-auth', false, { error: 'fake token was accepted' })
  } catch (err) {
    record('I04-auth', err instanceof MarvisError && err.code === CODES.AUTH, {
      code: err?.code,
      status: err?.status,
      elapsedMs: Date.now() - started,
    })
  }
}

async function quota() {
  resetConversationCache()
  RecordingGateway.instances = 0
  const adapter = makeAdapter({ quotaGuard: { minAvail: 999999999 } })
  const chunks = await collect(adapter.stream({ provider: 'marvis', model: 'default', messages: [{ role: 'user', content: 'hi' }] }))
  const finish = chunks.at(-1)
  record('I05-quota', finish?.reason?.failure?.code === CODES.QUOTA && RecordingGateway.instances === 0, {
    code: finish?.reason?.failure?.code,
    socketsOpened: RecordingGateway.instances,
  })
}

async function reuse() {
  resetConversationCache()
  RecordingGateway.runs = []
  const adapter = makeAdapter({ quotaGuard: { enabled: false } })
  const opts = { provider: 'marvis', model: 'default', messages: [{ role: 'user', content: '只回答一个字：好' }], sessionId: 'integration-reuse' }
  await collect(adapter.stream(opts))
  await collect(adapter.stream(opts))
  const ids = RecordingGateway.runs.map((p) => p.conversation_id)
  record('I06-reuse', ids.length === 2 && ids[0] === ids[1] && Boolean(ids[0]), { conversations: ids })

  resetConversationCache()
  RecordingGateway.runs = []
  await collect(adapter.stream({ ...opts, purpose: 'session-title' }))
  await collect(adapter.stream({ ...opts, purpose: 'session-title' }))
  const titleIds = RecordingGateway.runs.map((p) => p.conversation_id)
  record('I07-purpose', titleIds.length === 2 && titleIds[0] !== titleIds[1], { conversations: titleIds })
}

async function cli() {
  const bin = join(ROOT, 'lib', 'bin.js')
  const runs = []
  for (const command of ['doctor', 'wallet', 'models', 'version']) {
    const r = spawnSync(process.execPath, [bin, command, '--json'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, DSH_HOME: HOME } })
    runs.push({ command, exit: r.status, out: (r.stdout || '').trim().slice(0, 200), err: (r.stderr || '').trim().slice(0, 200) })
  }
  const bad = spawnSync(process.execPath, [bin, 'badcmd', '--json'], { encoding: 'utf8', timeout: 20000, env: { ...process.env, DSH_HOME: HOME } })
  const models = await listModels(normalizeConfig({}), 'zh-CN')
  const passed = runs.every((r) => r.exit === 0) && bad.status === 1 && models[0].id === 'default'
  record('I08-cli', passed, { runs, badExit: bad.status, firstModel: models[0].id })
}

async function chatWithImage() {
  // Best-effort SHOULD item: a text-only prompt carrying an image placeholder must still answer.
  resetConversationCache()
  const adapter = makeAdapter({ quotaGuard: { enabled: false }, imageInput: true })
  const chunks = await collect(
    adapter.stream({
      provider: 'marvis',
      model: 'default',
      messages: [{ role: 'user', content: [{ type: 'text', text: '只回答一个字：好' }, { type: 'image' }] }],
    }),
  )
  const text = chunks.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  record('I10-image-placeholder', chunks.at(-1)?.reason?.kind === 'stop' && text.length > 0, { text })
}

const CASES = { health, wallet, chat, auth, quota, reuse, purpose: reuse, cli, image: chatWithImage }
async function main() {
  mkdirSync(join(OUT, 'integration'), { recursive: true })
  const selected = CASE === 'all' ? ['health', 'wallet', 'chat', 'auth', 'quota', 'reuse', 'cli'] : [CASE]
  const lines = []
  for (const name of selected) {
    const started = Date.now()
    try {
      await CASES[name]()
    } catch (err) {
      record(`I-${name}`, false, { thrown: String(err?.message ?? err), code: err?.code })
    }
    lines.push(`${name} ${Date.now() - started}ms`)
  }
  const passed = results.every((r) => r.passed)
  writeFileSync(join(OUT, 'integration', 'report.json'), JSON.stringify({ case: CASE, results, passed }, null, 2) + '\n')
  writeFileSync(join(OUT, 'integration.log'), results.map((r) => `${r.passed ? 'PASS' : 'FAIL'} ${JSON.stringify(r)}`).join('\n') + '\n')
  if (CASE === 'chat') {
    const chatResult = results.find((r) => r.case === 'I03-chat')
    const usage = chatResult?.usage ?? {}
    console.log(`CHAT_OK ${chatResult?.conversation} ${usage.inputTokens} ${usage.outputTokens}`)
  }
  console.log(passed ? 'INTEGRATION_PASS' : 'INTEGRATION_FAIL')
  process.exitCode = passed ? 0 : 1
}

await main()
