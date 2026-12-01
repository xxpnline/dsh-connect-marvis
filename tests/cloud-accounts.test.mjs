/**
 * K-ACC01..K-ACC12: the cloud account vault.
 *
 * The vault is the only place a cloud login survives the client being closed, so the rules it
 * must not break are: a damaged file is never silently reset (that would delete tokens the user
 * cannot re-derive), the HTTP projection never carries token material, and a spent login code
 * is reported as a spent code rather than as an empty account.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

import {
  authorizeUrl,
  cloudAccountsPath,
  exchangeCallback,
  listAccounts,
  credentialsFromAccount,
  maskAccount,
  parseCallback,
  readCloudAccounts,
  removeAccount,
  renameAccount,
  selectAccount,
  updateAccountTokens,
  upsertAccount,
  writeCloudAccounts,
} from '../lib/cloud-accounts.js'

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-acc-'))
  return {
    home,
    env: { MARVIS_STATE_DIR: join(home, 'state') },
    now: () => 1_700_000_000_000,
    dispose: () => rmSync(home, { recursive: true, force: true }),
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

test('K-ACC01 an empty vault lists nothing and does not create a file', () => {
  const box = sandbox()
  try {
    const state = readCloudAccounts(box)
    assert.deepEqual(state, { version: 1, active: null, accounts: [] })
    assert.equal(listAccounts(box).accounts.length, 0)
  } finally {
    box.dispose()
  }
})

test('K-ACC02 the first account becomes active, later ones do not steal it', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    const afterSecond = upsertAccount(record('openid-bbbb'), box)
    assert.equal(afterSecond.active, 'openid-aaaa')
    assert.equal(afterSecond.accounts.length, 2)
  } finally {
    box.dispose()
  }
})

test('K-ACC03 select, rename and remove move exactly one account', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    upsertAccount(record('openid-bbbb'), box)
    assert.equal(selectAccount('openid-bbbb', box).active, 'openid-bbbb')
    renameAccount('openid-bbbb', '  示例 用户  ', box)
    const listed = listAccounts(box)
    assert.equal(listed.accounts.find((a) => a.openid === 'openid-bbbb').label, '示例 用户')
    const afterRemove = removeAccount('openid-bbbb', box)
    assert.equal(afterRemove.accounts.length, 1)
    assert.equal(afterRemove.active, 'openid-aaaa', 'removing the active account falls back to the first one left')
  } finally {
    box.dispose()
  }
})

test('K-ACC04 the HTTP projection never carries token material', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    const view = listAccounts(box).accounts[0]
    const keys = Object.keys(view).sort()
    assert.deepEqual(keys, ['active', 'expired', 'expiresAt', 'hasRefresh', 'label', 'loginType', 'openid', 'savedAt', 'tail'])
    const json = JSON.stringify(view)
    assert.ok(!json.includes('mv_token_'), 'the access token must not appear')
    assert.ok(!json.includes('rt_'), 'the refresh token must not appear')
  } finally {
    box.dispose()
  }
})

test('K-ACC05 a damaged vault is an error, not an empty vault', () => {
  const box = sandbox()
  try {
    const file = cloudAccountsPath(box)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '{not json', 'utf8')
    assert.throws(() => readCloudAccounts(box), /STATE_CORRUPT|MARVIS_STATE_CORRUPT/)
    writeFileSync(file, '[]', 'utf8')
    assert.throws(() => readCloudAccounts(box), /STATE_CORRUPT|MARVIS_STATE_CORRUPT/)
  } finally {
    box.dispose()
  }
})

test('K-ACC06 a written vault is readable and keeps the active pointer', () => {
  const box = sandbox()
  try {
    const state = { version: 1, active: null, accounts: [record('openid-aaaa'), record('openid-bbbb')] }
    writeCloudAccounts(state, box)
    const reread = readCloudAccounts(box)
    assert.equal(reread.accounts.length, 2)
    assert.equal(reread.active, 'openid-aaaa', 'a null pointer resolves to the first account')
    const text = readFileSync(cloudAccountsPath(box), 'utf8')
    assert.ok(text.includes('mv_token_openid-aaaa'), 'the token is stored, only never published')
  } finally {
    box.dispose()
  }
})

test('K-ACC07 an unknown account is refused, and the vault is untouched', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    assert.throws(() => selectAccount('openid-zzzz', box), /no such account/)
    assert.throws(() => removeAccount('openid-zzzz', box), /no such account/)
    assert.equal(readCloudAccounts(box).accounts.length, 1)
  } finally {
    box.dispose()
  }
})

test('K-ACC08 an empty display name is refused', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    assert.throws(() => renameAccount('openid-aaaa', '   ', box), /cannot be empty/)
    assert.equal(listAccounts(box).accounts[0].label, 'acct-aaaa')
  } finally {
    box.dispose()
  }
})

test('K-ACC09 the authorize URL carries the app id and our callback', () => {
  const qq = authorizeUrl('QC', 'st1')
  assert.ok(qq.startsWith('https://graph.qq.com/oauth2.0/authorize?'))
  assert.ok(qq.includes('client_id=1903794758'))
  assert.ok(qq.includes('state=st1'))
  assert.ok(decodeURIComponent(qq).includes('login_type=QC'))
  const wx = authorizeUrl('WX', 'st2')
  assert.ok(wx.startsWith('https://open.weixin.qq.com/connect/qrconnect?'))
  assert.ok(wx.includes('appid=wxb650708317d56f88'))
})

test('K-ACC10 the callback parser accepts a URL, a bare query and a naked code', () => {
  assert.deepEqual(parseCallback('https://x/y?code=abc&state=s1'), { code: 'abc', state: 's1' })
  assert.deepEqual(parseCallback('code=abc&state=s2'), { code: 'abc', state: 's2' })
  assert.deepEqual(parseCallback('  abc  '), { code: 'abc', state: '' })
  assert.deepEqual(parseCallback(''), { code: '', state: '' })
})

test('K-ACC11 the exchange reads credentials out of Set-Cookie on a NON-followed redirect', async () => {
  const seen = []
  const fakeFetch = async (url, init) => {
    seen.push({ url: String(url), redirect: init.redirect })
    const headers = new Headers()
    headers.append('set-cookie', 'accesstoken=mv_live_token; Path=/; HttpOnly')
    headers.append('set-cookie', 'openid=openid-live; Path=/')
    headers.append('set-cookie', 'refreshtoken=rt_live; Path=/')
    headers.append('set-cookie', 'expires_in=7200; Path=/')
    headers.append('set-cookie', 'logintype=1; Path=/')
    return new Response('', { status: 302, headers })
  }
  const record = await exchangeCallback({ callback: 'https://x/y?code=the-code&state=st', loginType: 'QC', fetchImpl: fakeFetch })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].redirect, 'manual', 'a followed redirect would throw the credentials away')
  assert.ok(seen[0].url.includes('code=the-code'))
  assert.equal(record.openid, 'openid-live')
  assert.equal(record.accessToken, 'mv_live_token')
  assert.equal(record.refreshToken, 'rt_live')
  assert.equal(record.loginType, 'QC')
  assert.ok(record.expiresAt > 0)
})

test('K-ACC12 a spent code is reported as a rejected login, and a codeless callback never hits the network', async () => {
  let calls = 0
  const spent = async () => {
    calls += 1
    return new Response('{"code":-107,"msg":"RC_NO_AUTH_ERR"}', { status: 200 })
  }
  await assert.rejects(
    () => exchangeCallback({ callback: 'https://x/y?code=used', fetchImpl: spent }),
    /login rejected \(code -107\)/,
  )
  assert.equal(calls, 1)
  await assert.rejects(() => exchangeCallback({ callback: 'https://x/y?state=only', fetchImpl: spent }), /no code/)
  assert.equal(calls, 1, 'a callback without a code must not reach the network')
})

// --- v0.9: renewal writes back to the vault ------------------------------------------------

test('K-ACC13 updateAccountTokens rewrites only the fields it was given', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    upsertAccount(record('openid-bbbb'), box)
    const before = readCloudAccounts(box).accounts[0]
    const state = updateAccountTokens('openid-aaaa', { accessToken: 'mv_renewed', expiresAt: 1_900_000_000 }, box)
    const after = state.accounts.find((a) => a.openid === 'openid-aaaa')
    assert.equal(after.accessToken, 'mv_renewed', 'the renewed token lands on disk, not only in memory')
    assert.equal(after.expiresAt, 1_900_000_000)
    assert.equal(after.label, before.label, 'renewal is not a rename')
    assert.equal(after.refreshToken, before.refreshToken, 'an empty refreshToken in the response must not erase the stored one')
    assert.equal(after.guid, before.guid)
    assert.equal(after.savedAt, before.savedAt, 'the capture timestamp is the caller\'s business')
    const other = readCloudAccounts(box).accounts.find((a) => a.openid === 'openid-bbbb')
    assert.equal(other.accessToken, 'mv_token_openid-bbbb', 'other accounts are untouched')
    assert.equal(readCloudAccounts(box).active, 'openid-aaaa', 'renewal never moves the active pointer')
  } finally {
    box.dispose()
  }
})

test('K-ACC14 updateAccountTokens refuses an unknown account and leaves the file alone', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    const file = cloudAccountsPath(box)
    const before = readFileSync(file, 'utf8')
    assert.throws(() => updateAccountTokens('openid-zzzz', { accessToken: 'mv_x' }, box), /no such account/)
    assert.equal(readFileSync(file, 'utf8'), before, 'a refused write must not rewrite the vault')
  } finally {
    box.dispose()
  }
})

test('K-ACC15 updateAccountTokens ignores unusable values instead of corrupting the record', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    const state = updateAccountTokens('openid-aaaa', { accessToken: '', refreshToken: '', expiresAt: Number.NaN }, box)
    const after = state.accounts[0]
    assert.equal(after.accessToken, 'mv_token_openid-aaaa', 'an empty token is not a token')
    assert.equal(after.refreshToken, 'rt_openid-aaaa')
    assert.equal(after.expiresAt, 2_000_000_000)
    // A fractional expiry is floored, because the protocol keeps seconds.
    assert.equal(updateAccountTokens('openid-aaaa', { expiresAt: 1_900_000_000.7 }, box).accounts[0].expiresAt, 1_900_000_000)
  } finally {
    box.dispose()
  }
})

test('K-ACC16 a renewed vault still projects no token material', () => {
  const box = sandbox()
  try {
    upsertAccount(record('openid-aaaa'), box)
    updateAccountTokens('openid-aaaa', { accessToken: 'mv_renewed_secret', expiresAt: 1_900_000_000 }, box)
    const view = listAccounts(box).accounts[0]
    const json = JSON.stringify(view)
    assert.ok(!json.includes('mv_renewed_secret'), 'the HTTP projection must stay token-free after a renewal')
    assert.equal(view.expiresAt, 1_900_000_000)
    assert.equal(view.expired, false)
  } finally {
    box.dispose()
  }
})

test('K-ACC18 the vault keeps the device qimei36 instead of stamping the guid over it', () => {
  const box = sandbox()
  try {
    // v1.22. `credentialsFromAccount()` used to answer `qimei36: record.guid` unconditionally,
    // which is a different identifier: on this machine the live cookie carried a 36-char qimei
    // and an unrelated guid at the same time. The vault had no field to hold the real value, so
    // it was lost on capture and forged on every send.
    upsertAccount(record('openid-hhhh', { guid: 'guid-aaaa', qimei36: 'qimei-device-0001' }), box)
    const stored = readCloudAccounts(box).accounts.find((a) => a.openid === 'openid-hhhh')
    assert.equal(stored.qimei36, 'qimei-device-0001', 'the real device id survives a round trip')
    assert.equal(credentialsFromAccount(stored).qimei36, 'qimei-device-0001')

    // A record written before the field existed has no qimei; the fallback is explicit rather
    // than silently identical, and re-importing the live cookie is what fills it in.
    upsertAccount(record('openid-iiii', { guid: 'guid-bbbb' }), box)
    const legacy = readCloudAccounts(box).accounts.find((a) => a.openid === 'openid-iiii')
    assert.equal('qimei36' in legacy, false, 'an absent qimei stays absent on disk')
    assert.equal(credentialsFromAccount(legacy).qimei36, 'guid-bbbb', 'the fallback is visible, not asserted as truth')

    // Never the empty string: a blank value would be sent as a blank header field.
    upsertAccount(record('openid-jjjj', { qimei36: '' }), box)
    const blank = readCloudAccounts(box).accounts.find((a) => a.openid === 'openid-jjjj')
    assert.equal('qimei36' in blank, false)
  } finally {
    box.dispose()
  }
})

test('K-ACC17 a URI-encoded nickname reads back as a name, not as percent escapes', () => {
  const box = sandbox()
  try {
    // The Marvis cookie jar stores `nickname` URI-encoded, and the first capture script copied
    // that string into the vault verbatim. Rendering it raw is what put "%E5%BE%BD…" in the
    // console, so reading the vault decodes once and leaves an already-plain label alone.
    upsertAccount(record('openid-eeee', { label: '%E7%A4%BA%E4%BE%8B%20%E7%94%A8%E6%88%B7' }), box)
    upsertAccount(record('openid-ffff', { label: 'NORMAN（尾号 6874）…olkMt8' }), box)
    const listed = listAccounts(box).accounts
    assert.equal(listed.find((a) => a.openid === 'openid-eeee').label, '示例 用户')
    assert.equal(listed.find((a) => a.openid === 'openid-ffff').label, 'NORMAN（尾号 6874）…olkMt8')
    // A broken escape is kept verbatim rather than throwing or emptying the name.
    upsertAccount(record('openid-gggg', { label: '%' }), box)
    assert.equal(listAccounts(box).accounts.find((a) => a.openid === 'openid-gggg').label, '%')
  } finally {
    box.dispose()
  }
})
