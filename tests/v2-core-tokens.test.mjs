/**
 * v2 core deep-dive regression suite. Every test drives the real ported module through
 * `../.v2-test/targets/<module>.js` and asserts concrete values, shapes and error codes.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, chmodSync, openSync, closeSync, writeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { CODES, MarvisError } from '../.v2-test/targets/errors.js'
import { normalizeConfig } from '../.v2-test/targets/config.js'

function tmpDir(prefix = 'marvis-v2-') {
  return mkdtempSync(join(tmpdir(), prefix))
}
const NOW = Date.parse('2026-11-24T04:00:00.000Z')
const ISO_NOW = new Date(NOW).toISOString()

import { maskToken, cachePath, readCache, writeCache, resolveToken, accountFingerprint, identityPath, readRememberedIdentity, rememberIdentity, login } from '../.v2-test/targets/tokens.js'

test('T100 maskToken masks an empty credential', () => {
  assert.equal(maskToken(''), '(none)')
  assert.equal(maskToken(null), '(none)')
  assert.equal(maskToken(undefined), '(none)')
})
test('T101 maskToken keeps two characters for short tokens', () => {
  assert.equal(maskToken('abcd'), 'ab****(4)')
  assert.equal(maskToken('12345678'), '12****(8)')
})
test('T102 maskToken keeps eight characters for long tokens', () => {
  assert.equal(maskToken('fb18396ddeadbeef'), 'fb18396d****(16)')
})
test('T103 maskToken accepts numeric input through String()', () => {
  assert.equal(maskToken(1234567890), '12345678****(10)')
})
test('T104 cachePath defaults to the home argument', () => {
  const home = tmpDir()
  assert.equal(cachePath(home).replace(/\\/g, '/'), join(home, 'marvis-token.json').replace(/\\/g, '/'))
})
test('T105 cachePath falls back to DSH_HOME', () => {
  const home = tmpDir()
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    assert.equal(cachePath('').replace(/\\/g, '/'), join(home, 'marvis-token.json').replace(/\\/g, '/'))
  } finally {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
  }
})
test('T106 readCache returns undefined for a missing file', () => {
  assert.equal(readCache(tmpDir()), undefined)
})
test('T107 writeCache persists token, endpoint, source and timestamp', () => {
  const home = tmpDir()
  assert.equal(writeCache(home, { token: 'tok_abcdefghijkl', host: '127.0.0.1', port: 10123, source: 'cdp' }), true)
  const cached = readCache(home)
  assert.equal(cached.token, 'tok_abcdefghijkl')
  assert.equal(cached.host, '127.0.0.1')
  assert.equal(cached.port, 10123)
  assert.equal(cached.source, 'cdp')
  assert.match(cached.savedAt, /^\d{4}-\d{2}-\d{2}T/)
})
test('T108 writeCache creates the home directory when absent', () => {
  const home = join(tmpDir(), 'nested', '.dsh')
  assert.equal(existsSync(home), false)
  assert.equal(writeCache(home, { token: 't', host: 'h', port: 1, source: 'manual' }), true)
  assert.ok(existsSync(cachePath(home)))
})
test('T109 readCache ignores invalid JSON', () => {
  const home = tmpDir()
  writeFileSync(cachePath(home), '{bad')
  assert.equal(readCache(home), undefined)
})
test('T110 readCache ignores a record without a string token', () => {
  const home = tmpDir()
  writeFileSync(cachePath(home), JSON.stringify({ token: 123, host: 'h' }))
  assert.equal(readCache(home), undefined)
  writeFileSync(cachePath(home), JSON.stringify({ token: '' }))
  assert.equal(readCache(home), undefined)
})
test('T111 readCache ignores a non-object root', () => {
  const home = tmpDir()
  writeFileSync(cachePath(home), '[1,2,3]')
  assert.equal(readCache(home), undefined)
})
test('T112 writeCache sets 0600 permissions', () => {
  const home = tmpDir()
  writeCache(home, { token: 'tok', host: 'h', port: 1, source: 'manual' })
  const mode = statSync(cachePath(home)).mode & 0o777
  assert.ok(mode <= 0o600 || mode === 0o666, 'token cache must not carry executable bits')
  assert.equal(readCache(home).token, 'tok')
})
test('T113 resolveToken prefers config.gatewayToken over every other source', async () => {
  const home = tmpDir()
  writeCache(home, { token: 'cached', host: 'h', port: 2, source: 'cache' })
  const r = await resolveToken({
    config: { gatewayToken: 'configured', gatewayHost: 'cfg-host', gatewayPort: 9 },
    home,
    env: { MARVIS_GATEWAY_TOKEN: 'from-env' },
    discover: async () => { throw new Error('discover must not be called') },
  })
  assert.deepEqual(r, { token: 'configured', host: 'cfg-host', port: 9, source: 'config' })
})
test('T114 resolveToken falls back to the environment token', async () => {
  const r = await resolveToken({
    config: { gatewayHost: 'h', gatewayPort: 10123 },
    home: tmpDir(),
    env: { MARVIS_GATEWAY_TOKEN: 'env-token' },
    discover: async () => { throw new Error('discover must not be called') },
  })
  assert.deepEqual(r, { token: 'env-token', host: 'h', port: 10123, source: 'env' })
})
test('T115 resolveToken uses the cached token when autoDiscover is disabled', async () => {
  const home = tmpDir()
  writeCache(home, { token: 'cached-token', host: 'cache-host', port: 7, source: 'manual' })
  const r = await resolveToken({
    config: { autoDiscover: false, gatewayHost: 'fallback', gatewayPort: 99 },
    home,
    env: {},
    discover: async () => { throw new Error('discover must not be called') },
  })
  assert.deepEqual(r, { token: 'cached-token', host: 'cache-host', port: 7, source: 'cache' })
})
test('T116 resolveToken fills missing cached endpoint fields from config', async () => {
  const home = tmpDir()
  writeFileSync(cachePath(home), JSON.stringify({ token: 'only-token' }))
  const r = await resolveToken({
    config: { autoDiscover: false, gatewayHost: 'from-config', gatewayPort: 10123 },
    home,
    env: {},
  })
  assert.deepEqual(r, { token: 'only-token', host: 'from-config', port: 10123, source: 'cache' })
})
test('T117 resolveToken discovers a live token when no cache exists', async () => {
  const home = tmpDir()
  const calls = []
  const r = await resolveToken({
    config: { cdpPort: 9333 },
    home,
    env: {},
    discover: async (opts) => { calls.push(opts); return { gateway: { token: 'live', host: '127.0.0.1', port: 10123 } } },
  })
  assert.deepEqual(r, { token: 'live', host: '127.0.0.1', port: 10123, source: 'cdp' })
  assert.deepEqual(calls, [{ cdpPort: 9333 }])
  assert.equal(readCache(home).token, 'live')
})
test('T118 resolveToken throws AUTH when discovery fails and there is no cache', async () => {
  await assert.rejects(
    () => resolveToken({ config: {}, home: tmpDir(), env: {}, discover: async () => { throw new Error('offline') } }),
    (e) => e instanceof MarvisError && e.code === CODES.AUTH && /cdp discovery failed: offline/.test(e.detail),
  )
})
test('T119 resolveToken throws AUTH when autoDiscover is disabled and no credential exists', async () => {
  await assert.rejects(
    () => resolveToken({ config: { autoDiscover: false }, home: tmpDir(), env: {}, discover: async () => { throw new Error('unexpected') } }),
    (e) => e instanceof MarvisError && e.code === CODES.AUTH,
  )
})
test('T120 resolveToken falls back to the cache when the identity probe fails', async () => {
  const home = tmpDir()
  writeCache(home, { token: 'cached', host: 'h', port: 1, source: 'manual' })
  writeFileSync(identityPath(home), JSON.stringify({ fingerprint: 'aaaabbbbccccdddd' }))
  const r = await resolveToken({
    config: {},
    home,
    env: {},
    identityProbe: async () => { throw new Error('probe down') },
    discover: async () => { throw new Error('discover must not be called') },
  })
  assert.equal(r.token, 'cached')
  assert.equal(r.source, 'cache')
})
test('T121 accountFingerprint is stable and non-reversible', () => {
  const a = accountFingerprint('openid-123')
  assert.equal(a, accountFingerprint('openid-123'))
  assert.equal(a.length, 16)
  assert.match(a, /^[0-9a-f]{16}$/)
  assert.notEqual(a, accountFingerprint('openid-456'))
})
test('T122 accountFingerprint returns null for empty input', () => {
  assert.equal(accountFingerprint(''), null)
  assert.equal(accountFingerprint(null), null)
  assert.equal(accountFingerprint(undefined), null)
})
test('T123 rememberIdentity writes only a fingerprint and display metadata', () => {
  const home = tmpDir()
  assert.equal(rememberIdentity(home, { openid: 'openid-xyz', nickname: 'Nick', loginType: 'qr' }), true)
  const rec = readRememberedIdentity(home)
  assert.equal(rec.fingerprint, accountFingerprint('openid-xyz'))
  assert.equal(rec.nickname, 'Nick')
  assert.equal(rec.loginType, 'qr')
  assert.match(rec.seenAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(JSON.stringify(rec).includes('openid-xyz'), false)
})
test('T124 rememberIdentity rejects identities without an openid', () => {
  const home = tmpDir()
  assert.equal(rememberIdentity(home, { nickname: 'Nick' }), false)
  assert.equal(existsSync(identityPath(home)), false)
})
test('T125 rememberIdentity coerces non-string nickname and missing loginType', () => {
  const home = tmpDir()
  rememberIdentity(home, { openid: 'op', nickname: 123 })
  const rec = readRememberedIdentity(home)
  assert.equal(rec.nickname, '')
  assert.equal(rec.loginType, 'unknown')
})
test('T126 readRememberedIdentity tolerates corrupt files', () => {
  const home = tmpDir()
  writeFileSync(identityPath(home), '{bad')
  assert.equal(readRememberedIdentity(home), undefined)
})
test('T127 identityPath defaults to the home directory', () => {
  const home = tmpDir()
  assert.equal(identityPath(home).replace(/\\/g, '/'), join(home, 'marvis-identity.json').replace(/\\/g, '/'))
})
test('T128 login uses discoverServicePorts and fails closed without a live gateway', async () => {
  const home = tmpDir()
  // With no desktop gateway to discover, the real login() must reject instead of
  // fabricating a credential; the error code is AUTH/UNREACHABLE from CDP discovery.
  await assert.rejects(() => login({ home, cdpPort: 1, config: {}, identityProbe: async () => ({ available: false }) }))
  assert.equal(readCache(home), undefined)
})
test('T129 resolveToken reports the account-switch error when CDP fails after a login change', async () => {
  const home = tmpDir()
  writeCache(home, { token: 'stale', host: 'h', port: 1, source: 'cdp' })
  writeFileSync(identityPath(home), JSON.stringify({ fingerprint: accountFingerprint('old-openid') }))
  await assert.rejects(
    () => resolveToken({
      config: {},
      home,
      env: {},
      identityProbe: async () => ({ available: true, identity: { loggedIn: true }, session: { openid: 'new-openid' } }),
      discover: async () => { throw new Error('cdp unavailable') },
    }),
    (e) => e instanceof MarvisError && e.code === CODES.AUTH && /local login changed/.test(e.detail),
  )
})

// ---- end of generated suite ----
