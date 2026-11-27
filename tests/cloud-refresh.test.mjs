/**
 * C-REF01..C-REF20: the token renewal path.
 *
 * Renewal is the only thing keeping the cloud provider alive past the access token's
 * absolute lifetime (CLOUD-FACTS §5/§9), and the endpoint's response is quirky: `expires_in`
 * arrives as a STRING inside `user_info`, and the token is NOT rotated. These tests pin both
 * quirks plus the signature construction, because a wrong signature returns an empty body
 * rather than a JSON error.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  REFRESH_ACCESS_KEY,
  REFRESH_BUSINESS_ID,
  REFRESH_PATH,
  parseRefreshResponse,
  refreshBody,
  refreshHeaders,
  refreshNonce,
  refreshSignature,
  checkLogin,
  shouldRefresh,
} from '../.v2-test/targets/cloud-refresh.js'
import { CODES } from '../.v2-test/targets/errors.js'

const credentials = {
  accessToken: 'mv_test_token_0000000000000001',
  openid: 'openid-test-0000000000000001',
  guid: 'guid-test-0000000000000000000001',
  qimei36: 'guid-test-0000000000000000000001',
  loginType: 'WX',
  refreshToken: '',
  expiresAt: 1795489780,
  nickname: 'tester',
  source: 'direct',
  cookieDb: 'C:/fake/Cookies',
}

test('C-REF01 the refresh endpoint is the login path, not the /v3 one', () => {
  // /v3/... answers -109 unconditionally (CLOUD-FACTS §5).
  assert.equal(REFRESH_PATH, '/marvis_client_login/marvis_refresh_token')
})

test('C-REF02 the signature is md5(body + timestamp + accessKey + nonce)', () => {
  const body = '{"userInfo":{}}'
  const expected = createHash('md5').update(`${body}1700000000000${REFRESH_ACCESS_KEY}4321`).digest('hex')
  assert.equal(refreshSignature(body, 1700000000000, '4321'), expected)
})

test('C-REF03 the signature changes when any component changes', () => {
  const body = '{"a":1}'
  const base = refreshSignature(body, 1, '1234')
  assert.notEqual(refreshSignature(body, 2, '1234'), base)
  assert.notEqual(refreshSignature(body, 1, '5678'), base)
  assert.notEqual(refreshSignature('{"a":2}', 1, '1234'), base)
})

test('C-REF04 the access key can be overridden for tests', () => {
  const body = '{}'
  const withDefault = refreshSignature(body, 1, '1234')
  const withOverride = refreshSignature(body, 1, '1234', 'other-key')
  assert.notEqual(withOverride, withDefault)
})

test('C-REF05 the nonce is four digits, never a UUID', () => {
  // A UUID nonce makes the endpoint answer with an empty body (CLOUD-FACTS §4.3).
  for (let i = 0; i < 200; i += 1) {
    const nonce = refreshNonce()
    assert.match(nonce, /^[0-9]{4}$/, `nonce ${nonce}`)
    assert.ok(Number(nonce) >= 1000 && Number(nonce) <= 9999, nonce)
  }
})

test('C-REF06 the nonce honours an injected random source', () => {
  assert.equal(refreshNonce(() => 0), '1000')
  assert.equal(refreshNonce(() => 0.999999), '9999')
})

test('C-REF07 the body carries the login type as "Marvis" and an empty refresh token is allowed', () => {
  const body = JSON.parse(refreshBody(credentials))
  assert.equal(body.userInfo.loginType, 'Marvis')
  assert.equal(body.userInfo.refreshToken, '')
  assert.equal(body.userInfo.accessToken, credentials.accessToken)
  assert.equal(body.userInfo.openId, credentials.openid)
})

test('C-REF08 the body survives a populated refresh token', () => {
  const body = JSON.parse(refreshBody({ ...credentials, refreshToken: 'rt-123' }))
  assert.equal(body.userInfo.refreshToken, 'rt-123')
})

test('C-REF09 headers carry the business id and the whole UAL set', () => {
  const headers = refreshHeaders(credentials, 1700000000000, '4321')
  assert.equal(headers['Ual-Access-Businessid'], REFRESH_BUSINESS_ID)
  assert.equal(headers['Ual-Access-Businessid'], 'marvis_client')
  assert.equal(headers['Ual-Access-Timestamp'], '1700000000000')
  assert.equal(headers['Ual-Access-Nonce'], '4321')
  assert.equal(headers['Ual-Access-Openid'], credentials.openid)
  assert.equal(headers['Ual-Access-Access-Token'], credentials.accessToken)
  assert.equal(headers['Ual-Access-Login-Type'], '2')
  assert.equal(headers['Ual-Access-Guid'], credentials.guid)
})

test('C-REF10 the header signature matches the documented formula', () => {
  const ts = 1700000000000
  const nonce = '4321'
  const headers = refreshHeaders(credentials, ts, nonce)
  const body = refreshBody(credentials)
  assert.equal(headers['Ual-Access-Signature'], refreshSignature(body, ts, nonce))
})

test('C-REF11 a QQ login sends login type 1, WeChat sends 2', () => {
  assert.equal(refreshHeaders({ ...credentials, loginType: 'QC' }, 1, '1234')['Ual-Access-Login-Type'], '1')
  assert.equal(refreshHeaders({ ...credentials, loginType: 'WX' }, 1, '1234')['Ual-Access-Login-Type'], '2')
})

test('C-REF12 parsing accepts the string-typed expires_in', () => {
  const result = parseRefreshResponse({ code: 0, msg: 'RC_SUCCESS', user_info: { access_token: 'mv_x', expires_in: '7200' } }, 'mv_x')
  assert.equal(result.ok, true)
  assert.equal(result.expiresInSeconds, 7200)
})

test('C-REF13 parsing accepts a numeric expires_in too', () => {
  const result = parseRefreshResponse({ code: 0, user_info: { access_token: 'mv_x', expires_in: 7200 } }, 'mv_x')
  assert.equal(result.expiresInSeconds, 7200)
})

test('C-REF14 an unchanged token reports tokenChanged=false', () => {
  const result = parseRefreshResponse({ code: 0, user_info: { access_token: 'mv_same', expires_in: '7200' } }, 'mv_same')
  assert.equal(result.tokenChanged, false)
  assert.equal(result.accessToken, 'mv_same')
})

test('C-REF15 a rotated token reports tokenChanged=true', () => {
  const result = parseRefreshResponse({ code: 0, user_info: { access_token: 'mv_new', expires_in: '7200' } }, 'mv_old')
  assert.equal(result.tokenChanged, true)
  assert.equal(result.accessToken, 'mv_new')
})

test('C-REF16 a missing access_token keeps the previous one', () => {
  const result = parseRefreshResponse({ code: 0, user_info: { expires_in: '7200' } }, 'mv_prev')
  assert.equal(result.accessToken, 'mv_prev')
  assert.equal(result.tokenChanged, false)
})

test('C-REF17 a missing expires_in yields zero, not NaN', () => {
  const result = parseRefreshResponse({ code: 0, user_info: { access_token: 'mv_x' } }, 'mv_x')
  assert.equal(result.expiresInSeconds, 0)
})

test('C-REF18 a non-zero code throws MARVIS_AUTH with the code and message', () => {
  assert.throws(
    () => parseRefreshResponse({ code: 4100403, msg: 'expired' }, 'mv_x'),
    (err) => {
      assert.equal(err.code, CODES.AUTH)
      const text = err.message + (err.detail ?? '')
      assert.match(text, /4100403/)
      assert.match(text, /expired/)
      return true
    },
  )
})

test('C-REF19 a null payload throws rather than pretending success', () => {
  assert.throws(() => parseRefreshResponse(null, 'mv_x'), (err) => err.code === CODES.AUTH)
})

test('C-REF20 shouldRefresh is advisory: an unknown or future expiry never forces a refresh', () => {
  const now = 1795400000
  // Unknown expiry (0) must not trigger renewal on every call.
  assert.equal(shouldRefresh({ ...credentials, expiresAt: 0 }, now), false)
  // Comfortably in the future: no refresh.
  assert.equal(shouldRefresh({ ...credentials, expiresAt: now + 7200 }, now), false)
  // Inside the 50% window: refresh.
  assert.equal(shouldRefresh({ ...credentials, expiresAt: now + 1000 }, now), true)
  // Already expired: refresh (but the call still goes out either way).
  assert.equal(shouldRefresh({ ...credentials, expiresAt: now - 900 }, now), true)
})

// --- v0.9: lease-aware renewal window and the read-only liveness probe ---------------------

test('C-REF21 shouldRefresh widens to half the OBSERVED lease when savedAt is known', () => {
  // Measured 2026-11-27: the endpoint grants a 30-day lease (2592000s), not the 7200s that
  // CLOUD-FACTS §4.2 recorded. A fixed 3600s window would leave a token unrenewed for 29 days
  // and let a merely-unused account die, which is the failure the vault is supposed to prevent.
  const savedAt = 1_795_400_000_000
  const leased = { ...credentials, savedAt, expiresAt: savedAt / 1000 + 2_592_000 }
  assert.equal(shouldRefresh(leased, savedAt / 1000 + 86_400), false, 'one day in: still early')
  assert.equal(shouldRefresh(leased, savedAt / 1000 + 2_592_000 - 1_000_000), true, 'inside the last half')
  // A record captured before `savedAt` existed keeps the historic behaviour: exactly as before.
  // `expiresAt` is base+7200, so the 50% mark is base+3600 (3600s of lease left).
  const legacy = { ...credentials, expiresAt: 1_795_400_000 + 7_200 }
  assert.equal(shouldRefresh(legacy, 1_795_400_000 + 3_599), false, '3601s left is still outside the 50% mark')
  assert.equal(shouldRefresh(legacy, 1_795_400_000 + 3_600), true, '3600s left is exactly the 50% mark and renews')
  // A lease SHORTER than the historic window is floored to it: a 1800s lease still renews with
  // 3000s left, which is the pre-v0.9 behaviour and never a silent loosening.
  const short = { ...leased, savedAt: (leased.expiresAt - 1_800) * 1000 }
  assert.equal(shouldRefresh(short, leased.expiresAt - 3_000), true, 'the 7200s floor dominates a short lease')
  assert.equal(shouldRefresh(short, leased.expiresAt - 4_000), false, 'outside the floored window it stays quiet')
})

function probeFetch(payload, status = 200) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: init.body, headers: init.headers })
    return new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), { status })
  }
  return { calls, fetchImpl }
}

test('C-REF22 checkLogin reports a live session and its remaining seconds', async () => {
  const { calls, fetchImpl } = probeFetch({ code: 0, user_info: { expires_in: '2578626', access_token: 'mv_echoed' } })
  const result = await checkLogin(credentials, { fetchImpl, now: () => 1_700_000_000_000, random: () => 0.5 })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.endsWith('/marvis_client_login/marvis_check_login'))
  assert.equal(calls[0].url.includes('/marvis_refresh_token'), false, 'check_login must not extend the lease')
  assert.equal(result.ok, true)
  assert.equal(result.expiresInSeconds, 2578626)
  assert.equal(result.accessToken, 'mv_echoed')
  assert.equal(result.reason, '')
})

test('C-REF23 checkLogin reports the server reason for a dead account instead of throwing', async () => {
  const dead = await checkLogin(credentials, { fetchImpl: probeFetch({ code: -101, msg: 'redis: nil' }).fetchImpl })
  assert.deepEqual({ ok: dead.ok, reason: dead.reason, expires: dead.expiresInSeconds }, { ok: false, reason: 'redis: nil', expires: 0 })
  const rejected = await checkLogin(credentials, { fetchImpl: probeFetch({ code: -107, msg: 'RC_NO_AUTH_ERR' }).fetchImpl })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.reason, 'RC_NO_AUTH_ERR')
  // A payload with no msg still yields something a human can act on.
  const mute = await checkLogin(credentials, { fetchImpl: probeFetch({ code: -101 }).fetchImpl })
  assert.equal(mute.reason, 'code=-101')
  // Whatever happens, the caller keeps the token it already has.
  assert.equal(dead.accessToken, credentials.accessToken)
})

test('C-REF24 checkLogin survives a non-JSON body and a dead socket differently', async () => {
  const html = await checkLogin(credentials, { fetchImpl: probeFetch('<html>gateway</html>', 502).fetchImpl })
  assert.deepEqual({ ok: html.ok, reason: html.reason }, { ok: false, reason: 'http 502' })
  await assert.rejects(
    () => checkLogin(credentials, { fetchImpl: async () => { throw new Error('ECONNRESET') } }),
    (err) => err.code === CODES.TRANSPORT,
  )
})
