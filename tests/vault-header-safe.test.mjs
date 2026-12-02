/**
 * R36 — a credential only has one job: to be put in a header.
 *
 * Node refuses any header value containing a control character, and what it throws
 * (`Cannot convert argument to a ByteString`) is folded into `MARVIS_INTERNAL` — an error that
 * says nothing about which account is broken or why. The realistic way to get one is a token
 * pasted or read out of a file with its trailing newline still attached, and the vault happily
 * stores it, lists the account as healthy, and fails every request.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  credentialsFromAccount,
  headerSafe,
  readCloudAccounts,
  updateAccountTokens,
} from '../.v2-test/targets/cloud-accounts.js'

function makeHome() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r36-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  return { home, dir, file: join(dir, 'cloud-accounts.json') }
}

function write(file, payload) {
  writeFileSync(file, JSON.stringify(payload, null, 2))
}

function record(overrides) {
  return {
    openid: 'oAN1EXAMPLEopenidAAAAAAA0000aaaa',
    label: '示例',
    loginType: 'QC',
    accessToken: 'token',
    refreshToken: 'refresh',
    guid: 'guid',
    expiresAt: 1_800_000_000,
    savedAt: 1_700_000_000,
    ...overrides,
  }
}

test('R36a a trailing newline is not part of the token', () => {
  const { home, file } = makeHome()
  try {
    write(file, { version: 1, active: null, accounts: [record({ accessToken: 'tok-abc\n' })] })
    const state = readCloudAccounts({ home, env: {} })
    assert.equal(state.accounts.length, 1)
    assert.equal(state.accounts[0].accessToken, 'tok-abc')
    assert.equal(credentialsFromAccount(state.accounts[0]).accessToken, 'tok-abc')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R36b an embedded CRLF cannot split the header', () => {
  const { home, file } = makeHome()
  try {
    write(file, {
      version: 1,
      active: null,
      accounts: [record({ accessToken: 'tok-abc\r\nX-Injected: 1', guid: 'g\u0000uid' })],
    })
    const state = readCloudAccounts({ home, env: {} })
    const credential = credentialsFromAccount(state.accounts[0])
    assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(credential.accessToken), false)
    assert.equal(credential.accessToken.includes('\n'), false)
    assert.equal(credential.accessToken.includes('\r'), false)
    assert.equal(credential.guid, 'guid')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R36c a token that is nothing but whitespace is not a credential', () => {
  const { home, file } = makeHome()
  try {
    write(file, {
      version: 1,
      active: null,
      accounts: [record({ accessToken: ' \r\n\t ' }), record({ openid: 'second-openid-0000', accessToken: 'ok' })],
    })
    const state = readCloudAccounts({ home, env: {} })
    assert.equal(state.accounts.length, 1)
    assert.equal(state.accounts[0].openid, 'second-openid-0000')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R36d a renewed token is cleaned before it is stored', () => {
  const { home, file } = makeHome()
  try {
    write(file, { version: 1, active: null, accounts: [record({})] })
    const state = updateAccountTokens(
      'oAN1EXAMPLEopenidAAAAAAA0000aaaa',
      { accessToken: '  renewed\r\n', refreshToken: 'refreshed\u0001' },
      { home, env: {} },
    )
    assert.equal(state.accounts[0].accessToken, 'renewed')
    assert.equal(state.accounts[0].refreshToken, 'refreshed')
    // and it survives the round trip through disk
    assert.equal(readCloudAccounts({ home, env: {} }).accounts[0].accessToken, 'renewed')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R36e ordinary values are left alone', () => {
  assert.equal(headerSafe('mv_abc-123_X'), 'mv_abc-123_X')
  assert.equal(headerSafe('   padded   '), 'padded')
  assert.equal(headerSafe(''), '')
  assert.equal(headerSafe(null), '')
  assert.equal(headerSafe('a\u0007b'), 'ab')
})
