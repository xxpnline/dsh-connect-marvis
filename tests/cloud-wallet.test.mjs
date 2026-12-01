/**
 * C-WAL01..C-WAL14: per-account credit readings (`src/cloud-wallet.ts`, v1.15).
 *
 * The reason this module gets its own tests instead of riding on the route tests: the payload's
 * numbers arrive as STRINGS (`"total_tokens": "10000000"`), the signature is `md5` over a body
 * that never varies, and a single dead account must not fail the batch. Each of those is a way
 * the panel can show a wrong number while everything "works", so each is pinned here.
 *
 * The network is never touched: `fetchImpl` is a seam on `WalletDeps` and every case injects one.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  CLOUD_WALLET_BASE,
  CLOUD_WALLET_BUSINESS_ID,
  CLOUD_WALLET_PATH,
  WALLET_TTL_MS,
  cloudWalletReport,
  fetchAccountWallet,
  parseWalletResponse,
  resetWalletCache,
  walletBody,
  walletHeaders,
  walletSignature,
} from '../.v2-test/targets/cloud-wallet.js'
import { REFRESH_ACCESS_KEY } from '../.v2-test/targets/cloud-refresh.js'

function credentials(overrides = {}) {
  return {
    openid: 'openid-test-0000000000009abc',
    accessToken: 'mv_test_token_0000000000000001',
    guid: 'guid-test-0000000000000000000001',
    loginType: 'QC',
    ...overrides,
  }
}

function record(openid, overrides = {}) {
  return {
    openid,
    label: 'acct-' + openid.slice(-4),
    loginType: 'QC',
    accessToken: 'mv_token_' + openid,
    refreshToken: 'rt_' + openid,
    guid: 'g1',
    expiresAt: 2_000_000_000,
    savedAt: 1_700_000_000_000,
    ...overrides,
  }
}

function okPayload(overrides = {}) {
  return {
    code: 0,
    data: {
      total_tokens: '10000000',
      used_tokens: '2500000',
      avail_tokens: '7500000',
      frozen_tokens: '0',
      status: 1,
      ...overrides,
    },
  }
}

/** One fake response with a text body, which is all `fetchAccountWallet` reads. */
function respond(text) {
  return async () => ({ text: async () => text })
}

test('C-WAL01 the endpoint, business id and body are the reference values', () => {
  assert.equal(CLOUD_WALLET_PATH, '/v3/marvis_get_wallet')
  assert.equal(CLOUD_WALLET_BASE, 'https://yybadaccess.3g.qq.com')
  assert.equal(CLOUD_WALLET_BUSINESS_ID, 'marvis_client')
  assert.equal(walletBody(), '{}')
  assert.equal(WALLET_TTL_MS, 60000)
})

test('C-WAL02 the signature is lowercase md5 over body+ts+key+nonce, in that order', () => {
  const expected = createHash('md5').update('{}1700000000000' + REFRESH_ACCESS_KEY + 'nonce123').digest('hex')
  assert.equal(walletSignature('{}', 1_700_000_000_000, 'nonce123'), expected)
  assert.equal(/^[0-9a-f]{32}$/.test(walletSignature('{}', 1, 'n')), true)
  // Order matters: a different key must not produce the same digest.
  assert.notEqual(walletSignature('{}', 1, 'n', 'other-key'), walletSignature('{}', 1, 'n'))
})

test('C-WAL03 the headers carry every Ual-Access field and never a cookie', () => {
  const headers = walletHeaders(credentials(), 1_700_000_000_000, 'nonce123')
  assert.equal(headers['Ual-Access-Openid'], 'openid-test-0000000000009abc')
  assert.equal(headers['Ual-Access-Access-Token'], 'mv_test_token_0000000000000001')
  assert.equal(headers['Ual-Access-Guid'], 'guid-test-0000000000000000000001')
  assert.equal(headers['Ual-Access-Login-Type'], '1', 'QC maps to the numeric 1')
  assert.equal(headers['Ual-Access-Businessid'], 'marvis_client')
  assert.equal(headers['Ual-Access-Timestamp'], '1700000000000')
  assert.equal(headers['Ual-Access-Nonce'], 'nonce123')
  assert.equal(headers['Ual-Access-Signature'], walletSignature('{}', 1_700_000_000_000, 'nonce123'))
  assert.equal(Object.keys(headers).some((key) => /cookie/i.test(key)), false)
  // WX maps to 2, and an unknown login type falls back to 2 rather than throwing.
  assert.equal(walletHeaders(credentials({ loginType: 'WX' }), 1, 'n')['Ual-Access-Login-Type'], '2')
  assert.equal(walletHeaders(credentials({ loginType: 'weird' }), 1, 'n')['Ual-Access-Login-Type'], '2')
})

test('C-WAL04 a normal payload parses strings into numbers and computes percent', () => {
  const wallet = parseWalletResponse(okPayload(), credentials())
  assert.equal(wallet.ok, true)
  assert.equal(wallet.total, 10_000_000)
  assert.equal(wallet.used, 2_500_000)
  assert.equal(wallet.avail, 7_500_000)
  assert.equal(wallet.frozen, 0)
  assert.equal(wallet.percent, 25)
  assert.equal(wallet.status, 1)
  assert.equal(wallet.reason, '')
  assert.equal(wallet.tail, '9abc')
})

test('C-WAL05 a non-zero code is a reading failure, never zero credits', () => {
  const wallet = parseWalletResponse({ code: -1, msg: 'token expired' }, credentials())
  assert.equal(wallet.ok, false)
  assert.equal(wallet.reason, 'token expired')
  assert.equal(wallet.percent, null)
  assert.equal(wallet.status, null)
  // The numbers are zeroes because there are none, and `ok:false` is what callers check.
  assert.equal(wallet.total, 0)
  assert.equal(wallet.avail, 0)
})

test('C-WAL06 a missing payload or a missing msg still produces a reason', () => {
  const empty = parseWalletResponse(null, credentials())
  assert.equal(empty.ok, false)
  assert.equal(empty.reason, 'code=none')
  const noMsg = parseWalletResponse({ code: 4100403 }, credentials())
  assert.equal(noMsg.ok, false)
  assert.equal(noMsg.reason, 'code=4100403')
})

test('C-WAL07 a zero total means percent is null rather than a division by zero', () => {
  const wallet = parseWalletResponse(okPayload({ total_tokens: '0', used_tokens: '0', avail_tokens: '0' }), credentials())
  assert.equal(wallet.ok, true)
  assert.equal(wallet.total, 0)
  assert.equal(wallet.percent, null, 'no percentage exists when there is no quota')
})

test('C-WAL08 garbage numbers degrade to zero instead of NaN', () => {
  const wallet = parseWalletResponse(
    okPayload({ total_tokens: 'lots', used_tokens: null, avail_tokens: '', frozen_tokens: {} }),
    credentials(),
  )
  assert.equal(wallet.ok, true)
  assert.equal(wallet.total, 0)
  assert.equal(wallet.used, 0)
  assert.equal(wallet.avail, 0)
  assert.equal(wallet.frozen, 0)
  assert.equal(Number.isNaN(wallet.total), false)
})

test('C-WAL09 a numeric payload is accepted just as well as a string one', () => {
  const wallet = parseWalletResponse(
    { code: '0', data: { total_tokens: 100, used_tokens: 40, avail_tokens: 60, frozen_tokens: 0, status: '1' } },
    credentials(),
  )
  assert.equal(wallet.ok, true)
  assert.equal(wallet.total, 100)
  assert.equal(wallet.percent, 40)
  assert.equal(wallet.status, 1)
})

test('C-WAL10 a transport failure becomes ok:false with the error message', async () => {
  const wallet = await fetchAccountWallet(record('openid-a-0001'), {
    fetchImpl: async () => {
      throw new Error('ECONNRESET')
    },
  })
  assert.equal(wallet.ok, false)
  assert.match(wallet.reason, /ECONNRESET/)
})

test('C-WAL11 a non-JSON body becomes ok:false instead of a thrown parse', async () => {
  const wallet = await fetchAccountWallet(record('openid-a-0002'), { fetchImpl: respond('<html>502</html>') })
  assert.equal(wallet.ok, false)
  assert.match(wallet.reason, /^not JSON: <html>/)
})

test('C-WAL12 the request goes to the wallet path with the parsed credentials', async () => {
  let seen = null
  const wallet = await fetchAccountWallet(record('openid-a-0003'), {
    now: () => 1_700_000_000_000,
    random: () => 0.5,
    fetchImpl: async (url, init) => {
      seen = { url, init }
      return { text: async () => JSON.stringify(okPayload()) }
    },
  })
  assert.equal(wallet.ok, true)
  assert.equal(seen.url, `${CLOUD_WALLET_BASE}${CLOUD_WALLET_PATH}`)
  assert.equal(seen.init.method, 'POST')
  assert.equal(seen.init.body, '{}')
  assert.equal(seen.init.headers['Ual-Access-Openid'], 'openid-a-0003')
})

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-wal-'))
  return {
    home,
    env: { MARVIS_STATE_DIR: join(home, 'state') },
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

function seedVault(box, records) {
  const dir = join(box.home, 'state')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'cloud-accounts.json'), JSON.stringify({ version: 1, active: records[0]?.openid ?? null, accounts: records }), 'utf8')
}

test('C-WAL13 the report reads every account and keeps a dead one as its own row', async () => {
  resetWalletCache()
  const box = sandbox()
  try {
    seedVault(box, [record('openid-a-0001'), record('openid-b-0002')])
    let calls = 0
    const report = await cloudWalletReport({
      ...box,
      now: () => 1_700_000_000_000,
      fetchImpl: async (url, init) => {
        calls += 1
        if (init.headers['Ual-Access-Openid'] === 'openid-b-0002') return { text: async () => '{"code":-1,"msg":"dead"}' }
        return { text: async () => JSON.stringify(okPayload()) }
      },
    })
    assert.equal(report.ok, true)
    assert.equal(report.accounts.length, 2)
    assert.equal(calls, 2)
    assert.equal(report.active, 'openid-a-0001')
    const dead = report.accounts.find((item) => item.openid === 'openid-b-0002')
    assert.equal(dead.ok, false)
    assert.equal(dead.reason, 'dead')
    assert.equal(report.accounts.find((item) => item.openid === 'openid-a-0001').ok, true)
  } finally {
    box.dispose()
  }
})

test('C-WAL14 the cache answers inside the TTL and re-reads after it (or on force)', async () => {
  resetWalletCache()
  const box = sandbox()
  try {
    seedVault(box, [record('openid-a-0001')])
    let calls = 0
    let clock = 1_700_000_000_000
    const fetchImpl = async () => {
      calls += 1
      return { text: async () => JSON.stringify(okPayload()) }
    }
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl })
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl })
    assert.equal(calls, 1, 'a second read inside the TTL is served from the cache')

    clock += WALLET_TTL_MS + 1
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl })
    assert.equal(calls, 2, 'past the TTL the endpoint is asked again')

    clock += 1
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl, force: true })
    assert.equal(calls, 3, 'force ignores the cache')

    // A rotated access token invalidates the entry even inside the TTL: the old reading
    // belonged to a credential that no longer exists.
    seedVault(box, [record('openid-a-0001', { accessToken: 'mv_token_rotated' })])
    clock += 1
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl })
    assert.equal(calls, 4, 'a new token is a new cache entry')
  } finally {
    resetWalletCache()
    box.dispose()
  }
})

test('C-WAL30 the cache lifetime follows ttlMs, so config.usageRefreshMs is not decorative', async () => {
  // v1.20.2 (audit-docs F8). `usageRefreshMs` shipped in `Config.dict()` with a 5 minute default
  // and was read by nobody: changing it in the settings panel did nothing and said nothing. It now
  // sets this cache's lifetime, which is the only usage-shaped number the console polls.
  const box = sandbox()
  try {
    seedVault(box, [record('openid-a-0001')])
    let calls = 0
    let clock = 1_700_000_000_000
    const fetchImpl = async () => {
      calls += 1
      return { text: async () => JSON.stringify(okPayload()) }
    }
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl, ttlMs: 1000 })
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl, ttlMs: 1000 })
    assert.equal(calls, 1, 'inside a one-second lifetime the cache answers')

    clock += 1001
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl, ttlMs: 1000 })
    assert.equal(calls, 2, 'past the configured lifetime the endpoint is asked again -- this is the whole point')

    // The default is still one minute when the option is absent or nonsense, otherwise a typo in
    // the config would turn every panel poll into a wallet request.
    clock += 1001
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl, ttlMs: Number.NaN })
    assert.equal(calls, 2, 'a non-numeric ttl falls back to WALLET_TTL_MS, not to zero')
    clock += WALLET_TTL_MS
    await cloudWalletReport({ ...box, now: () => clock, fetchImpl })
    assert.equal(calls, 3, 'and the fallback is still one minute, not immediate expiry')
  } finally {
    resetWalletCache()
    box.dispose()
  }
})
