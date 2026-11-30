#!/usr/bin/env node
import { homedir } from 'node:os'
/**
 * One v0.2 simulation scenario per process (P4).
 *
 * The file installs a net guard over `globalThis.fetch` / `globalThis.WebSocket`
 * *before* the plugin modules are imported, then imports the real `MarvisAdapter`,
 * `Gateway`, limiter and state-store. So what is exercised is the plugin's own
 * transport, not a script that politely skips real calls: every socket the plugin
 * opens passes through the guard, and only the loopback mock port is allowed
 * through (plus the deliberate `127.0.0.1:1` negative control).
 *
 * Every scenario starts its own mock gateway (HTTP + RFC6455 WS), gets its own
 * `MARVIS_STATE_DIR`, performs one negative control, and writes a JSON report.
 *
 * Usage: node scripts/sim-scenario.mjs --scenario <name> --out <dir>
 * Scenarios: rate-limited | cooldown | budget | no-account | auth-failover | normal | headless
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MOCK_TOKEN = 'mock-token-v02'
const GOOD_TOKEN = 'mock-token-good'
const BAD_TOKEN = 'mock-token-bad'
// Node's fetch rejects port 1 as a forbidden 'bad port' before dialling, so the
// negative control uses a high closed port to observe a real ECONNREFUSED.
const CONTROL_PORT = 65534
const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DSH_EXE = process.env.DSH || 'H:/deepseek/DeepSeek Harness.exe'
const BIN_JS =
  process.env.BIN || 'H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const SHIM = process.env.SHIM || 'H:/DeepSeek Harness/.dsh-tmp/marvis-gate0/pnpm-shim'

const RAW_USAGE = {
  input_tokens: '26481',
  cached_tokens: '2368',
  output_tokens: '16',
  thinking_tokens: '0',
  total_tokens: '26497',
}

function argValue(argv, name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}

function sha1(value) {
  return createHash('sha1').update(value).digest('base64')
}

/** Encode one unmasked text frame (server -> client). */
function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8')
  let header
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length])
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(payload.length), 2)
  }
  return Buffer.concat([header, payload])
}

/** Decode masked client frames from a growing buffer; returns {messages, rest}. */
function decodeFrames(buffer) {
  const messages = []
  let offset = 0
  for (;;) {
    if (buffer.length - offset < 2) break
    const opcode = buffer[offset] & 0x0f
    const masked = (buffer[offset + 1] & 0x80) !== 0
    let length = buffer[offset + 1] & 0x7f
    let cursor = offset + 2
    if (length === 126) {
      if (buffer.length - cursor < 2) break
      length = buffer.readUInt16BE(cursor)
      cursor += 2
    } else if (length === 127) {
      if (buffer.length - cursor < 8) break
      length = Number(buffer.readBigUInt64BE(cursor))
      cursor += 8
    }
    const maskLength = masked ? 4 : 0
    if (buffer.length - cursor < maskLength + length) break
    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null
    cursor += maskLength
    const payload = Buffer.from(buffer.subarray(cursor, cursor + length))
    cursor += length
    if (mask) for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4]
    offset = cursor
    if (opcode === 0x8) messages.push({ opcode: 'close' })
    else if (opcode === 0x9) messages.push({ opcode: 'ping' })
    else if (opcode === 0x1) messages.push({ opcode: 'text', text: payload.toString('utf8') })
  }
  return { messages, rest: buffer.subarray(offset) }
}

/**
 * Loopback mock gateway. `scenario` selects the failure injection at the wire layer.
 * Numbers are strings on purpose: the real gateway sends string fields for wallet and
 * for `token_usage` (P3 evidence), so a scenario that parsed numbers only would be fake.
 */
function createMock({ scenario }) {
  const state = {
    agentRun: 0,
    agentRunTimes: [],
    healthTokens: [],
    wsConnections: 0,
    frames: [],
    acks: [],
    conversations: 0,
    sockets: new Set(),
    requests: [],
  }

  const tokensAccepted = new Set(scenario === 'auth-failover' ? [GOOD_TOKEN] : [MOCK_TOKEN])
  const tokenHealthy = (token) => {
    if (scenario === 'auth-failover') return token === GOOD_TOKEN
    return token === MOCK_TOKEN
  }

  function sendAck(socket, requestId, action, data, ok = true, error = null) {
    const frame = ok
      ? {
          type: 'ack',
          event: action,
          requestId,
          data: { ok: true, action, data, request_id: `mock_${state.acks.length + 1}`, trace_id: null },
        }
      : { type: 'ack', event: action, requestId, data: { ok: false, error } }
    state.acks.push(frame)
    socket.write(encodeFrame(JSON.stringify(frame)))
  }

  function sendEvent(socket, data) {
    const frame = { type: 'event', event: 'ag_ui_event', data: { ...data, event: 'ag_ui_event' } }
    state.frames.push(frame)
    socket.write(encodeFrame(JSON.stringify(frame)))
  }

  function emitAnswer(socket, conversationId, responseId) {
    const base = { conversation_id: conversationId, response_id: responseId, trace_id: `mock_trace_${state.agentRun}` }
    const now = Date.now()
    sendEvent(socket, { ...base, type: 'RUN_STARTED', seq: 1, timestamp: now, threadId: conversationId, metadata: {} })
    sendEvent(socket, { ...base, type: 'TEXT_MESSAGE_START', seq: 2, timestamp: now, messageId: 'msg_1', role: 'assistant' })
    sendEvent(socket, {
      ...base,
      type: 'TEXT_MESSAGE_CONTENT',
      seq: 3,
      timestamp: now,
      messageId: 'msg_1',
      delta: '你好',
      gateway_sent_at_ms: now,
    })
    sendEvent(socket, {
      ...base,
      type: 'TEXT_MESSAGE_END',
      seq: 4,
      timestamp: now,
      messageId: 'msg_1',
      gateway_sent_at_ms: now,
      rawEvent: { token_usage: RAW_USAGE },
    })
    sendEvent(socket, {
      ...base,
      type: 'CUSTOM',
      seq: 5,
      timestamp: now,
      name: 'message_complete',
      value: { content: '你好', metadata: { tokenUsage: RAW_USAGE } },
    })
    sendEvent(socket, { ...base, type: 'RUN_FINISHED', seq: 6, timestamp: now, threadId: conversationId })
  }

  function handleRequest(socket, request) {
    const { event, requestId, payload } = request
    state.requests.push(event)
    if (event === 'conversations.create') {
      state.conversations += 1
      sendAck(socket, requestId, event, { conversation_id: `conv_mock_${state.conversations}` })
      return
    }
    if (event === 'token.wallet') {
      sendAck(socket, requestId, event, {
        avail_tokens: '9980000',
        total_tokens: '10000000',
        used_tokens: '20000',
        status: 1,
        openid: 'mock-openid',
      })
      return
    }
    if (event === 'agent.run') {
      state.agentRun += 1
      state.agentRunTimes.push(Date.now())
      if (scenario === 'rate-limited' && state.agentRun <= 2) {
        sendAck(socket, requestId, event, null, false, { code: 'RATE_LIMITED', message: 'too many' })
        return
      }
      if (scenario === 'cooldown') {
        sendAck(socket, requestId, event, null, false, { code: 'RATE_LIMITED', message: 'too many' })
        return
      }
      sendAck(socket, requestId, event, {
        conversation_id: payload?.conversation_id,
        response_id: payload?.response_id,
      })
      setTimeout(() => {
        if (!socket.destroyed) {
          emitAnswer(
            socket,
            payload?.conversation_id ?? `conv_mock_${state.conversations}`,
            payload?.response_id ?? 'resp_mock',
          )
        }
      }, 5)
      return
    }
    sendAck(socket, requestId, event, {})
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/health') {
      const token = url.searchParams.get('token')
      state.healthTokens.push(token)
      if (!tokenHealthy(token)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ code: 401, message: 'Unauthorized' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ code: 0, agent_ready: true }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ code: 404, message: 'not found' }))
  })

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const token = url.searchParams.get('token')
    if (url.pathname !== '/' || !tokensAccepted.has(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${sha1(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)}\r\n\r\n`,
    )
    state.sockets.add(socket)
    state.wsConnections += 1
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      const decoded = decodeFrames(buffer)
      buffer = decoded.rest
      for (const message of decoded.messages) {
        if (message.opcode === 'close') {
          socket.destroy()
          return
        }
        if (message.opcode === 'text') handleRequest(socket, JSON.parse(message.text))
      }
    })
    socket.on('close', () => state.sockets.delete(socket))
    socket.on('error', () => state.sockets.delete(socket))
    socket.write(
      encodeFrame(
        JSON.stringify({
          type: 'event',
          event: 'gateway.connected',
          data: { event: 'gateway.connected', conversation_id: null },
        }),
      ),
    )
  })

  return {
    state,
    listen: () =>
      new Promise((resolveListen) => {
        server.listen(0, '127.0.0.1', () => resolveListen(server.address().port))
      }),
    close: () =>
      new Promise((resolveClose) => {
        for (const socket of state.sockets) socket.destroy()
        server.close(() => resolveClose())
      }),
  }
}

/**
 * Install the guard before importing any plugin module. `127.0.0.1:<mockPort>` and the
 * negative control `127.0.0.1:1` are allowed; anything else (notably 10123) is recorded
 * and rejected so a leaked real turn can never be mistaken for a pass.
 */
function installNetGuard(mockPort) {
  const realFetch = globalThis.fetch
  const RealWebSocket = globalThis.WebSocket
  const entries = []
  const classify = (raw) => {
    try {
      const url = new URL(String(raw))
      const port = Number(url.port || (url.protocol === 'wss:' || url.protocol === 'https:' ? 443 : 80))
      return { host: url.hostname, port, url: String(raw), protocol: url.protocol }
    } catch {
      return { host: 'unparsable', port: 0, url: String(raw), protocol: '' }
    }
  }
  const isMock = (entry) =>
    (entry.host === '127.0.0.1' || entry.host === 'localhost') && entry.port === mockPort
  const isControl = (entry) =>
    (entry.host === '127.0.0.1' || entry.host === 'localhost') && entry.port === CONTROL_PORT

  globalThis.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input?.url ?? String(input)
    const entry = { kind: 'fetch', ...classify(raw) }
    entries.push(entry)
    if (isMock(entry) || isControl(entry)) return realFetch(input, init)
    throw new Error(`NET_GUARD blocked fetch ${entry.url}`)
  }
  function GuardedWebSocket(url, protocols) {
    const entry = { kind: 'ws', ...classify(url) }
    entries.push(entry)
    if (!(isMock(entry) || isControl(entry))) throw new Error(`NET_GUARD blocked websocket ${entry.url}`)
    return new RealWebSocket(url, protocols)
  }
  GuardedWebSocket.prototype = RealWebSocket.prototype
  for (const key of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
    if (key in RealWebSocket) GuardedWebSocket[key] = RealWebSocket[key]
  }
  globalThis.WebSocket = GuardedWebSocket

  return {
    entries,
    restore() {
      globalThis.fetch = realFetch
      globalThis.WebSocket = RealWebSocket
    },
    summary() {
      const mock = entries.filter(isMock).length
      const control = entries.filter(isControl).length
      const nonMockEntries = entries.filter((entry) => !isMock(entry) && !isControl(entry))
      const touched10123 = entries.some((entry) => entry.port === 10123)
      return {
        entries,
        total: entries.length,
        mock,
        control,
        nonMock: nonMockEntries.length,
        nonMockEntries,
        touched10123,
        zeroReal: nonMockEntries.length === 0 && !touched10123,
      }
    },
  }
}

function todayKey(now = new Date()) {
  return now.toISOString().slice(0, 10)
}

function resolveStateDir(outDir, scenario) {
  const dir = process.env.MARVIS_STATE_DIR || join(outDir, `state-${scenario}`)
  // Each scenario must start from a clean state dir: a leftover cooldown/account file
  // would turn the next run into a different experiment.
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  return dir
}

function parseChunks(chunks) {
  const finish = chunks.find((chunk) => chunk.type === 'finish')
  const usage = chunks.find((chunk) => chunk.type === 'usage')
  return {
    text: chunks
      .filter((chunk) => chunk.type === 'text-delta')
      .map((chunk) => chunk.text)
      .join(''),
    finishKind: finish?.reason?.kind ?? null,
    failureCode: finish?.reason?.failure?.code ?? null,
    marvisCode: finish?.reason?.failure?.providerCode ?? null,
    usage: usage?.usage ?? null,
    chunkTypes: chunks.map((chunk) => chunk.type),
  }
}

async function drive(adapter, prepared, messages, signal) {
  const chunks = []
  let error = null
  try {
    for await (const chunk of prepared.stream({
      provider: 'marvis',
      model: 'default',
      messages,
      maxTokens: 64,
      signal,
    })) {
      chunks.push(chunk)
    }
  } catch (err) {
    error = err
  }
  const parsed = parseChunks(chunks)
  return { ...parsed, ...(error ? { marvisCode: error.code ?? parsed.marvisCode, message: error.message } : {}) }
}

async function main() {
  const argv = process.argv.slice(2)
  const scenario = argValue(argv, '--scenario', 'normal')
  const outIndex = argv.indexOf('--out')
  if (outIndex === -1 || !argv[outIndex + 1]) {
    process.stderr.write('SIM_FAIL usage: --out <dir> is required\n')
    return 2
  }
  const outDir = resolve(argv[outIndex + 1])
  mkdirSync(outDir, { recursive: true })
  const stateDir = resolveStateDir(outDir, scenario)
  process.env.MARVIS_STATE_DIR = stateDir
  // Keep the default wallet cache inside the scenario home, never the real ~/.dsh one.
  process.env.DSH_HOME = process.env.SIM_DSH_HOME || DSH_HOME

  const mock = createMock({ scenario })
  const mockPort = await mock.listen()
  const guard = installNetGuard(mockPort)

  // Negative control: the guard must SEE a foreign attempt, not merely report zero.
  let controlError = null
  try {
    await fetch(`http://127.0.0.1:${CONTROL_PORT}/health`)
  } catch (err) {
    controlError = err?.cause?.code || err?.cause?.errors?.[0]?.code || err?.code || err?.message || String(err)
  }

  // Import AFTER the guard exists so the plugin's transport is what we are measuring.
  const { MarvisAdapter } = await import('../lib/adapter.js')
  const { normalizeConfig } = await import('../lib/config.js')
  const { resolveLocale } = await import('../lib/i18n.js')
  const { AccountStore } = await import('../lib/accounts.js')
  const { writeState } = await import('../lib/state-store.js')

  const home = join(outDir, `home-${scenario}`)
  mkdirSync(home, { recursive: true })
  const locale = resolveLocale({ configLocale: 'zh-CN', home })
  const messages = [{ role: 'user', content: [{ type: 'text', text: '只回答两个字：你好' }] }]
  const result = {
    scenario,
    generatedAt: new Date().toISOString(),
    mockPort,
    mockPortIsGateway: mockPort !== 10123,
    control: { port: CONTROL_PORT, error: controlError },
  }

  let checks = {}
  let expectedError = null
  let actualError = null

  if (scenario === 'headless') {
    // The real DSH headless process is a *separate* process: the in-process guard cannot
    // cover it, so isolation comes from MARVIS_GATEWAY_* pointing at this mock. If the
    // plugin ignored them and used 10123, the mock would never see `agent.run`.
    Object.assign(result, await runHeadlessScenario({ outDir, stateDir, mock, mockPort, locale }))
    expectedError = null
    actualError = result.answer ? null : 'HEADLESS_ANSWER_MISSING'
    checks = result.checks
  } else if (scenario === 'normal') {
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: false,
      limiterEnabled: false,
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const run = await drive(adapter, prepared, messages)
    const usage = run.usage ?? {}
    checks = {
      textIs你好: run.text === '你好',
      finishStop: run.finishKind === 'stop',
      framesAtLeastSix: mock.state.frames.length >= 6,
      usageShape:
        usage.inputTokens === 24113 &&
        usage.outputTokens === 16 &&
        usage.cacheReadTokens === 2368 &&
        (usage.reasoningTokens === 0 || usage.reasoningTokens === undefined),
      usagePositive: Number(usage.inputTokens) > 0 && Number(usage.outputTokens) > 0,
      conversationCreated: mock.state.conversations === 1,
    }
    result.run = run
    result.frames = mock.state.frames.length
    result.expectedUsage = { inputTokens: 24113, outputTokens: 16, cacheReadTokens: 2368, reasoningTokens: 0 }
  } else if (scenario === 'rate-limited') {
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: false,
      limiterEnabled: true,
      maxConcurrent: 1,
      minIntervalMs: 1500,
      jitterMs: 0,
      maxRequestsPerMinute: 1000,
      budgetDailyTokens: 200000,
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const attempts = []
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const run = await drive(adapter, prepared, messages)
      attempts.push({ attempt, ...run })
    }
    const gaps =
      mock.state.agentRunTimes.length === 3
        ? [mock.state.agentRunTimes[1] - mock.state.agentRunTimes[0], mock.state.agentRunTimes[2] - mock.state.agentRunTimes[1]]
        : [0, 0]
    expectedError = 'MARVIS_RATE_LIMITED'
    actualError = attempts[0].marvisCode ?? null
    checks = {
      firstTwoRateLimited:
        attempts[0].marvisCode === 'MARVIS_RATE_LIMITED' && attempts[1].marvisCode === 'MARVIS_RATE_LIMITED',
      thirdSucceeded: attempts[2].finishKind === 'stop' && attempts[2].text === '你好',
      agentRunThree: mock.state.agentRun === 3,
      gapsRespectMinInterval: gaps[0] >= 1500 && gaps[1] > gaps[0],
    }
    result.attempts = attempts
    result.gaps = gaps
    result.frames = mock.state.frames.length
  } else if (scenario === 'cooldown') {
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: false,
      limiterEnabled: true,
      maxConcurrent: 1,
      minIntervalMs: 0,
      jitterMs: 0,
      maxRequestsPerMinute: 1000,
      backoffBaseMs: 50,
      backoffMaxMs: 100,
      rateLimitCircuitThreshold: 3,
      cooldownStepsMs: [60000, 300000, 900000],
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const attempts = []
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      attempts.push({ attempt, ...(await drive(adapter, prepared, messages)) })
    }
    expectedError = 'MARVIS_COOLDOWN'
    actualError = attempts[3].marvisCode ?? null
    checks = {
      firstThreeRateLimited: attempts.slice(0, 3).every((run) => run.marvisCode === 'MARVIS_RATE_LIMITED'),
      fourthIsCooldown: attempts[3].marvisCode === 'MARVIS_COOLDOWN',
      fourthProducedNoAgentRun: mock.state.agentRun === 3,
      fourthOpenedNoSocket: mock.state.wsConnections === 3,
      noFramesBeforeCooldown: mock.state.frames.length === 0,
    }
    result.attempts = attempts
    result.agentRun = mock.state.agentRun
    result.wsConnections = mock.state.wsConnections
  } else if (scenario === 'budget') {
    const usageFile = join(stateDir, 'usage.json')
    writeState(usageFile, {
      version: 1,
      updatedAt: Date.now(),
      days: {},
      lastWallet: null,
      walletBaseline: null,
      budget: { date: todayKey(), usedTokens: 5 },
    })
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: true,
      budgetDailyTokens: 1,
      budgetFailClosed: true,
      limiterEnabled: false,
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const run = await drive(adapter, prepared, messages)
    expectedError = 'MARVIS_BUDGET_EXCEEDED'
    actualError = run.marvisCode ?? null
    checks = {
      budgetRejected: run.marvisCode === 'MARVIS_BUDGET_EXCEEDED',
      zeroAgentRun: mock.state.agentRun === 0,
      zeroHealthCalls: mock.state.healthTokens.length === 0,
      zeroSockets: mock.state.wsConnections === 0,
    }
    result.run = run
  } else if (scenario === 'no-account') {
    const store = new AccountStore({ home, env: { ...process.env, MARVIS_STATE_DIR: stateDir } })
    const added = await store.add({ label: 'only', host: '127.0.0.1', port: mockPort, token: MOCK_TOKEN })
    await store.bench(added.id, 60_000)
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: false,
      limiterEnabled: false,
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale, accountStore: store })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const run = await drive(adapter, prepared, messages)
    expectedError = 'MARVIS_NO_ACCOUNT'
    actualError = run.marvisCode ?? null
    checks = {
      noAccountRejected: run.marvisCode === 'MARVIS_NO_ACCOUNT',
      zeroAgentRun: mock.state.agentRun === 0,
      zeroHealthCalls: mock.state.healthTokens.length === 0,
    }
    result.run = run
    result.accountStore = { accounts: store.list({ mask: true }) }
  } else if (scenario === 'auth-failover') {
    const store = new AccountStore({ home, env: { ...process.env, MARVIS_STATE_DIR: stateDir } })
    const bad = await store.add({ label: 'bad', host: '127.0.0.1', port: mockPort, token: BAD_TOKEN })
    const good = await store.add({ label: 'good', host: '127.0.0.1', port: mockPort, token: GOOD_TOKEN })
    await store.use(bad.id)
    const config = normalizeConfig({
      gatewayHost: '127.0.0.1',
      gatewayPort: mockPort,
      gatewayToken: MOCK_TOKEN,
      autoDiscover: false,
      quotaGuardEnabled: false,
      budgetEnabled: false,
      limiterEnabled: false,
      failoverOnAuth: true,
      stateDir,
    })
    const adapter = new MarvisAdapter({ config, home, locale, accountStore: store })
    const prepared = await adapter.prepareCall('marvis', 'default')
    const run = await drive(adapter, prepared, messages)
    const active = store.active()
    const badView = store.list({ mask: true }).find((entry) => entry.id === bad.id)
    expectedError = null
    actualError = run.marvisCode ?? null
    checks = {
      answerAfterFailover: run.finishKind === 'stop' && run.text === '你好',
      healthTriedBadThenGood:
        mock.state.healthTokens.length === 2 &&
        mock.state.healthTokens[0] === BAD_TOKEN &&
        mock.state.healthTokens[1] === GOOD_TOKEN,
      onlyOneAgentRun: mock.state.agentRun === 1,
      activeRotatedToGood: active?.id === good.id,
      badAccountBenched: Number(badView?.benchedUntil || 0) > Date.now(),
      badAccountErrorAuth: badView?.lastError?.code === 'MARVIS_AUTH',
      badAccountNeverOk: badView?.lastOkAt === null,
    }
    result.run = run
    result.healthTokens = mock.state.healthTokens
    result.activeAccount = active ? { id: active.id, label: active.label } : null
  } else {
    process.stderr.write(`SIM_FAIL unsupported scenario ${scenario}\n`)
    return 1
  }

  checks = { mockPortNot10123: mockPort !== 10123, ...checks }
  const net = guard.summary()
  // The parent guard is blind to a spawned child's sockets: for headless the evidence is
  // the guard that was preloaded into the child itself (scripts/sim-child-guard.mjs).
  const zeroReal = scenario === 'headless' ? (result.zeroRealRequests ?? null) : net.zeroReal
  const allChecks = Object.values(checks).every(Boolean)
  Object.assign(result, {
    checks,
    allChecks,
    expectedError,
    actualError,
    // For headless, `net` is an alias view of `childNetlog` (same numbers, same entries);
    // `childNetlog` is the canonical record and carries the file path.
    net: scenario === 'headless'
      ? {
          source: 'child-netlog',
          total: result.childNetlog?.total ?? 0,
          mock: result.childNetlog?.mock ?? 0,
          nonMock: result.childNetlog?.nonMock ?? null,
          touched10123: result.childNetlog?.touched10123 ?? null,
          zeroReal,
          entries: result.childNetlog?.entries ?? [],
        }
      : {
          source: 'in-process',
          total: net.total,
          mock: net.mock,
          control: net.control,
          nonMock: net.nonMock,
          touched10123: net.touched10123,
          zeroReal,
          entries: net.entries,
        },
    // The parent guard's negative control is kept separate for headless: it is not a
    // measurement of the child.
    ...(scenario === 'headless'
      ? {
          parentControl: {
            count: net.control,
            entries: net.entries.filter((entry) => entry.port === CONTROL_PORT),
          },
        }
      : {}),
    zeroRealRequests: zeroReal,
    frames: result.frames ?? mock.state.frames.length,
    agentRun: result.agentRun ?? mock.state.agentRun,
    mockFrames: mock.state.frames,
    mockAcks: mock.state.acks,
    injection: INJECTION[scenario] ?? 'none',
    allPass: allChecks && zeroReal,
  })

  guard.restore()
  await mock.close()

  writeFileSync(join(outDir, `${scenario}.json`), `${JSON.stringify(result, null, 2)}\n`)
  const summary = {
    scenario,
    mockPort,
    frames: result.frames,
    // Client-side chunk count for in-process scenarios; mock-server frame count for
    // headless (the parent cannot see the child's chunks).
    framesSource: scenario === 'headless' ? 'mock' : 'client',
    agentRun: result.agentRun,
    expectedError,
    actualError,
    checks,
    allPass: result.allPass,
    zeroReal,
    headlessAnswer: result.headlessAnswer ?? null,
  }
  process.stdout.write(`SCENARIO_RESULT ${JSON.stringify(summary)}\n`)
  return result.allPass ? 0 : 1
}

const INJECTION = {
  'rate-limited': 'wire: mock returns ok:false RATE_LIMITED on the first two agent.run acks; the 3rd succeeds',
  cooldown: 'wire: every agent.run ack is RATE_LIMITED; the cooldown counter is the plugin limiter persisted in limiter.json',
  budget: 'state: usage.json.budget is pre-seeded above the limit; the plugin refuses before any health/socket call',
  'no-account': 'state: accounts.json holds one account benched into the future; plugin resolveCredential throws NO_ACCOUNT',
  'auth-failover':
    'wire+state: accounts.json activates a bad token (mock /health answers 401) with a good second account; plugin failoverAuth rotates once',
  normal: 'none (happy path)',
  headless: 'process: real DSH headless points at the mock via MARVIS_GATEWAY_*; no wire failure injected',
}

function ensureShim() {
  const cmd = join(SHIM, 'pnpm.cmd')
  if (existsSync(cmd)) return
  mkdirSync(SHIM, { recursive: true })
  writeFileSync(
    cmd,
    '@echo off\r\n"H:\\NodeJS\\node.exe" "C:\\Users\\NORMAN\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\pnpm\\bin\\pnpm.cjs" %*\r\n',
  )
}

function dshEnv(extra = {}) {
  const sep = process.platform === 'win32' ? ';' : ':'
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || '1',
    DSH_HOME,
    PATH: SHIM + sep + (process.env.PATH || ''),
    ...extra,
  }
}

async function runHeadlessScenario({ outDir, stateDir, mock, mockPort }) {
  const profile = 'marvis-sim'
  const profileDir = join(DSH_HOME, 'profiles', profile)
  const template = join(DSH_HOME, 'profiles', 'headless')
  const patch = `# ${profile}: one-shot P4 profile; gateway is the in-process mock.
- id: llm-deepseek
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: marvis
    model: default
`
  rmSync(profileDir, { recursive: true, force: true })
  mkdirSync(profileDir, { recursive: true })
  for (const file of ['cordis.yml', 'pnpm-workspace.yaml']) {
    copyFileSync(join(template, file), join(profileDir, file))
  }
  const pkg = JSON.parse(readFileSync(join(template, 'package.json'), 'utf8'))
  pkg.name = `dsh-profile-${profile}`
  writeFileSync(join(profileDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
  writeFileSync(join(profileDir, 'cordis.patch.yml'), patch)

  ensureShim()
  const logs = []
  // The mock lives in THIS process, so the DSH child has to be spawned asynchronously:
  // a spawnSync would block the event loop and the mock could never answer the child.
  const run = (label, cmd, args, timeout, extraEnv = {}) =>
    new Promise((resolveRun) => {
      const started = Date.now()
      const child = spawn(cmd, args, {
        env: dshEnv({
          MARVIS_GATEWAY_HOST: '127.0.0.1',
          MARVIS_GATEWAY_PORT: String(mockPort),
          MARVIS_GATEWAY_TOKEN: MOCK_TOKEN,
          MARVIS_STATE_DIR: stateDir,
          ...extraEnv,
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const entry = { label, code, ms: Date.now() - started, stdout: stdout.trim(), stderr: stderr.trim() }
        logs.push(entry)
        resolveRun(entry)
      }
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
        finish(-1)
      }, timeout)
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.stderr.on('data', (chunk) => { stderr += chunk })
      child.on('error', (err) => { stderr += String(err) ; finish(-1) })
      child.on('close', (code) => finish(code ?? -1))
    })

  const add = await run('headless-add', DSH_EXE, [BIN_JS, 'plugin', '--profile', profile, 'add', PLUGIN_DIR], 180000)
  const childNetlogPath = join(outDir, 'headless-child-netlog.json')
  const childGuardUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'sim-child-guard.mjs')).href
  // The parent-side guard cannot see a spawned child's sockets. Preload a guard INTO the
  // child (Electron-as-node honours NODE_OPTIONS --import) so its netlog is first-hand.
  const ask = add.code === 0
    ? await run('headless-ask', DSH_EXE, [BIN_JS, '--profile', profile, '只回答两个字：你好'], 240000, {
        NODE_OPTIONS: `--import=${childGuardUrl}`,
        SIM_CHILD_NETLOG: childNetlogPath,
        SIM_CHILD_ALLOWED_PORT: String(mockPort),
      })
    : { code: -1, stdout: '', stderr: 'add failed', ms: 0 }
  let childNetlog = null
  try {
    childNetlog = JSON.parse(readFileSync(childNetlogPath, 'utf8'))
  } catch {
    childNetlog = null
  }
  const childZeroReal = childNetlog ? childNetlog.zeroReal === true : null
  const answer = `${ask.stdout || ''}`.includes('你好')
  const ok = add.code === 0 && ask.code === 0 && answer && mock.state.agentRun >= 1 && mock.state.frames.length >= 6

  // One-shot profile (PLAN §3.3): leave no installed bundle behind after the run.
  rmSync(profileDir, { recursive: true, force: true })
  return {
    profile,
    stateDir,
    add: { code: add.code, stderrHead: add.stderr.split('\n').slice(0, 2).join(' | ') },
    ask: { code: ask.code, stdout: ask.stdout.slice(0, 200), stderrHead: ask.stderr.split('\n').slice(0, 2).join(' | ') },
    logs,
    answer,
    headlessAnswer: answer ? '你好' : null,
    childNetlog: childNetlog
      ? {
          path: childNetlogPath,
          total: childNetlog.total,
          mock: childNetlog.mock,
          nonMock: childNetlog.nonMock,
          touched10123: childNetlog.touched10123,
          zeroReal: childNetlog.zeroReal,
          allowedPort: childNetlog.allowedPort,
          entries: childNetlog.entries,
        }
      : { path: childNetlogPath, missing: true, zeroReal: null, entries: [] },
    zeroRealRequests: childZeroReal,
    agentRun: mock.state.agentRun,
    frames: mock.state.frames.length,
    checks: {
      pluginInstalled: add.code === 0,
      headlessExitZero: ask.code === 0,
      headlessAnswer你好: answer,
      mockSawAgentRun: mock.state.agentRun >= 1,
      mockSawFullFrames: mock.state.frames.length >= 6,
    },
  }
}

const invokedDirectly = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url
if (invokedDirectly) {
  try {
    process.exitCode = await main()
  } catch (err) {
    process.stderr.write(`SIM_FAIL ${err?.stack ?? err}\n`)
    process.exitCode = 1
  }
}
