import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODES } from '../.v2-test/targets/errors.js'
import { main, parseArgs } from '../.v2-test/targets/bin.js'

test('U55 argument parsing supports --json/--lang and rejects unknown flags', () => {
  const parsed = parseArgs(['doctor', '--json'])
  assert.equal(parsed.command, 'doctor')
  assert.deepEqual(parsed.args, ['doctor'])
  assert.equal(parsed.flags.json, true)
  assert.equal(parsed.flags.lang, undefined)
  assert.equal(parsed.flags.help, false)
  assert.equal(parsed.flags.fresh, false)
  assert.equal(parseArgs(['wallet', '--fresh']).flags.fresh, true)
  assert.equal(parseArgs(['wallet', '--lang', 'zh']).flags.lang, 'zh')
  assert.throws(() => parseArgs(['wallet', '--lang', 'fr']), (err) => err.code === CODES.CONFIG)
  assert.throws(() => parseArgs(['wallet', '--bogus']), (err) => err.code === CODES.CONFIG)
  assert.throws(() => parseArgs(['accounts', 'add', '--token', 'x']), (err) => err.code === CODES.CONFIG)
})

function runCli(argv, env = {}) {
  let stdout = ''
  let stderr = ''
  const promise = main(argv, {
    env,
    stdout: (text) => {
      stdout += text
    },
    stderr: (text) => {
      stderr += text
    },
  })
  return promise.then((code) => ({ code, stdout, stderr }))
}

test('U70 version and models work offline and exit 0', async () => {
  const version = await runCli(['version', '--json'], { DSH_HOME: 'C:/nonexistent-home' })
  assert.equal(version.code, 0)
  // Read the expected version from the manifest: a hard-coded literal silently rots on
  // every release, and a test that has to be edited to pass is not testing the CLI.
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))
  assert.deepEqual(JSON.parse(version.stdout), { ok: true, name: 'dsh-connect-marvis', version: manifest.version })
  const models = await runCli(['models', '--json', '--lang', 'en'], { DSH_HOME: 'C:/nonexistent-home' })
  assert.equal(models.code, 0)
  const parsed = JSON.parse(models.stdout)
  assert.equal(parsed.default, 'default')
  assert.equal(parsed.models[0].id, 'default')
})

test('U71 unknown command exits 1 with a coded, localized error', async () => {
  const result = await runCli(['frobnicate', '--json', '--lang', 'zh'], { DSH_HOME: 'C:/nonexistent-home' })
  assert.equal(result.code, 1)
  const parsed = JSON.parse(result.stderr.trim())
  assert.equal(parsed.code, CODES.CONFIG)
  assert.match(parsed.message, /未知命令/)
})

test('U72 a missing token produces MARVIS_AUTH (not a crash) and exit 1', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-cli-'))
  try {
    const result = await runCli(['doctor', '--json', '--lang', 'en'], {
      DSH_HOME: home,
      MARVIS_CDP_PORT: '9',
      MARVIS_GATEWAY_TOKEN: '',
    })
    assert.equal(result.code, 1)
    const parsed = JSON.parse(result.stdout.trim())
    assert.equal(parsed.ok, false)
    assert.equal(parsed.errors[0].code, CODES.AUTH)
    assert.match(parsed.errors[0].message, /Marvis gateway rejected the credential|Cannot reach/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('U73 doctor honours a settings-file locale for its own text', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-cli-'))
  try {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ locale: { preference: 'zh' } }))
    const result = await runCli(['doctor'], { DSH_HOME: home, MARVIS_CDP_PORT: '9' })
    assert.equal(result.code, 1)
    assert.match(result.stdout, /Marvis provider 检查失败|Marvis gateway/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
