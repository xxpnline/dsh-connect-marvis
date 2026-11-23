import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODES } from '../.v2-test/targets/errors.js'
import { cachePath, maskToken, readCache, resolveToken, writeCache } from '../.v2-test/targets/tokens.js'

// Synthetic 36-char fixture (not a real credential, deliberately not UUID-shaped).
const TOKEN = 'fb18396d' + 'x'.repeat(28)

test('U60 mask keeps exactly 8 characters and the true length', () => {
  assert.equal(maskToken(TOKEN), 'fb18396d****(36)')
  assert.equal(maskToken('short'), 'sh****(5)')
  assert.equal(maskToken(''), '(none)')
  assert.equal(maskToken(undefined), '(none)')
  assert.equal(maskToken(TOKEN).includes(TOKEN.slice(8)), false)
})

test('U61 precedence is config > env > cache', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-token-'))
  try {
    writeCache(home, { token: 'cache-token-1234', host: '127.0.0.1', port: 10123, source: 'cdp' })
    const fromConfig = await resolveToken({ config: { gatewayToken: 'config-token-9999', gatewayHost: '127.0.0.1', gatewayPort: 10123 }, home, env: { MARVIS_GATEWAY_TOKEN: 'env-token-0000' } })
    assert.equal(fromConfig.token, 'config-token-9999')
    assert.equal(fromConfig.source, 'config')
    const fromEnv = await resolveToken({ config: {}, home, env: { MARVIS_GATEWAY_TOKEN: 'env-token-0000' } })
    assert.equal(fromEnv.source, 'env')
    const fromCache = await resolveToken({ config: {}, home, env: {} })
    assert.equal(fromCache.source, 'cache')
    assert.equal(fromCache.token, 'cache-token-1234')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('U62 CDP discovery is the last resort and caches the token for next time', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-token-'))
  try {
    let calls = 0
    const discover = async () => {
      calls += 1
      return { gateway: { host: '127.0.0.1', port: 10123, token: TOKEN }, ports: {}, targetUrl: 'https://marvis-client.yyb.qq.com/' }
    }
    const first = await resolveToken({ config: { autoDiscover: true, cdpPort: 9222 }, home, env: {}, discover })
    assert.equal(first.source, 'cdp')
    assert.equal(calls, 1)
    assert.equal(readCache(home).token, TOKEN)
    const second = await resolveToken({ config: { autoDiscover: true, cdpPort: 9222 }, home, env: {}, discover })
    assert.equal(second.source, 'cache')
    assert.equal(calls, 1)
    // cache file holds no openid/cookie material, only token+endpoint+timestamp
    const raw = readFileSync(cachePath(home), 'utf8')
    const parsed = JSON.parse(raw)
    assert.deepEqual(Object.keys(parsed).sort(), ['host', 'port', 'savedAt', 'source', 'token'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('U63 no credential and autoDiscover off → MARVIS_AUTH with a login hint', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-token-'))
  try {
    await assert.rejects(
      () => resolveToken({ config: { autoDiscover: false }, home, env: {}, locale: 'en' }),
      (err) => err.code === CODES.AUTH && /login/.test(err.en),
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
