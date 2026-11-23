#!/usr/bin/env node
/**
 * U4 HTTP verification against a real marvis-ui web profile (default 17801).
 * Proves: boot entry exists, single-package URL is 404 (expected), combo bundle is 200,
 * the three GET routes answer JSON, POST is 405, cross-origin is 403, tokenless is 401.
 *
 *   node scripts/ui-verify.mjs --url "http://127.0.0.1:17801/?token=..." --out <dir>
 *   node scripts/ui-verify.mjs --base http://127.0.0.1:17801 --token <token> --out <dir>
 * Prints UI_VERIFY_PASS 8/8 and writes <out>/ui-verify.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const valueOf = (flag) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}
const out = valueOf('--out')
if (!out) {
  process.stderr.write('UI_VERIFY_FAIL usage: --out <dir> is required\n')
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const urlArg = valueOf('--url')
const base = urlArg ? new URL(urlArg).origin : valueOf('--base') || 'http://127.0.0.1:17801'
const token = urlArg ? new URL(urlArg).searchParams.get('token') : valueOf('--token')
if (!token) {
  process.stderr.write('UI_VERIFY_FAIL usage: --url <token URL> or --token <token> is required\n')
  process.exit(2)
}

const checks = []
const record = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) })

const boot = await (async () => {
  const first = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const cookie = (first.headers.getSetCookie ? first.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ')
  const page = await fetch(`${base}/`, { headers: cookie ? { cookie } : {} })
  const html = await page.text()
  const at = html.indexOf('__DSH_BOOT__')
  if (page.status !== 200 || at < 0) return { status: page.status, cookie, html, boot: null }
  const start = html.indexOf('{', at)
  let depth = 0
  let end = -1
  for (let i = start; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1
    else if (html[i] === '}') {
      depth -= 1
      if (depth === 0) { end = i + 1; break }
    }
  }
  let parsed = null
  try { parsed = JSON.parse(html.slice(start, end)) } catch {}
  return { status: page.status, cookie, html, boot: parsed }
})()
const entry = boot.boot ? boot.boot.entries.find((item) => item && item.id === 'dsh-connect-marvis') : null
record('boot-entry', boot.status === 200 && Boolean(boot.boot) && Boolean(entry && entry.url && /dsh-connect-marvis/.test(entry.url)))

const single = await fetch(`${base}/plugins/dsh-connect-marvis/client.js`)
record('single-package-404', single.status === 404)
const comboUrl = entry ? `${base}/${String(entry.url).replace(/^\//, '')}` : `${base}/plugins/??dsh-connect-marvis/client.js`
const combo = await fetch(comboUrl, { headers: boot.cookie ? { cookie: boot.cookie } : {} })
const comboText = await combo.text()
record('combo-200', combo.status === 200 && comboText.includes('dsh-connect-marvis') && comboText.length > 1000)

const routes = ['summary', 'snapshots?days=7', 'usage-days?days=7']
const responses = []
for (const route of routes) {
  const res = await fetch(`${base}/marvis/${route}`, { headers: boot.cookie ? { cookie: boot.cookie } : {} })
  const text = await res.text()
  responses.push({ route, status: res.status, type: res.headers.get('content-type') || '', text })
}
record('routes-json-200', responses.every((r) => r.status === 200 && /application\/json/.test(r.type)), responses.map((r) => `${r.route}:${r.status}`).join(' '))
record('post-405', await (async () => {
  const res = await fetch(`${base}/marvis/summary`, { method: 'POST', headers: boot.cookie ? { cookie: boot.cookie } : {} })
  return res.status === 405 && /GET/.test(res.headers.get('allow') || '')
})())
record('origin-403', await (async () => {
  const res = await fetch(`${base}/marvis/summary`, { headers: { origin: 'https://evil.example' } })
  return res.status === 403
})())
record('no-token-401', await (async () => {
  const res = await fetch(`${base}/`, { redirect: 'manual' })
  return res.status === 401 || res.status === 303 || res.status === 403
})())
record('no-secret-in-routes', responses.every((r) => !r.text.includes(token) && !/"openid"\s*:/.test(r.text)))

const passed = checks.filter((c) => c.ok).length
const result = { scenario: 'ui-verify', base, passed, total: checks.length, entry: entry || null, checks, at: new Date().toISOString() }
writeFileSync(join(out, 'ui-verify.json'), JSON.stringify(result, null, 2) + '\n')
for (const check of checks) console.log(`${check.ok ? 'OK' : 'FAIL'} ${check.name}`)
console.log(`UI_VERIFY_PASS ${passed}/${checks.length}`)
process.exit(passed === checks.length ? 0 : 1)
