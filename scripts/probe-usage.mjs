#!/usr/bin/env node
/**
 * P3 evidence probe: call the real gateway's `token.usage_logs` once and persist the raw
 * items + the normalized day map. No token is written anywhere.
 *
 * Usage:
 *   node scripts/probe-usage.mjs [--out <dir>]
 *
 * Writes `<out>/usage-logs-raw.json`, `<out>/usage-logs-normalized.json` and
 * `<out>/probe-usage.log`. The fixture used by `lib/usage.test.mjs` is generated from the
 * same payload (`scripts/fixtures/usage-logs.json`) so tests see the real sparse shape
 * (20 items over 6 days, all values strings).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveToken } from '../lib/tokens.js'
import { normalizeConfig } from '../lib/config.js'
import { Gateway } from '../lib/gateway.js'
import { normalizeUsageLogs } from '../lib/usage.js'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out.out = argv[++i]
    else if (argv[i].startsWith('-')) throw new Error(`unknown flag ${argv[i]}`)
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const A = args.out ?? 'H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/v02'
const outDir = `${A}/usage`
mkdirSync(outDir, { recursive: true })

const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const config = normalizeConfig({})
const token = await resolveToken({ config, home })
const gateway = new Gateway({ host: token.host ?? config.gatewayHost, port: token.port ?? config.gatewayPort, token: token.token })
const log = []
function say(line) {
  console.log(line)
  log.push(line)
}
try {
  await gateway.connect()
  const response = await gateway.request('token.usage_logs', {}, { timeoutMs: config.connectTimeoutMs })
  const payload = response?.payload ?? response?.ack?.data ?? {}
  const items = Array.isArray(payload.items) ? payload.items : []
  const normalized = normalizeUsageLogs(payload)
  writeFileSync(`${outDir}/usage-logs-raw.json`, JSON.stringify({ items, total: payload.total ?? null }, null, 2) + '\n')
  writeFileSync(`${outDir}/usage-logs-normalized.json`, JSON.stringify(normalized, null, 2) + '\n')
  say(`USAGE_LOGS items=${items.length} days=${Object.keys(normalized.days).length}`)
  say(`FIELDS ${JSON.stringify(Object.keys(items[0] ?? {}))}`)
  say(`DATES ${Object.keys(normalized.days).sort().join(',')}`)
  const numeric = items.every((item) => ['input_tokens', 'output_tokens', 'total_tokens'].every((key) => typeof item[key] === 'string'))
  say(`ALL_STRING_FIELDS=${numeric ? 1 : 0}`)
} finally {
  await gateway.close?.()
  writeFileSync(`${outDir}/probe-usage.log`, log.join('\n') + '\n')
}
