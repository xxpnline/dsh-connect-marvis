#!/usr/bin/env node
/**
 * Six-tab CONTENT acceptance for the Marvis settings console (v0.8), zero dependencies.
 *
 * Scope: only the six console tabs. Composer capsule / model gating / off-paint parity
 * live in ui-browser.mjs and are deliberately not touched here.
 *
 *   node scripts/ui-tabs-check.mjs <token> [--port 17801]
 *   node scripts/ui-tabs-check.mjs <token> --port 17801 --cdp-port 9335 --out <dir>
 *
 * Flow:
 *   1. CDP at http://127.0.0.1:9335 (spawns headless Chrome with a temp profile only when
 *      nothing answers there). Every run creates a FRESH target with
 *      `PUT /json/new?about:blank` and closes it with `GET /json/close/<id>`.
 *      Reusing a target lets injected scripts pile up across runs and produces fake green
 *      results, so a fresh target is mandatory.
 *   2. Loads http://127.0.0.1:<port>/?token=<token> and opens the console through the real
 *      entry path: [aria-label="打开侧边栏"] -> [aria-label="账号菜单"] ->
 *      [role="menuitem"] whose text starts with 设置 -> the "Marvis" button in
 *      [role="dialog"].
 *   3. Clicks 总览 / 账号池 / 模型 / 能力 / 云端账号 / 诊断 in order. Per tab it asserts the console
 *      switched to that tab and that the tab body contains at least one
 *      [data-dsh-ui^="marvis-card-"] or a non-empty text block, then prints the first
 *      120 chars of that tab's visible text.
 *   4. Asserts Runtime.exceptionThrown stayed at 0 for the whole run.
 *   5. Writes one Page.captureScreenshot PNG per tab to
 *      .dsh-tmp/marvis-plan/artifacts/ui-v04-tabs/<tab-id>.png (base64 written directly,
 *      no image dependency).
 *
 * Screenshot names use the ASCII tab id (overview/accounts/models/capabilities/cloud/diagnostics);
 * each log line also carries the Chinese label.
 *
 * Last line: `UI_TABS_PASS <tabs>` or `UI_TABS_FAIL <failed-tabs>`; exit code 1 on failure.
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')

const TABS = [
  { id: 'overview', label: '总览' },
  { id: 'accounts', label: '账号池' },
  { id: 'models', label: '模型' },
  { id: 'capabilities', label: '能力' },
  { id: 'cloud', label: '云端账号' },
  { id: 'diagnostics', label: '诊断' },
]

// ---------------------------------------------------------------- arguments ---
const FLAGS = new Set(['--port', '--cdp-port', '--cdp-host', '--out', '--chrome'])
const argv = process.argv.slice(2)
const flagValue = (name, fallback) => {
  const index = argv.indexOf(name)
  return index >= 0 && index + 1 < argv.length && !String(argv[index + 1]).startsWith('--') ? argv[index + 1] : fallback
}
const positional = []
for (let i = 0; i < argv.length; i += 1) {
  if (FLAGS.has(argv[i])) { i += 1; continue }
  if (!argv[i].startsWith('--')) positional.push(argv[i])
}

const token = positional[0]
const port = Number(flagValue('--port', '17801'))
const cdpHost = flagValue('--cdp-host', '127.0.0.1')
const cdpPort = Number(flagValue('--cdp-port', '9335'))
const chromePath = flagValue('--chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe')
const outDir = resolve(flagValue('--out', join(ROOT, '.dsh-tmp', 'marvis-plan', 'artifacts', 'ui-v04-tabs')))

const USAGE = 'node scripts/ui-tabs-check.mjs <token> [--port 17801]'
if (!token || !Number.isFinite(port) || !Number.isFinite(cdpPort)) {
  process.stderr.write(`UI_TABS_FAIL usage: ${USAGE}\n`)
  console.log('UI_TABS_FAIL 5')
  process.exit(1)
}

const base = `http://127.0.0.1:${port}`
const appUrl = `${base}/?token=${encodeURIComponent(token)}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...parts) => console.log(...parts)

// --------------------------------------------------------------- CDP HTTP ---
function cdpRequest(pathname, method = 'GET') {
  return new Promise((res, rej) => {
    const req = http.request({ host: cdpHost, port: cdpPort, path: pathname, method }, (response) => {
      let data = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { data += chunk })
      response.on('end', () => res({ status: response.statusCode, text: data }))
    })
    req.setTimeout(6000, () => req.destroy(new Error(`CDP HTTP timeout: ${method} ${pathname}`)))
    req.on('error', rej)
    req.end()
  })
}

async function browserInfo() {
  try {
    const response = await cdpRequest('/json/version')
    return response.status === 200 ? JSON.parse(response.text) : null
  } catch {
    return null
  }
}

async function openTarget() {
  const response = await cdpRequest('/json/new?about:blank', 'PUT')
  if (response.status !== 200) throw new Error(`PUT /json/new -> HTTP ${response.status}`)
  const target = JSON.parse(response.text)
  if (!target || !target.id || !target.webSocketDebuggerUrl) throw new Error('PUT /json/new returned no target')
  return target
}

async function closeTarget(id) {
  const first = await cdpRequest(`/json/close/${id}`, 'GET').catch(() => null)
  if (first && /closing/i.test(first.text)) return true
  const second = await cdpRequest(`/json/close/${id}`, 'PUT').catch(() => null)
  return Boolean(second && /closing/i.test(second.text))
}

function killChrome(child) {
  if (!child || child.killed) return
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGKILL')
  } catch {
    try { child.kill() } catch { /* already gone */ }
  }
}

// ------------------------------------------------------------------- main ---
const results = TABS.map((tab) => ({
  id: tab.id, label: tab.label, ok: false, clicked: false, cards: 0, chars: 0,
  text: '', shot: null, reason: 'not run',
}))
const exceptions = []
let fatal = null
let chromeChild = null
let profileDir = null
let targetId = null
let ws = null

/** Attach to a target websocket and return a timeout-guarded CDP command sender. */
function attach(socket) {
  let seq = 0
  const pending = new Map()
  socket.onmessage = (event) => {
    let message = null
    try { message = JSON.parse(event.data) } catch { return }
    if (message.id && pending.has(message.id)) {
      const slot = pending.get(message.id)
      pending.delete(message.id)
      clearTimeout(slot.timer)
      slot.resolve(message)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params && message.params.exceptionDetails
      const text = (details && ((details.exception && details.exception.description) || details.text)) || 'exception'
      exceptions.push(String(text).split('\n')[0].slice(0, 240))
    }
  }
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP command timeout: ${method}`))
    }, 20000)
    pending.set(id, { resolve, reject, timer })
    try { socket.send(JSON.stringify({ id, method, params })) } catch (error) { reject(error) }
  })
}

let poolOk = false
let call = null
let evaluate = null
let waitFor = null

try {
  fs.mkdirSync(outDir, { recursive: true })

  // ---- 1. browser + fresh target -------------------------------------------
  let info = await browserInfo()
  if (!info) {
    profileDir = join(os.tmpdir(), `dsh-ui-tabs-${process.pid}-${Date.now()}`)
    fs.mkdirSync(profileDir, { recursive: true })
    log(`START spawning headless Chrome on :${cdpPort} (profile ${profileDir})`)
    chromeChild = spawn(chromePath, [
      '--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profileDir}`,
      '--no-first-run', '--disable-gpu', '--no-default-browser-check',
      '--window-size=1440,900', 'about:blank',
    ], { stdio: 'ignore', windowsHide: true })
    chromeChild.on('error', () => { /* surfaced by the wait below */ })
    for (let i = 0; i < 160 && !info; i += 1) {
      await sleep(250)
      info = await browserInfo()
    }
  } else {
    log(`START attaching to ${info.Browser || 'Chrome'} on :${cdpPort}`)
  }
  if (!info) throw new Error(`no CDP browser on ${cdpHost}:${cdpPort} (could not spawn ${chromePath})`)
  log(`CDP ${info.Browser || 'Chrome'} @ ${cdpHost}:${cdpPort}`)

  const target = await openTarget()
  targetId = target.id
  log(`TARGET fresh ${target.id}`)

  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP websocket failed to open')) })
  call = attach(ws)

  evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (response.result && response.result.exceptionDetails) {
      throw new Error('evaluate threw: ' + String(response.result.exceptionDetails.text || '').slice(0, 200))
    }
    if (!response.result || !response.result.result) throw new Error('evaluate failed: ' + JSON.stringify(response).slice(0, 200))
    return response.result.result.value
  }
  waitFor = async (expression, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const value = await evaluate(expression)
        if (value) return value
      } catch { /* page may be navigating */ }
      await sleep(200)
    }
    return null
  }

  await call('Runtime.enable')
  await call('Page.enable')
  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  // ---- 2. load app ---------------------------------------------------------
  log(`URL  ${base}/?token=***`)
  const navigation = await call('Page.navigate', { url: appUrl })
  if (navigation.result && navigation.result.errorText) throw new Error('navigation failed: ' + navigation.result.errorText)

  await waitFor(`document.readyState === 'complete' && document.body && document.body.innerText.length > 50`, 30000)
  const bodyState = await evaluate(`(() => ({ len: document.body ? document.body.innerText.length : 0, text: document.body ? document.body.innerText.slice(0, 200) : '' }))()`)
  if (!bodyState || bodyState.len <= 50) throw new Error('app did not paint (body text ' + (bodyState ? bodyState.len : 'missing') + ' chars)')
  if (/重新登录|登录已过期|Invalid token|Unauthorized/i.test(bodyState.text)) {
    throw new Error('token rejected by the app: ' + bodyState.text.split('\n').find((line) => line.trim()).slice(0, 120))
  }
  // Let the web app finish its first hydration pass; opening the account menu while the
  // shell is still mounting makes the settings dialog disappear again a moment later.
  await sleep(3000)

  // ---- 3. open the Marvis console via the real entry path ------------------
  const sidebarButton = '[aria-label="打开侧边栏"]'
  const accountButton = '[aria-label="账号菜单"]'
  const settingsRoot = '[data-dsh-ui="marvis-settings"]'

  const clickUntil = async (finderExpression, readyExpression, attempts = 3, timeoutMs = 12000) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const clicked = await evaluate(`(() => { const el = ${finderExpression}; if (!el) return false; el.click(); return true })()`)
      if (clicked && await waitFor(readyExpression, timeoutMs)) return true
      await sleep(400)
    }
    return false
  }

  const openConsole = async () => {
    // The sidebar may already be open (state persisted between loads), so only click it when
    // the account menu is not reachable yet.
    await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sidebarButton)}); if (b && !document.querySelector(${JSON.stringify(accountButton)})) b.click(); return true })()`)
    await waitFor(`!!document.querySelector(${JSON.stringify(accountButton)})`, 10000)

    const menu = await clickUntil(
      `document.querySelector(${JSON.stringify(accountButton)})`,
      `document.querySelectorAll('[role="menuitem"]').length > 0`,
      3, 10000,
    )
    // The menu label carries its shortcut ("设置 Ctrl + Alt + ,"), so match the prefix.
    const item = await clickUntil(
      `Array.from(document.querySelectorAll('[role="menuitem"]')).find((el) => (el.innerText || '').trim().indexOf(${JSON.stringify('设置')}) === 0)`,
      `!!document.querySelector('[role="dialog"]')`,
      3, 12000,
    )
    const marvis = await clickUntil(
      `Array.from(document.querySelectorAll('[role="dialog"] button')).find((el) => (el.innerText || '').trim() === ${JSON.stringify('Marvis')})`,
      `!!document.querySelector(${JSON.stringify(settingsRoot)})`,
      3, 20000,
    )
    let panel = Boolean(await waitFor(`!!document.querySelector(${JSON.stringify(settingsRoot)})`, 20000))
    if (panel) {
      // A late render pass can unmount the console right after it mounts; only accept it
      // once it has survived a quiet moment, otherwise the tab clicks run against nothing.
      await sleep(1500)
      panel = Boolean(await evaluate(`!!document.querySelector(${JSON.stringify(settingsRoot)}) && !!document.querySelector('[role="dialog"]')`))
    }
    return { menu, item, marvis, panel }
  }

  let opened = { menu: false, item: false, marvis: false, panel: false }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    opened = await openConsole()
    if (opened.menu && opened.item && opened.marvis && opened.panel) break
    log(`RETRY console did not stay mounted (attempt ${attempt + 1}: menu=${opened.menu} item=${opened.item} marvis=${opened.marvis} panel=${opened.panel})`)
    await sleep(800)
  }
  log(`OPEN settings menu=${opened.menu} item=${opened.item} marvis=${opened.marvis} panel=${opened.panel}`)
  if (!(opened.menu && opened.item && opened.marvis && opened.panel)) {
    throw new Error('settings console did not open (menu=' + opened.menu + ' item=' + opened.item + ' marvis=' + opened.marvis + ' panel=' + opened.panel + ')')
  }

  // ---- 4. drive the six tabs ----------------------------------------------
  for (const tab of TABS) {
    const result = results.find((entry) => entry.id === tab.id)
    const before = exceptions.length
    const tabSelector = `[data-dsh-ui="marvis-tab-${tab.id}"]`

    const clicked = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(settingsRoot)})
      if (!root) return false
      const button = root.querySelector(${JSON.stringify(tabSelector)}) ||
        Array.from(root.querySelectorAll('[role="tab"]')).find((el) => (el.innerText || '').trim() === ${JSON.stringify(tab.label)})
      if (!button) return false
      button.click()
      return true
    })()`)
    result.clicked = clicked === true

    const switched = Boolean(clicked) && Boolean(await waitFor(`(() => {
      const root = document.querySelector(${JSON.stringify(settingsRoot)})
      return !!root && root.getAttribute('data-tab') === ${JSON.stringify(tab.id)}
    })()`, 8000))
    if (switched) await waitFor(`(() => {
      const root = document.querySelector(${JSON.stringify(settingsRoot)})
      if (!root) return null
      const body = root.lastElementChild
      if (!body) return null
      const cards = root.querySelectorAll('[data-dsh-ui^="marvis-card-"]').length
      const text = (body.innerText || '').trim()
      return cards > 0 || text.length > 40 ? true : null
    })()`, 10000)
    await sleep(350)

    const measured = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(settingsRoot)})
      if (!root) return null
      const body = root.lastElementChild
      const cards = Array.from(root.querySelectorAll('[data-dsh-ui^="marvis-card-"]'))
      const raw = body ? (body.innerText || '') : ''
      const text = raw.split('\\n').map((line) => line.trim()).filter(Boolean).join(' ')
      const rect = root.getBoundingClientRect()
      return {
        dataTab: root.getAttribute('data-tab'),
        cards: cards.length,
        cardIds: cards.map((el) => el.getAttribute('data-card')),
        chars: text.length,
        text: text.slice(0, 120),
        panel: { w: Math.round(rect.width), h: Math.round(rect.height) },
      }
    })()`)

    let shot = null
    try {
      const shotResponse = await call('Page.captureScreenshot', { format: 'png' })
      if (shotResponse.result && shotResponse.result.data) {
        const buffer = Buffer.from(shotResponse.result.data, 'base64')
        const file = join(outDir, `${tab.id}.png`)
        fs.writeFileSync(file, buffer)
        shot = { file, bytes: buffer.length }
      }
    } catch { /* recorded as a failed screenshot below */ }

    result.cards = measured ? measured.cards : 0
    result.chars = measured ? measured.chars : 0
    result.text = measured ? measured.text : ''
    result.shot = shot
    result.exceptionsDelta = exceptions.length - before
    result.panel = measured ? measured.panel : null

    const contentOk = Boolean(measured && (measured.cards > 0 || measured.chars > 0))
    result.ok = Boolean(result.clicked && switched && contentOk && shot && shot.bytes > 0)
    result.reason = !result.clicked
      ? 'tab button not found/clickable'
      : !switched
        ? 'console did not switch to data-tab=' + tab.id
        : !contentOk
          ? 'no marvis-card-* and empty text block'
          : !shot
            ? 'screenshot failed'
            : ''

    const status = result.ok ? 'OK  ' : 'FAIL'
    log(`${status} tab ${tab.id} (${tab.label}) data-tab=${measured ? measured.dataTab : 'null'} cards=${result.cards} chars=${result.chars} exceptions+${result.exceptionsDelta} shot=${shot ? shot.bytes + 'B' : 'none'}${result.ok ? '' : ' reason=' + result.reason}`)
    log(`     text: ${result.text || '(empty)'}`)
  }

  // ---- 4b. account-pool console (v0.5) -----------------------------------
  // The pool tab must expose real affordances, not a read-only list. These markers are
  // the contract between lib/client.js and this check; if a refactor renames them the
  // console silently loses a button, so the check fails instead of drifting.
  const poolMarkers = [
    'marvis-pool-count', 'marvis-select-all', 'marvis-select-none', 'marvis-batch-test',
    'marvis-redetect', 'marvis-export', 'marvis-export-tokens', 'marvis-import-mode',
    'marvis-import-file', 'marvis-auto-switch', 'marvis-pool-stats',
    'marvis-switch-quota', 'marvis-switch-ratelimit',
  ]
  // The tab loop leaves the console on 诊断, so re-open the pool tab before probing.
  await evaluate('(() => { const btn = document.querySelector(\'[data-dsh-ui="marvis-settings"] [data-dsh-ui="marvis-tab-accounts"]\'); if (!btn) return false; btn.click(); return true })()')
  await waitFor('(() => { const root = document.querySelector(\'[data-dsh-ui="marvis-settings"]\'); return !!root && root.getAttribute(\'data-tab\') === \'accounts\' })()', 8000)
  await sleep(400)
  const poolExpression = [
    '(() => {',
    '  const root = document.querySelector(\'[data-dsh-ui="marvis-settings"]\');',
    '  if (!root) return null;',
    '  const markers = ' + JSON.stringify(poolMarkers) + ';',
    '  const found = markers.filter((m) => root.querySelector(\'[data-dsh-ui="\' + m + \'"]\'));',
    '  return { found, hasActivity: !!root.querySelector(\'[data-dsh-ui="marvis-activity"]\'), hasEmpty: !!root.querySelector(\'[data-dsh-ui="marvis-activity-empty"]\'), text: (root.innerText || \'\').slice(0, 200) };',
    '})()',
  ].join('\n')
  let poolState = null
  try {
    poolState = await evaluate(poolExpression)
  } catch (error) {
    log('WARN pool probe failed: ' + String(error && error.message).slice(0, 120))
  }
  poolOk = Boolean(poolState && poolState.found.length === poolMarkers.length && (poolState.hasActivity || poolState.hasEmpty))
  log('CHECK pool markers ' + (poolState ? poolState.found.length : 0) + '/' + poolMarkers.length +
    ' activity=' + (poolState ? poolState.hasActivity : false) + ' empty=' + (poolState ? poolState.hasEmpty : false))
  if (!poolOk && poolState) log('     pool text: ' + String(poolState.text).replace(/\s+/g, ' ').slice(0, 160))

  // ---- 5. exceptions -------------------------------------------------------
  log(`CHECK runtime-exceptions ${exceptions.length} (required 0)`)
  if (exceptions.length > 0) {
    for (const detail of exceptions.slice(0, 3)) log(`     exception: ${detail}`)
    let cleared = false
    for (const result of results) {
      if (result.ok) { result.ok = false; result.reason = 'Runtime.exceptionThrown during run'; cleared = true }
    }
    if (!cleared) log('     (run already red for other reasons)')
  }

  const shots = results.filter((result) => result.shot && result.shot.bytes > 0).length
  log(`CHECK screenshots ${shots}/${TABS.length} -> ${outDir}`)
} catch (error) {
  fatal = String(error && error.message ? error.message : error)
  console.error('ERROR ' + fatal)
  for (const result of results) {
    if (!result.ok) {
      result.reason = 'run aborted: ' + fatal
      if (!result.shot) result.chars = result.chars || 0
    }
  }
} finally {
  try { if (ws && ws.readyState === 1) ws.close() } catch { /* ignore */ }
  if (targetId) await closeTarget(targetId).catch(() => false)
  killChrome(chromeChild)
  if (chromeChild) await sleep(400)
  if (profileDir) { try { fs.rmSync(profileDir, { recursive: true, force: true }) } catch { /* ignore */ } }
}

// ---- verdict ---------------------------------------------------------------
const failed = results.filter((result) => !result.ok).length + (poolOk ? 0 : 1)
for (const result of results) {
  if (!result.ok) {
    console.log(`FAIL tab ${result.id} (${result.label}) ${result.reason}`)
  }
}
console.log(`TABS ${results.map((result) => `${result.id}:${result.ok ? 'ok' : 'fail'}`).join(' ')}`)
console.log(failed === 0 ? `UI_TABS_PASS ${TABS.length}` : `UI_TABS_FAIL ${failed}`)
process.exit(failed === 0 ? 0 : 1)
