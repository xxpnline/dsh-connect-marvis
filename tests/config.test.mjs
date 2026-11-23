import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, DEFAULTS, normalizeConfig } from '../.v2-test/targets/config.js'

test('U25 defaults are valid and match the frozen Gate 0 numbers', () => {
  const config = normalizeConfig()
  assert.equal(config.gatewayHost, '127.0.0.1')
  assert.equal(config.gatewayPort, 10123)
  assert.equal(config.cdpPort, 9222)
  assert.equal(config.autoDiscover, true)
  assert.equal(config.reuseConversation, true)
  assert.equal(config.requestTimeoutMs, 180000)
  assert.equal(config.idleTimeoutMs, 60000)
  assert.equal(config.showReasoning, false)
  assert.equal(config.imageInput, false)
  assert.equal(config.locale, 'auto')
  assert.equal(config.quotaGuardEnabled, true)
  assert.equal(config.quotaMinAvail, 1000)
  assert.equal(config.quotaTtlMs, 60000)
})

test('U26 a config without a token or with junk never throws', () => {
  for (const input of [undefined, null, {}, { gatewayPort: 'abc' }, { gatewayPort: -5 }, 'nope', 42]) {
    const config = normalizeConfig(input)
    assert.equal(config.gatewayPort, DEFAULTS.gatewayPort)
    assert.equal(config.gatewayToken, '')
  }
  assert.equal(normalizeConfig({ gatewayPort: '20202' }).gatewayPort, 20202)
  assert.equal(normalizeConfig({ locale: 'fr' }).locale, 'auto')
})

test('U27 nested quotaGuard merges over flat legacy keys', () => {
  assert.deepEqual(
    (({ quotaGuardEnabled, quotaMinAvail, quotaTtlMs }) => ({ quotaGuardEnabled, quotaMinAvail, quotaTtlMs }))(
      normalizeConfig({ quotaGuard: { enabled: false, minAvail: 5000, ttlMs: 1000 } }),
    ),
    { quotaGuardEnabled: false, quotaMinAvail: 5000, quotaTtlMs: 1000 },
  )
  assert.equal(normalizeConfig({ quotaGuard: { minAvail: 7 } }).quotaMinAvail, 7)
  assert.equal(normalizeConfig({ quotaGuard: { enabled: false } }).quotaGuardEnabled, false)
})

test('U27b Config is callable (cordis schema resolution) and descriptive', () => {
  assert.equal(typeof Config, 'function')
  assert.equal(Config({ gatewayPort: 1234 }).gatewayPort, 1234)
  assert.match(Config.toString(), /MarvisProviderConfig/)
  assert.equal(typeof Config.dict(), 'object')
})

test('U28 custom models are filtered and coerced', () => {
  const config = normalizeConfig({ customModels: [{ id: 'glm', name: 'GLM' }, { id: '' }, null, { name: 'no id' }] })
  assert.deepEqual(config.customModels, [{ id: 'glm', name: 'GLM' }])
})
