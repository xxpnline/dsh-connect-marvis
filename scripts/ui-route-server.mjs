#!/usr/bin/env node
/**
 * Real route handlers + real local data on a temporary port (U4 intermediate evidence).
 * This is NOT a replacement for the real web profile: `scripts/ui-verify.mjs` exercises
 * the combo URL and the three GET routes against marvis-ui on 17801.
 *
 *   node scripts/ui-route-server.mjs --out <dir> --once
 * Prints UI_ROUTE_SERVER_PASS 8/8 and writes <out>/ui-route-server.json.
 */
import http from 'node:http'
import { request as httpRequest } from 'node:http'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createWebRoutes, WEB_ROUTE_PREFIX } from '../lib/web-routes.js'
import { normalizeConfig } from '../lib/config.js'
import { resolveToken } from '../lib/tokens.js'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
if (outIndex < 0 || !args[outIndex + 1]) {
  process.stderr.write('UI_ROUTE_SERVER_FAIL usage: --out <dir> is required\n')
  process.exit(2)
}
const out = args[outIndex + 1]
mkdirSync(out, { recursive: true })
const stateDir = join(out, 'state')
rmSync(stateDir, { recursive: true, force: true })
process.env.MARVIS_STATE_DIR = stateDir
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const config = normalizeConfig({ limiterEnabled: false, budgetEnabled: false })
const checks = []
const record = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) })

function serve(routes) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const path = new URL(req.url, 'http://127.0.0.1').pathname
      const route = routes.find((r) => r.kind === 'exact' && r.path === path)
      if (!route) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
        return
      }
      await route.handler(req, res)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

const request = async (port, path, init = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...init })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text }
}

const real = createWebRoutes({ config, home, env: process.env })
const { server, port } = await serve(real)
try {
  const summary = await request(port, `${WEB_ROUTE_PREFIX}/summary`)
  const snapshots = await request(port, `${WEB_ROUTE_PREFIX}/snapshots?days=7`)
  const usage = await request(port, `${WEB_ROUTE_PREFIX}/usage-days?days=7`)
  record('summary-200', summary.status === 200)
  record('snapshots-200', snapshots.status === 200)
  record('usage-days-200', usage.status === 200)
  record('content-type-json', [summary, snapshots, usage].every((r) => /application\/json/.test(r.headers.get('content-type') || '')))
  const post = await request(port, `${WEB_ROUTE_PREFIX}/summary`, { method: 'POST' })
  record('post-405-allow', post.status === 405 && /GET/.test(post.headers.get('allow') || ''))
  const evil = await new Promise((resolve) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: `${WEB_ROUTE_PREFIX}/summary`, headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode) })
    req.on('error', () => resolve(0))
    req.end()
  })
  record('host-403', evil === 403)
  let token = null
  try { token = (await resolveToken({ config, home, env: process.env })).token } catch {}
  const leaked = token ? [summary.text, snapshots.text, usage.text].some((t) => t.includes(token)) : false
  record('no-secret-in-bodies', !leaked)
} finally {
  server.close()
}

// Second instance without credentials: routes must answer 200 with wallet:null (never 500).
const noTokenRoutes = createWebRoutes({
  config,
  home,
  env: process.env,
  deps: {
    resolveToken: async () => null,
    checkHealth: async () => ({ code: 0, agentReady: true }),
    getWallet: async () => null,
    peekWalletCache: () => null,
    accountStore: { active: () => null, list: () => [] },
  },
})
const second = await serve(noTokenRoutes)
try {
  const res = await request(second.port, `${WEB_ROUTE_PREFIX}/summary`)
  let body = null
  try { body = JSON.parse(res.text) } catch {}
  record('no-token-200', res.status === 200 && body && body.wallet === null && body.connection && body.connection.state === 'no-token')
} finally {
  second.server.close()
}

const passed = checks.filter((c) => c.ok).length
const result = { scenario: 'ui-route-server', passed, total: checks.length, checks, at: new Date().toISOString() }
writeFileSync(join(out, 'ui-route-server.json'), JSON.stringify(result, null, 2) + '\n')
for (const check of checks) console.log(`${check.ok ? 'OK' : 'FAIL'} ${check.name}`)
console.log(`UI_ROUTE_SERVER_PASS ${passed}/${checks.length}`)
process.exit(passed === checks.length ? 0 : 1)
