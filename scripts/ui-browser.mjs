#!/usr/bin/env node
/**
 * v0.4 browser acceptance against a real marvis-ui web profile (default 17801) with
 * headless Chrome over CDP. Proves, in this order:
 *
 *   1. capsule gating   — hidden on a non-marvis selection, shown on the marvis row
 *   2. exact numbers    — capsule uses full grouped digits, never `9M`
 *   3. model label      — `Marvis · <model>` with the "no effort levels" title
 *   4. off/paint parity — a non-marvis row looks exactly like no registration at all
 *   5. settings page    — six tabs, account card, readable figures
 *   6. no exceptions    — `Runtime.exceptionThrown` count stays 0
 *
 *   node scripts/ui-browser.mjs --url "http://127.0.0.1:17801/?token=..." --out <dir>
 * Prints `UI_BROWSER_PASS n/n` and writes <out>/ui-browser.json.
 */
import fs from 'node:fs'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const args = process.argv.slice(2)
const valueOf = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : fallback
}
const out = valueOf('--out')
if (!out) { process.stderr.write('UI_BROWSER_FAIL usage: --out <dir> is required\n'); process.exit(2) }
const urlArg = valueOf('--url')
const base = urlArg ? new URL(urlArg).origin : valueOf('--base', 'http://127.0.0.1:17801')
const token = urlArg ? new URL(urlArg).searchParams.get('token') : valueOf('--token')
if (!token) { process.stderr.write('UI_BROWSER_FAIL usage: --url <token URL> or --token <token> is required\n'); process.exit(2) }
const chromePath = valueOf('--chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe')
const cdpPort = Number(valueOf('--cdp-port', '9334'))
const marvisRow = valueOf('--marvis-row', '省心组合')
const foreignRow = valueOf('--foreign-row', 'DeepSeek-V4.1-Flash')
const work = join(out, 'chrome-profile')
fs.mkdirSync(out, { recursive: true })
fs.rmSync(work, { recursive: true, force: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${work}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1440,900',
  `${base}/?token=${encodeURIComponent(token)}`,
], { stdio: 'ignore' })
const get = (path) => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${cdpPort}${path}`, (res) => {
    let data = ''
    res.on('data', (chunk) => (data += chunk))
    res.on('end', () => resolve(data))
  }).on('error', reject)
})

let target = null
for (let i = 0; i < 80 && !target; i += 1) {
  try {
    const list = JSON.parse(await get('/json/list'))
    target = list.find((item) => item.type === 'page' && String(item.url).startsWith(base))
  } catch { /* chrome still starting */ }
  if (!target) await sleep(250)
}
if (!target) { chrome.kill(); console.error('UI_BROWSER_FAIL no page target'); process.exit(1) }

const ws = new WebSocket(target.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
const exceptions = []
ws.onmessage = (event) => {
  const message = JSON.parse(event.data)
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id) }
  else if (message.method === 'Runtime.exceptionThrown') exceptions.push(String(message.params?.exceptionDetails?.exception?.description || message.params?.exceptionDetails?.text || 'exception'))
}
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
const evaluate = async (expression) => {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  const result = response.result?.result
  if (!result) throw new Error('evaluate failed: ' + JSON.stringify(response).slice(0, 300))
  return result.value
}
const shoot = async (name) => {
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  if (shot.result?.data) fs.writeFileSync(join(out, name), Buffer.from(shot.result.data, 'base64'))
}
const boxOf = (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } })()`)

await send('Runtime.enable')
await send('Page.enable')
await sleep(4000)

const modelTrigger = 'button[aria-label^="选择模型"]'
const pillSel = '[data-dsh-ui="marvis-pill"]'
const labelSel = '[data-dsh-ui="marvis-model-label"]'

/** Open the model menu and click the row whose title matches; false when absent. */
async function pickModel(title) {
  await evaluate(`document.querySelector(${JSON.stringify(modelTrigger)})?.click()`)
  await sleep(700)
  await evaluate(`Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => /^模型/.test(e.innerText || ''))?.click()`)
  await sleep(900)
  const clicked = await evaluate(`(() => { const b = Array.from(document.querySelectorAll('[role="menuitemradio"]')).find((e) => e.getAttribute('title') === ${JSON.stringify(title)}); if (!b) return false; b.click(); return true })()`)
  await sleep(2500)
  return clicked
}
const composerLines = `(() => { const b = document.querySelector(${JSON.stringify(modelTrigger)}); if (!b) return []; return (b.innerText || '').split('\\n').map((s) => s.trim()).filter(Boolean) })()`

// ---- 1+2: gating and exact digits on a foreign row, then on the marvis row ----
const foreignPicked = await pickModel(foreignRow)
const foreignState = await evaluate(`(() => { const pill = document.querySelector(${JSON.stringify(pillSel)}); const label = document.querySelector(${JSON.stringify(labelSel)}); return { pill: pill ? pill.innerText : null, label: label ? label.innerText : null } })()`)
await shoot('foreign-state.png')

// off/paint parity: with the label slot disabled the row must look identical
const injected = await send('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.__DCM_MODEL_LABEL_OFF__ = true' })
await send('Page.reload', { ignoreCache: true })
await sleep(4000)
const offLines = await evaluate(composerLines)
await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.result.identifier })
await send('Page.reload', { ignoreCache: true })
await sleep(4000)
const paintLines = await evaluate(composerLines)
const offPaintEqual = JSON.stringify(offLines) === JSON.stringify(paintLines) && offLines.length > 0

const marvisPicked = await pickModel(marvisRow)
let snapshot = null
for (let i = 0; i < 15; i += 1) {
  snapshot = await evaluate(`(() => { const pill = document.querySelector(${JSON.stringify(pillSel)}); const label = document.querySelector(${JSON.stringify(labelSel)}); const pr = pill ? pill.getBoundingClientRect() : null; const effort = Array.from(document.querySelectorAll('button')).find((e) => /^(High|Max|Low|Off)$/.test((e.innerText || '').trim())); return { pill: pill ? { text: pill.innerText, title: pill.getAttribute('title') || '', box: { x: Math.round(pr.x), y: Math.round(pr.y), width: Math.round(pr.width), height: Math.round(pr.height) } } : null, label: label ? { text: label.innerText, title: label.getAttribute('title') || '' } : null, effortRight: effort ? Math.round(effort.getBoundingClientRect().left) : null, tablist: Boolean(document.querySelector('[data-dsh-ui="marvis-tablist"]')) } })()`)
  if (snapshot.pill && snapshot.label) break
  await sleep(1000)
}
const pillBox = snapshot?.pill?.box || null
const labelBox = await boxOf(labelSel)
await shoot('pill-state.png')

// ---- 3+4+5: settings console ----
await evaluate(`document.querySelector('[aria-label="打开侧边栏"]')?.click()`)
await sleep(800)
await evaluate(`document.querySelector('[aria-label="账号菜单"]')?.click()`)
await sleep(900)
const menuOpened = await evaluate(`(() => { const b = Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => (e.textContent || '').indexOf('设置') === 0); if (!b) return false; b.click(); return true })()`)
await sleep(2500)
const navClicked = await evaluate(`(() => { const d = document.querySelector('[role="dialog"]'); if (!d) return false; const b = Array.from(d.querySelectorAll('button')).find((e) => (e.innerText || '').trim() === 'Marvis'); if (!b) return false; b.click(); return true })()`)
await sleep(2000)

const readConsole = `(() => {
  const root = document.querySelector('[data-dsh-ui="marvis-settings"]')
  if (!root) return null
  const tabs = Array.from(root.querySelectorAll('[data-dsh-ui^="marvis-tab-"]')).map((e) => (e.innerText || '').trim())
  const cards = Array.from(root.querySelectorAll('[data-dsh-ui^="marvis-card-"]')).map((e) => e.getAttribute('data-card'))
  const cardText = (id) => { const el = root.querySelector('[data-dsh-ui="marvis-card-' + id + '"]'); return el ? el.innerText : '' }
  return { text: root.innerText, tabs, cards, balance: cardText('balance'), account: cardText('account'), model: cardText('model'), days: cardText('days') }
})()`
const overview = await evaluate(readConsole)
const overviewBox = await boxOf('[data-dsh-ui="marvis-settings"]')
await shoot('settings-overview.png')

// each non-overview tab must render its own content without an exception
const tabProbe = {}
for (const tab of ['accounts', 'models', 'capabilities', 'cloud', 'diagnostics']) {
  const ok = await evaluate(`(() => { const b = document.querySelector('[data-dsh-ui="marvis-tab-${tab}"]'); if (!b) return false; b.click(); return true })()`)
  await sleep(900)
  const text = await evaluate(`document.querySelector('[data-dsh-ui="marvis-settings"]')?.innerText || ''`)
  tabProbe[tab] = { clicked: ok, chars: text.length }
  await shoot('tab-' + tab + '.png')
}
await evaluate(`document.querySelector('[data-dsh-ui="marvis-tab-overview"]')?.click()`)
await sleep(600)

const checks = [
  { name: 'gating-hidden-on-foreign-row', ok: foreignPicked === true && foreignState.pill === null, detail: foreignState },
  { name: 'gating-shown-on-marvis-row', ok: marvisPicked === true && Boolean(snapshot?.pill), detail: snapshot?.pill?.text || null },
  { name: 'pill-exact-grouped-digits', ok: Boolean(snapshot?.pill && /^MB · (\d{1,3}(,\d{3})+|—)$/.test(snapshot.pill.text)), detail: snapshot?.pill?.text || null },
  // Marvis exposes no effort levels, so the host's effort control is absent on that row:
  // the composer reads [capsule] [model label] [send]. Assert that cluster order.
  {
    name: 'pill-in-composer-right-cluster',
    ok: Boolean(
      pillBox && labelBox && pillBox.width > 0 &&
      (snapshot?.effortRight
        ? pillBox.x + pillBox.width <= snapshot.effortRight
        : pillBox.x + pillBox.width <= labelBox.x + 4),
    ),
    detail: { pill: pillBox, effortRight: snapshot?.effortRight, label: labelBox },
  },
  { name: 'model-label-brand', ok: Boolean(snapshot?.label && /^Marvis · /.test(snapshot.label.text) && /未提供推理强度|does not expose reasoning effort/.test(snapshot.label.title)), detail: snapshot?.label || null },
  { name: 'off-paint-equal', ok: offPaintEqual, detail: { off: offLines, paint: paintLines } },
  { name: 'settings-opened', ok: menuOpened === true && navClicked === true && Boolean(overviewBox) },
  { name: 'six-tabs', ok: Boolean(overview && overview.tabs.length === 6), detail: overview?.tabs || null },
  { name: 'account-card', ok: Boolean(overview && overview.cards.includes('account') && overview.account.length > 0), detail: overview?.account || null },
  { name: 'figures-grouped', ok: Boolean(overview && /\d{1,3}(,\d{3})+/.test(overview.balance)), detail: overview?.balance || null },
  { name: 'all-tabs-render', ok: Object.values(tabProbe).every((x) => x.clicked && x.chars > 40), detail: tabProbe },
  { name: 'no-runtime-exceptions', ok: exceptions.length === 0, detail: exceptions.slice(0, 3) },
  { name: 'artifacts', ok: ['foreign-state.png', 'pill-state.png', 'settings-overview.png', 'tab-accounts.png', 'tab-models.png', 'tab-capabilities.png', 'tab-cloud.png', 'tab-diagnostics.png'].every((f) => fs.existsSync(join(out, f))) },
]
const passed = checks.filter((check) => check.ok).length
const result = {
  scenario: 'ui-browser-v04', base, passed, total: checks.length, checks,
  screenshots: fs.readdirSync(out).filter((f) => f.endsWith('.png')).sort(),
  boundingBoxes: { pill: pillBox, label: labelBox, settings: overviewBox },
  at: new Date().toISOString(),
}
fs.writeFileSync(join(out, 'ui-browser.json'), JSON.stringify(result, null, 2) + '\n')
for (const check of checks) console.log(`${check.ok ? 'OK' : 'FAIL'} ${check.name}${check.detail && !check.ok ? ' ' + JSON.stringify(check.detail).slice(0, 200) : ''}`)
console.log(`UI_BROWSER_PASS ${passed}/${checks.length}`)
ws.close()
chrome.kill()
await sleep(300)
process.exit(passed === checks.length ? 0 : 1)
