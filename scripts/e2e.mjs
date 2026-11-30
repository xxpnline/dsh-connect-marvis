#!/usr/bin/env node
import { homedir } from 'node:os'
/**
 * M4 E2E: install → dump-config → real Q&A → remove → reinstall → fresh-profile replay,
 * with desktop profile integrity checked before/after. Real gateway, no stubs.
 *
 * Prints `E2E_PASS 6/6` (or E2E_FAIL) and writes artifacts/e2e/{e2e.log,e2e.json}.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const DSH = process.env.DSH || 'H:/deepseek/DeepSeek Harness.exe'
const BIN_JS = process.env.BIN || 'H:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
const P = process.env.P || 'H:/DeepSeek Harness/plugins/dsh-connect-marvis'
const HOME = process.env.DSH_HOME || path.join(homedir(), '.dsh')
const A = process.env.A || 'H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/e2e'
const PROFILE = 'marvis-e2e'
const PROFILE_DIR = path.join(HOME, 'profiles', PROFILE)
const TEMPLATE = path.join(HOME, 'profiles', 'headless')
const SHIM = 'H:/DeepSeek Harness/.dsh-tmp/marvis-gate0/pnpm-shim'
const E2E_STATE = process.env.MARVIS_STATE_DIR || path.join(A, 'state-e2e')
if (!process.env.MARVIS_STATE_DIR) fs.rmSync(E2E_STATE, { recursive: true, force: true })

const PATCH = `# ${PROFILE}: E2E profile for dsh-connect-marvis. No cloud LLM key needed.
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

fs.mkdirSync(A, { recursive: true })
const LOG = path.join(A, 'e2e.log')
fs.writeFileSync(LOG, '')
const log = (line) => {
  console.log(line)
  fs.appendFileSync(LOG, line + '\n')
}

function ensureShim() {
  const cmd = path.join(SHIM, 'pnpm.cmd')
  if (fs.existsSync(cmd)) return
  fs.mkdirSync(SHIM, { recursive: true })
  fs.writeFileSync(
    cmd,
    '@echo off\r\n"H:\\NodeJS\\node.exe" "C:\\Users\\NORMAN\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\pnpm\\bin\\pnpm.cjs" %*\r\n',
  )
}

function env() {
  const sep = process.platform === 'win32' ? ';' : ':'
  return {
    ...process.env,
    PATH: SHIM + sep + (process.env.PATH || ''),
    DSH_HOME: HOME,
    // Isolate budget/limiter state so a prior day's accumulated usage cannot make the
    // real Q&A fail with QUOTA while the suite itself is what is being tested.
    MARVIS_STATE_DIR: E2E_STATE,
  }
}

function run(label, cmd, args, timeout = 240000) {
  const started = Date.now()
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, env: env(), maxBuffer: 32 * 1024 * 1024 })
  const out = {
    label,
    code: r.status ?? (r.error ? -1 : 0),
    ms: Date.now() - started,
    stdout: (r.stdout || '').trim(),
    stderr: (r.stderr || '').trim(),
  }
  log(`[${label}] EXIT=${out.code} ${out.ms}ms`)
  if (out.stdout) log(`[${label}] OUT ${out.stdout.slice(0, 400).replace(/\n/g, ' | ')}`)
  if (out.stderr) log(`[${label}] ERR ${out.stderr.slice(0, 400).replace(/\n/g, ' | ')}`)
  return out
}

const dsh = (label, args, timeout) => run(label, DSH, [BIN_JS, ...args], timeout)
const cli = (label, args) => run(label, process.execPath, [path.join(P, 'lib', 'bin.js'), ...args])

function resetProfile() {
  fs.rmSync(PROFILE_DIR, { recursive: true, force: true })
  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  for (const file of ['cordis.yml', 'pnpm-workspace.yaml']) {
    fs.copyFileSync(path.join(TEMPLATE, file), path.join(PROFILE_DIR, file))
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(TEMPLATE, 'package.json'), 'utf8'))
  pkg.name = `dsh-profile-${PROFILE}`
  fs.writeFileSync(path.join(PROFILE_DIR, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  fs.writeFileSync(path.join(PROFILE_DIR, 'cordis.patch.yml'), PATCH)
}

function mentionsDump() {
  const r = dsh('dump', ['--profile', PROFILE, '--dump-config'], 180000)
  if (r.code !== 0) return { ok: false, count: 0, r }
  const count = (r.stdout.match(/dsh-connect-marvis/g) || []).length
  log(`[dump] mentions=${count}`)
  return { ok: true, count, r }
}

function ask(label) {
  // Single-digit arithmetic: the expected token is stable across Marvis model picks,
  // unlike "reply with exactly N characters" (observed: 收到 / 确认回复 / 确认回复收到).
  const r = dsh(label, ['--profile', PROFILE, '只回复数字：2+2 等于几？'], 240000)
  const text = r.stdout.replace(/\r/g, '').trim()
  log(`[${label}] ANSWER=${text}`)
  return { ok: r.code === 0 && /(^|\D)4(\D|$)/.test(text), text, r }
}

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function walletFresh(label) {
  const r = cli(label, ['wallet', '--json', '--fresh'])
  try {
    return { ok: r.code === 0, wallet: JSON.parse(r.stdout), r }
  } catch {
    return { ok: false, wallet: null, r }
  }
}

const results = []
const step = (name, ok, detail) => {
  results.push({ name, ok, detail })
  log(`RESULT ${name} ${ok ? 'PASS' : 'FAIL'}${detail ? ' ' + detail : ''}`)
}

// E05 baseline first: desktop hash before any mutation
const baseline = fs
  .readFileSync('H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/gate0/desktop-baseline.txt', 'utf8')
  .match(/desktop\/[a-z.-]+\.ya?ml|desktop\/package\.json/g)
const desktopFiles = ['package.json', 'cordis.patch.yml']
const desktopBefore = desktopFiles.map((f) => sha(path.join(HOME, 'profiles', 'desktop', f)))

// E01 fresh profile + add + dump
resetProfile()
ensureShim()
const e01add = dsh('E01-add', ['plugin', '--profile', PROFILE, 'add', P])
const e01dump = mentionsDump()
step('E01', e01add.code === 0 && e01dump.ok && e01dump.count >= 1, `add=${e01add.code} mentions=${e01dump.count}`)

// E02 installed CLI doctor
const e02doctor = cli('E02-doctor', ['doctor', '--json'])
let e02ok = e02doctor.code === 0
try {
  const j = JSON.parse(e02doctor.stdout)
  e02ok = e02ok && j.ok === true && j.gateway.reachable === true && j.gateway.agentReady === true
  log(`[E02] ok=${j.ok} reachable=${j.gateway.reachable} agentReady=${j.gateway.agentReady} masked=${j.gateway.maskedToken}`)
} catch {
  e02ok = false
}
step('E02', e02ok)

// E03 real Q&A with wallet before/after
const w1 = walletFresh('E03-wallet-before')
const e03 = ask('E03-headless')
const w2 = walletFresh('E03-wallet-after')
const charged =
  w1.wallet && w2.wallet ? Number(w1.wallet.avail) > Number(w2.wallet.avail) : false
step('E03', e03.ok && charged, `answer=${e03.text.slice(0, 40)} avail ${w1.wallet?.avail}→${w2.wallet?.avail}`)

// E04 remove → no mentions → reinstall → mentions → answer again
const e04rm = dsh('E04-remove', ['plugin', '--profile', PROFILE, 'remove', 'dsh-connect-marvis'])
const e04dumpEmpty = mentionsDump()
const e04add = dsh('E04-readd', ['plugin', '--profile', PROFILE, 'add', P])
const e04dumpBack = mentionsDump()
const e04ask = ask('E04-headless-again')
step(
  'E04',
  e04rm.code === 0 && e04dumpEmpty.count === 0 && e04add.code === 0 && e04dumpBack.count >= 1 && e04ask.ok,
  `rm=${e04rm.code} empty=${e04dumpEmpty.count} add=${e04add.code} back=${e04dumpBack.count}`,
)

// E05 desktop untouched
const desktopAfter = desktopFiles.map((f) => sha(path.join(HOME, 'profiles', 'desktop', f)))
step(
  'E05',
  desktopBefore.every((h, i) => h === desktopAfter[i]) && baseline.length >= 2,
  `sha ${desktopBefore.map((h) => h.slice(0, 8)).join(',')}`,
)

// E06 delete profile, recreate from template, add, real answer
resetProfile()
const e06add = dsh('E06-add', ['plugin', '--profile', PROFILE, 'add', P])
const e06dump = mentionsDump()
const e06ask = ask('E06-headless')
step('E06', e06add.code === 0 && e06dump.count >= 1 && e06ask.ok, `add=${e06add.code} mentions=${e06dump.count}`)

const passed = results.filter((r) => r.ok).length
const report = { passed, total: results.length, results, at: new Date().toISOString() }
fs.writeFileSync(path.join(A, 'e2e.json'), JSON.stringify(report, null, 2))
log(`E2E_${passed === 6 ? 'PASS' : 'FAIL'} ${passed}/6`)
process.exitCode = passed === 6 ? 0 : 1
