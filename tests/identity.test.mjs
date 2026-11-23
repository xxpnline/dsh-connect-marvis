import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  accountFingerprint,
  identityPath,
  readRememberedIdentity,
  rememberIdentity,
  resolveToken,
  writeCache,
} from '../.v2-test/targets/tokens.js'
import { decodeNickname, loginTypeName, maskValue, parseCookie, summarizeIdentity, tokenTtlSec } from '../.v2-test/targets/identity.js'

/** A cookie jar shaped like the one Marvis' own page carries. */
function jar(overrides = {}) {
  return {
    openid: 'oTES7fKq2LmNpRsTuVwXyZaBcDXX',
    accesstoken: 'mv_FAKE00000000000000000000000',
    refreshtoken: '',
    nickname: '%E6%B5%8B%E8%AF%95%E7%94%A8%E6%88%B7',
    head_img_url: 'https://example.invalid/avatar/132',
    logintype: 'WX',
    guid: '0123456789abcdef0123456789abcdef',
    qimei36: '0123456789abcdef0123456789abcdef',
    scope: 'snsapi_test',
    platform_type: '2',
    system_version: '10.0.99999',
    access_token_expire_time: '1700000000',
    ...overrides,
  }
}

test('I01 parseCookie splits a real cookie string and keeps values verbatim', () => {
  const parsed = parseCookie('a=1; b=two; c=; d=x=y')
  assert.deepEqual(parsed, { a: '1', b: 'two', c: '', d: 'x=y' })
  assert.deepEqual(parseCookie(''), {})
  assert.deepEqual(parseCookie('novalue'), {})
})

test('I02 maskValue never returns the whole secret', () => {
  assert.equal(maskValue('oTES7fKq2LmNpRsTuVwXyZaBcDXX'), 'oTES****(28)')
  assert.equal(maskValue('abc'), 'ab****(3)')
  assert.equal(maskValue(''), '(none)')
  assert.equal(maskValue(undefined), '(none)')
  // The masked form must not contain the tail of the original.
  assert.equal(maskValue('abcdefghijklmnop').includes('mnop'), false)
})

test('I03 loginTypeName accepts both the numeric codes and the literal labels', () => {
  assert.equal(loginTypeName('1'), 'qq')
  assert.equal(loginTypeName('2'), 'wechat')
  assert.equal(loginTypeName('WX'), 'wechat')
  assert.equal(loginTypeName('wx'), 'wechat')
  assert.equal(loginTypeName('QQ'), 'qq')
  assert.equal(loginTypeName(''), 'unknown')
  assert.equal(loginTypeName(undefined), 'unknown')
})

test('I04 decodeNickname survives malformed percent-encoding', () => {
  assert.equal(decodeNickname('%E6%B5%8B%E8%AF%95%E7%94%A8%E6%88%B7'), '测试用户')
  assert.equal(decodeNickname('plain'), 'plain')
  assert.equal(decodeNickname('%E4%B8'), '%E4%B8')
  assert.equal(decodeNickname(''), '')
})

test('I05 summarizeIdentity reports who is signed in without leaking secrets', () => {
  const now = 1795365000 * 1000
  const summary = summarizeIdentity(jar({ access_token_expire_time: String(Math.floor(now / 1000) + 3530) }), { now })
  assert.equal(summary.loggedIn, true)
  assert.equal(summary.loginType, 'wechat')
  assert.equal(summary.nickname, '测试用户')
  assert.equal(summary.openidMasked, 'oTES****(28)')
  assert.equal(summary.hasAvatar, true)
  assert.equal(summary.tokenExpired, false)
  assert.equal(summary.tokenExpiresInSec, 3530)
  const text = JSON.stringify(summary)
  assert.equal(text.includes('oTES7fKq2LmNpRsTuVwXyZaBcDXX'), false, 'openid must never appear')
  assert.equal(/mv_[A-Za-z0-9]{10,}/.test(text), false, 'access token must never appear')
})

test('I06 summarizeIdentity treats a token past its expiry as expired and a missing one as unknown', () => {
  const expired = summarizeIdentity(jar({ access_token_expire_time: '1795360000' }), { now: 1795365000 * 1000 })
  assert.equal(expired.tokenExpired, true)
  assert.ok(expired.tokenExpiresInSec < 0)
  const unknown = summarizeIdentity(jar({ access_token_expire_time: '' }), { now: 1795365000 * 1000 })
  assert.equal(unknown.tokenExpired, null)
  assert.equal(unknown.tokenExpiresInSec, null)
  const loggedOut = summarizeIdentity({})
  assert.equal(loggedOut.loggedIn, false)
})

test('I07 tokenTtlSec counts down and goes negative after expiry', () => {
  assert.equal(tokenTtlSec({ access_token_expire_time: '1000' }, { now: 900 * 1000 }), 100)
  assert.equal(tokenTtlSec({ access_token_expire_time: '1000' }, { now: 1001 * 1000 }), -1)
  assert.equal(tokenTtlSec({}, { now: Date.now() }), null)
})

test('I08 accountFingerprint is stable, opaque and refuses empty input', () => {
  const a = accountFingerprint('oTES7fKq2LmNpRsTuVwXyZaBcDXX')
  const b = accountFingerprint('oTES7fKq2LmNpRsTuVwXyZaBcDXX')
  const c = accountFingerprint('oAN1different')
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.equal(a.length, 16)
  assert.match(a, /^[0-9a-f]{16}$/)
  assert.equal(a.includes('oAN1'), false)
  assert.equal(accountFingerprint(''), null)
})

test('I09 rememberIdentity persists only a hash plus display metadata', () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    const ok = rememberIdentity(home, { openid: 'oTES7fKq2LmNpRsTuVwXyZaBcDXX', nickname: '测试用户', loginType: 'wechat' })
    assert.equal(ok, true)
    const raw = readFileSync(identityPath(home), 'utf8')
    assert.equal(raw.includes('oTES7fKq2LmNpRsTuVwXyZaBcDXX'), false, 'openid must not be written')
    assert.equal(raw.includes('mv_'), false, 'no token may be written')
    const parsed = JSON.parse(raw)
    assert.deepEqual(Object.keys(parsed).sort(), ['fingerprint', 'loginType', 'nickname', 'seenAt'])
    assert.equal(parsed.fingerprint, accountFingerprint('oTES7fKq2LmNpRsTuVwXyZaBcDXX'))
    assert.equal(readRememberedIdentity(home).nickname, '测试用户')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('I10 resolveToken follows the local login when the app switched accounts', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    writeCache(home, { token: 'old-token-1111', host: '127.0.0.1', port: 10123, source: 'cdp' })
    rememberIdentity(home, { openid: 'oAN1previousaccount', nickname: 'Previous', loginType: 'wechat' })
    let discovered = 0
    const found = await resolveToken({
      config: { autoDiscover: true, cdpPort: 9222 },
      home,
      env: {},
      discover: async () => {
        discovered += 1
        return { gateway: { host: '127.0.0.1', port: 10123, token: 'new-token-2222' }, ports: {}, targetUrl: 'x' }
      },
      identityProbe: async () => ({ available: true, identity: { loggedIn: true }, session: { openid: 'oAN1currentaccount' } }),
    })
    assert.equal(found.source, 'cdp', 'a switched account must trigger rediscovery')
    assert.equal(found.token, 'new-token-2222')
    assert.equal(discovered, 1)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('I11 resolveToken keeps the cache when the same account is still signed in', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    writeCache(home, { token: 'cached-token-3333', host: '127.0.0.1', port: 10123, source: 'cdp' })
    rememberIdentity(home, { openid: 'oAN1sameaccount', nickname: 'Same', loginType: 'wechat' })
    const found = await resolveToken({
      config: { autoDiscover: true },
      home,
      env: {},
      discover: async () => assert.fail('must not rediscover when the account is unchanged'),
      identityProbe: async () => ({ available: true, identity: { loggedIn: true }, session: { openid: 'oAN1sameaccount' } }),
    })
    assert.equal(found.source, 'cache')
    assert.equal(found.token, 'cached-token-3333')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('I12 resolveToken keeps the cache when CDP is down, so a closed app does not break the plugin', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    writeCache(home, { token: 'cached-token-4444', host: '127.0.0.1', port: 10123, source: 'cdp' })
    rememberIdentity(home, { openid: 'oAN1someaccount', nickname: 'Some', loginType: 'wechat' })
    const found = await resolveToken({
      config: { autoDiscover: true },
      home,
      env: {},
      discover: async () => assert.fail('must not rediscover when CDP is unreachable'),
      identityProbe: async () => ({ available: false, reason: 'cdp_unreachable' }),
    })
    assert.equal(found.source, 'cache')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('I13 resolveToken honours config/env over the follow-login rule', async () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    writeCache(home, { token: 'cached-token-5555', host: '127.0.0.1', port: 10123, source: 'cdp' })
    rememberIdentity(home, { openid: 'oAN1account', nickname: 'A', loginType: 'wechat' })
    const fromConfig = await resolveToken({
      config: { gatewayToken: 'explicit-token', gatewayHost: '127.0.0.1', gatewayPort: 10123 },
      home,
      env: {},
      identityProbe: async () => assert.fail('config token must short-circuit the probe'),
    })
    assert.equal(fromConfig.source, 'config')
    const fromEnv = await resolveToken({
      config: {},
      home,
      env: { MARVIS_GATEWAY_TOKEN: 'env-token' },
      identityProbe: async () => assert.fail('env token must short-circuit the probe'),
    })
    assert.equal(fromEnv.source, 'env')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('I14 rememberIdentity is best-effort: an unwritable path returns false instead of throwing', () => {
  const home = mkdtempSync(join(tmpdir(), 'marvis-ident-'))
  try {
    // Make `<home>/marvis-identity.json`'s parent a *file*, so mkdir cannot succeed.
    const blocker = join(home, 'blocker')
    writeFileSync(blocker, 'x')
    const ok = rememberIdentity(join(blocker, 'nested'), { openid: 'oAN1x' })
    assert.equal(ok, false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
