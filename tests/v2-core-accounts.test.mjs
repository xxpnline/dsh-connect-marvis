/**
 * v2 core deep-dive regression suite — account store validation, masking, rotation readiness and import/export.
 *
 * Every test drives the real ported module through `.v2-test/targets/<module>.js`.
 * The suite is intentionally exhaustive: each branch, boundary, malformed-input and
 * error path gets a named test with concrete assertions derived from the shipped
 * implementation, not from a re-implementation inside the test file.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CODES, MarvisError, fromGatewayError, codeForStatus, toFailure } from '../.v2-test/targets/errors.js'
import { normalizeConfig, DEFAULTS as CONFIG_DEFAULTS, Config, envDefaults } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const NOW = Date.parse('2026-11-24T04:00:00.000Z')

// ---- shared helper: the first frame of a gateway turn (used by a few error tests) ----
function evt(data) {
  return { type: 'event', event: 'ag_ui_event', data }
}

import { ACCOUNTS_FILE, AUTH_BENCH_MS, AccountStore } from '../.v2-test/targets/accounts.js'
import { readState, writeState } from '../.v2-test/targets/state-store.js'
import { maskToken } from '../.v2-test/targets/tokens.js'

test("A100 ACCOUNTS_FILE and AUTH_BENCH_MS constants are stable", async () => {
assert.equal(ACCOUNTS_FILE, 'accounts.json')
  assert.equal(AUTH_BENCH_MS, 1800000)
})

test("A101 a fresh store has an empty account list", async () => {
const dir = tmpDir('marvis-accounts-')
  const store = new AccountStore({ home: dir, env: {} })
  assert.deepEqual(store.list(), [])
  assert.equal(store.active(), null)
})

test("A102 add requires a non-empty label", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(() => store.add({ label: '  ', host: '127.0.0.1', port: 1, token: 't' }), (e) => e.code === CODES.CONFIG)
  await assert.rejects(() => store.add({ host: '127.0.0.1', port: 1, token: 't' }), (e) => e.code === CODES.CONFIG)
})

test("A103 add trims the label", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: '  main  ', host: '127.0.0.1', port: 10123, token: 't' })
  assert.equal(a.label, 'main')
})

test("A104 add accepts only localhost and 127.0.0.1", async () => {
for (const host of ['127.0.0.1', 'LOCALHOST', ' localhost ']) {
    const dir = tmpDir()
    const store = new AccountStore({ home: dir, env: {} })
    const a = await store.add({ label: 'a', host, port: 10123, token: 't' })
    assert.match(a.host, /^(127\.0\.0\.1|localhost)$/)
  }
})

test("A105 add rejects remote hosts", async () => {
for (const host of ['0.0.0.0', 'example.com', '::1', '', null]) {
    const dir = tmpDir()
    const store = new AccountStore({ home: dir, env: {} })
    await assert.rejects(() => store.add({ label: 'a', host, port: 10123, token: 't' }), (e) => e.code === CODES.CONFIG)
  }
})

test("A106 add validates port range and integer-ness", async () => {
for (const port of [0, -1, 65536, 1.5, 'x', null]) {
    const dir = tmpDir()
    const store = new AccountStore({ home: dir, env: {} })
    await assert.rejects(() => store.add({ label: 'a', host: '127.0.0.1', port, token: 't' }), (e) => e.code === CODES.CONFIG)
  }
})

test("A107 add accepts port boundaries 1 and 65535", async () => {
for (const port of [1, 65535, '8080']) {
    const dir = tmpDir()
    const store = new AccountStore({ home: dir, env: {} })
    const a = await store.add({ label: 'a', host: '127.0.0.1', port, token: 't' })
    assert.equal(a.port, Number(port))
  }
})

test("A108 add requires a non-empty token", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(() => store.add({ label: 'a', host: '127.0.0.1', port: 1, token: '  ' }), (e) => e.code === CODES.CONFIG)
})

test("A109 add trims the token and records tokenSource", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: '  tok  ', tokenSource: 'env' })
  const raw = readState(store.file, {})
  assert.equal(raw.accounts[0].token, 'tok')
  assert.equal(raw.accounts[0].tokenSource, 'env')
})

test("A110 add defaults tokenSource to manual", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  assert.equal(readState(store.file, {}).accounts[0].tokenSource, 'manual')
})

test("A111 add rejects duplicate labels", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await assert.rejects(() => store.add({ label: 'a', host: 'localhost', port: 2, token: 't2' }), (e) => e.code === CODES.CONFIG && /already exists/.test(e.detail))
})

test("A112 add creates a generated id and sets the first account active", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  assert.match(a.id, /^acc_[0-9a-f]{12}$/)
  assert.equal(store.active().id, a.id)
})

test("A113 a second add does not change the active account", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  assert.equal(store.active().id, a.id)
  assert.notEqual(b.id, a.id)
})

test("A114 list masks tokens by default", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 'supersecret' })
  const listed = store.list()
  assert.equal(listed[0].token, maskToken('supersecret'))
  assert.ok(!JSON.stringify(listed).includes('supersecret'))
})

test("A115 list({mask:false}) returns the raw token", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 'supersecret' })
  assert.equal(store.list({ mask: false })[0].token, 'supersecret')
})

test("A116 use resolves by unique label", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  const chosen = await store.use('b')
  assert.equal(chosen.id, b.id)
  assert.equal(store.active().id, b.id)
})

test("A117 use resolves by id even when a label is identical to another id", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'x', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'y', host: '127.0.0.1', port: 2, token: 't2' })
  await store.use(b.id)
  assert.equal(store.active().id, b.id)
  await store.use(a.id)
  assert.equal(store.active().id, a.id)
})

test("A118 use rejects an empty ref", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(() => store.use(''), (e) => e.code === CODES.NO_ACCOUNT)
})

test("A119 use rejects an unknown ref", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(() => store.use('missing'), (e) => e.code === CODES.NO_ACCOUNT)
})

test("A120 use rejects an ambiguous label in hand-written state", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'one', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'two', host: '127.0.0.1', port: 2, token: 't2' })
  const raw = readState(store.file, {})
  raw.accounts[0].label = 'dup'
  raw.accounts[1].label = 'dup'
  writeState(store.file, raw)
  await assert.rejects(() => store.use('dup'), (e) => e.code === CODES.CONFIG && /ambiguous/.test(e.detail))
  assert.ok(a.id && b.id)
})

test("A121 remove needs force for the active account", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await assert.rejects(() => store.remove(a.id), (e) => e.code === CODES.CONFIG && /force/.test(e.detail))
  assert.equal(store.list().length, 1)
})

test("A122 remove with force clears activeId", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const removed = await store.remove(a.id, { force: true })
  assert.equal(removed.id, a.id)
  assert.deepEqual(store.list(), [])
  assert.equal(store.active(), null)
})

test("A123 remove a non-active account without force", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  await store.remove(b.id)
  assert.deepEqual(store.list().map((a) => a.label), ['a'])
})

test("A124 markOk sets lastOkAt, clears lastError and benchedUntil", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markError(a.id, { code: CODES.AUTH, message: 'bad' })
  await store.bench(a.id, 100000)
  await store.markOk(a.id)
  const raw = readState(store.file, {}).accounts[0]
  assert.ok(raw.lastOkAt)
  assert.equal(raw.lastError, null)
  assert.equal(raw.benchedUntil, 0)
})

test("A125 markOk stores a normalized wallet snapshot", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markOk(a.id, { avail: 10, total: 20, used: 5, status: 'ok' })
  assert.deepEqual(readState(store.file, {}).accounts[0].wallet, { avail: 10, total: 20, used: 5, status: 'ok' })
})

test("A126 markOk with no wallet preserves the previous wallet", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markOk(a.id, { avail: 10 })
  await store.markOk(a.id)
  assert.equal(readState(store.file, {}).accounts[0].wallet.avail, 10)
})

test("A127 markError never overwrites lastOkAt", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markOk(a.id)
  const ok = readState(store.file, {}).accounts[0].lastOkAt
  await store.markError(a.id, new Error('boom'))
  assert.equal(readState(store.file, {}).accounts[0].lastOkAt, ok)
})

test("A128 markError captures code, message and at", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markError(a.id, { code: CODES.AUTH, detail: 'bad token' })
  const e = readState(store.file, {}).accounts[0].lastError
  assert.equal(e.code, CODES.AUTH)
  assert.equal(e.message, 'bad token')
  assert.ok(e.at)
})

test("A129 markError prefers detail over message and truncates to 200 chars", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markError(a.id, { message: 'fallback', detail: 'x'.repeat(300) })
  assert.equal(readState(store.file, {}).accounts[0].lastError.message.length, 200)
})

test("A130 markError with a plain error uses MARVIS_ERROR code", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markError(a.id, new Error('plain'))
  assert.equal(readState(store.file, {}).accounts[0].lastError.code, 'MARVIS_ERROR')
})

test("A131 markError records only the error fields and leaves the credential field untouched", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 'supersecret' })
  await store.markError(a.id, { detail: 'error mentioning supersecret' })
  const raw = readState(store.file, {}).accounts[0]
  assert.equal(raw.token, 'supersecret', 'the account record itself keeps its token')
  assert.equal(raw.lastError.message, 'error mentioning supersecret')
  assert.equal(Object.keys(raw.lastError).sort().join(','), 'at,code,message')
})

test("A132 bench clamps negative and non-numeric durations to a zero-length ban from the current clock", async () => {
let clock = 5000
  const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {}, clock: () => clock })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.bench(a.id, -500)
  assert.equal(readState(store.file, {}).accounts[0].benchedUntil, 5000, 'Math.max(0, ms) is added to the clock, so the ban ends at the current instant')
  await store.bench(a.id, 'not-a-number')
  assert.equal(readState(store.file, {}).accounts[0].benchedUntil, 5000)
})

test("A133 bench uses the injected clock", async () => {
const dir = tmpDir()
  let clock = 1000
  const store = new AccountStore({ home: dir, env: {}, clock: () => clock })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.bench(a.id, 5000)
  assert.equal(readState(store.file, {}).accounts[0].benchedUntil, 6000)
})

test("A134 pickNext skips benched accounts", async () => {
const dir = tmpDir()
  let clock = 1000
  const store = new AccountStore({ home: dir, env: {}, clock: () => clock })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  await store.bench(a.id, 5000)
  assert.equal(store.pickNext({ now: 2000 }).id, b.id)
})

test("A135 pickNext skips excluded ids", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const b = await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  assert.equal(store.pickNext({ excludeIds: [a.id] }).id, b.id)
})

test("A136 pickNext returns null when every account is benched", async () => {
const dir = tmpDir()
  let clock = 1000
  const store = new AccountStore({ home: dir, env: {}, clock: () => clock })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.bench(a.id, 5000)
  assert.equal(store.pickNext({ now: 2000 }), null)
})

test("A137 pickNext returns an account whose bench just expired", async () => {
const dir = tmpDir()
  let clock = 1000
  const store = new AccountStore({ home: dir, env: {}, clock: () => clock })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.bench(a.id, 5000)
  assert.equal(store.pickNext({ now: 6000 }).id, a.id)
})

test("A138 exportAll omits tokens by default but keeps masked values", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 'supersecret' })
  const out = store.exportAll()
  assert.equal(out.format, 'dsh-connect-marvis/accounts')
  assert.equal(out.version, 1)
  assert.equal(out.activeLabel, 'a')
  assert.equal(out.accounts[0].tokenMasked, maskToken('supersecret'))
  assert.equal('token' in out.accounts[0], false)
})

test("A139 exportAll({includeTokens:true}) includes raw tokens", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 'supersecret' })
  const out = store.exportAll({ includeTokens: true })
  assert.equal(out.accounts[0].token, 'supersecret')
  assert.equal('tokenMasked' in out.accounts[0], false)
})

test("A140 exportAll reflects the active label", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.add({ label: 'b', host: '127.0.0.1', port: 2, token: 't2' })
  await store.use('b')
  assert.equal(store.exportAll().activeLabel, 'b')
})

test("A141 importAll rejects an empty payload", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  for (const payload of [null, {}, { accounts: [] }, 'x']) {
    await assert.rejects(() => store.importAll(payload), (e) => e.code === CODES.CONFIG)
  }
})

test("A142 importAll rejects an unknown mode", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await assert.rejects(() => store.importAll({ accounts: [{ token: 't' }] }, { mode: 'bad' }), (e) => e.code === CODES.CONFIG)
})

test("A143 importAll imports valid rows and counts them", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const r = await store.importAll({ accounts: [
    { label: 'a', host: '127.0.0.1', port: 1, token: 't1' },
    { label: 'b', host: 'localhost', port: 2, token: 't2' },
  ] })
  assert.equal(r.added, 2)
  assert.equal(r.skipped, 0)
  assert.equal(r.failed.length, 0)
  assert.equal(r.total, 2)
  assert.equal(store.list().length, 2)
})

test("A144 importAll skips rows without a token in merge mode", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const r = await store.importAll({ accounts: [{ label: 'a', host: '127.0.0.1', port: 1 }, { label: 'b', host: '127.0.0.1', port: 2, token: 't' }] })
  assert.equal(r.added, 1)
  assert.equal(r.skipped, 1)
  assert.match(r.failed[0].reason, /no token/) 
})

test("A145 importAll skips duplicate labels in merge mode", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const r = await store.importAll({ accounts: [{ label: 'a', host: '127.0.0.1', port: 2, token: 't2' }] })
  assert.equal(r.added, 0)
  assert.equal(r.skipped, 1)
})

test("A146 importAll replace mode clears the old pool first", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'old', host: '127.0.0.1', port: 1, token: 't' })
  const r = await store.importAll({ accounts: [{ label: 'new', host: '127.0.0.1', port: 2, token: 't2' }] }, { mode: 'replace' })
  assert.equal(r.added, 1)
  assert.deepEqual(store.list().map((a) => a.label), ['new'])
})

test("A147 importAll generates labels for token-only rows", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const r = await store.importAll({ accounts: [{ host: '127.0.0.1', port: 1, token: 't' }] })
  assert.equal(r.added, 1)
  assert.equal(store.list()[0].label, 'imported-1')
})

test("A148 importAll records invalid rows in failed instead of throwing", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  const r = await store.importAll({ accounts: [{ label: 'bad', host: 'remote', port: 1, token: 't' }] })
  assert.equal(r.added, 0)
  assert.equal(r.failed.length, 1)
  assert.equal(r.failed[0].label, 'bad')
})

test("A149 importAll sets tokenSource=import on imported rows", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.importAll({ accounts: [{ label: 'a', host: '127.0.0.1', port: 1, token: 't' }] })
  assert.equal(readState(store.file, {}).accounts[0].tokenSource, 'import')
})

test("A150 account fields have the documented initial values", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const rawState = readState(store.file, {})
  const raw = rawState.accounts[0]
  assert.equal(rawState.version, 1, 'version lives on the state object, not the account record')
  assert.equal(raw.lastOkAt, null)
  assert.equal(raw.lastError, null)
  assert.equal(raw.wallet, null)
  assert.equal(raw.benchedUntil, 0)
})

test("A151 a corrupt accounts.json is reported as STATE_CORRUPT", async () => {
  // Not "reads as empty": an accounts field of the wrong type must be reported, because the next
  // write would persist the empty list over whatever the file used to hold.
  const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  writeState(store.file, { accounts: 'not-an-array' })
  assert.throws(() => store.list(), (err) => err.code === 'MARVIS_STATE_CORRUPT')
})

test("A151b a write refuses to overwrite a wrong-shaped accounts file", async () => {
  const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  writeState(store.file, { accounts: 'not-an-array' })
  await assert.rejects(
    () => store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' }),
    (err) => err.code === 'MARVIS_STATE_CORRUPT',
  )
  const after = JSON.parse(readFileSync(store.file, 'utf8'))
  assert.equal(after.accounts, 'not-an-array', 'the damaged field must be left as it was')
})

test("A152 markOk with injected clock uses ISO timestamps", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {}, clock: () => NOW })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await store.markOk(a.id)
  assert.equal(readState(store.file, {}).accounts[0].lastOkAt, new Date(NOW).toISOString())
})

test("A153 store file lives under <home>/marvis/accounts.json", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  assert.equal(store.file, join(dir, 'marvis', 'accounts.json'))
})

test("A154 MARVIS_STATE_DIR overrides the state location", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: tmpDir(), env: { MARVIS_STATE_DIR: dir } })
  assert.equal(store.file, join(dir, 'accounts.json'))
})

test("A155 concurrent adds serialize and keep unique labels", async () => {
const dir = tmpDir()
  // The invariant is "ten adds all land", not "in five seconds". Under an oversubscribed box a
  // 5 s deadline fired after 39 s of wall clock and failed a correct implementation.
  const store = new AccountStore({ home: dir, env: {}, lockTimeoutMs: 120000 })
  await Promise.all(Array.from({ length: 10 }, (_, i) => store.add({ label: 'a' + i, host: '127.0.0.1', port: 1, token: 't' })))
  assert.equal(store.list().length, 10)
})

test("A156 concurrent markError on the same account keeps the last error", async () => {
const dir = tmpDir()
  // Same reasoning as A155: the assertion is about which error survives, not about latency.
  const store = new AccountStore({ home: dir, env: {}, lockTimeoutMs: 120000 })
  const a = await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  await Promise.all([store.markError(a.id, { code: 'A' }), store.markError(a.id, { code: 'B' })])
  assert.ok(['A', 'B'].includes(readState(store.file, {}).accounts[0].lastError.code))
})

test("A157 list returns a fresh array on each call", async () => {
const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  await store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' })
  const list = store.list()
  list.length = 0
  assert.equal(store.list().length, 1)
})

test('A151c a null accounts field is corrupt and a write leaves it alone', async () => {
  // Same rule as A151/A151b, for the value that slips past a `!= null` style guard.
  const dir = tmpDir()
  const store = new AccountStore({ home: dir, env: {} })
  writeState(store.file, { accounts: null })
  assert.throws(() => store.list(), (err) => err.code === "MARVIS_STATE_CORRUPT")
  await assert.rejects(
    () => store.add({ label: 'a', host: '127.0.0.1', port: 1, token: 't' }),
    (err) => err.code === "MARVIS_STATE_CORRUPT",
  )
  const after = JSON.parse(readFileSync(store.file, "utf8"))
  assert.equal(after.accounts, null, "the damaged field must be left as it was")
})

// ---- end of generated suite ----
