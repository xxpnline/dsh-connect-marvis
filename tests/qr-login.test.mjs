/**
 * Q-01..Q-06: the in-console sign-in round.
 *
 * The round exists because the sign-in code is single-use: the browser consumed it before the
 * console could see the address, so the console has to drive its own throwaway browser and read
 * the callback out of the address bar itself. Everything here is pure bookkeeping — the tests
 * never start a browser.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, mkdirSync, mkdtempSync, openSync } from 'node:fs'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Poll until `done()` is true. Returns the elapsed time; throws at the deadline. */
async function waitFor(done, label, deadlineMs = 8000) {
  const started = Date.now()
  while (Date.now() - started < deadlineMs) {
    if (done()) return Date.now() - started
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`still not true after ${deadlineMs} ms: ${label}`)
}

import {
  QR_LIFETIME_MS,
  authorizeUrlFor,
  callbackFromUrl,
  closeQrSession,
  findBrowser,
  listQrSessions,
  markQrSessionDone,
  qrSessionGuid,
  readQrSession,
  startQrSession,
} from '../lib/qr-login.js'

test('Q-01 the authorize URL carries the app id, the callback and the state', () => {
  const qc = authorizeUrlFor('QC', 'st123')
  assert.ok(qc.startsWith('https://graph.qq.com/oauth2.0/authorize?'))
  assert.ok(qc.includes('client_id=1903794758'))
  assert.ok(qc.includes('state=st123'))
  assert.ok(qc.includes(encodeURIComponent('marvis_client_login/marvis_oauth').slice(0, 10)))

  const wx = authorizeUrlFor('WX', 'st456')
  assert.ok(wx.startsWith('https://open.weixin.qq.com/connect/qrconnect?'))
  assert.ok(wx.includes('appid=wxb650708317d56f88'))
  assert.ok(wx.endsWith('#wechat_redirect'))
  assert.ok(wx.includes('state=st456'))
})

test('Q-02 only an address that actually landed on the callback is a callback', () => {
  assert.deepEqual(callbackFromUrl('https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth?login_type=QC&code=abc&state=s1'), {
    callback: 'https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth?login_type=QC&code=abc&state=s1',
    code: 'abc',
  })
  // The minted authorize page is not the callback, even though it carries a state.
  assert.equal(callbackFromUrl('https://graph.qq.com/oauth2.0/authorize?state=s1').code, '')
  // A callback page that arrived without a code (an error landing) is not usable either.
  assert.equal(callbackFromUrl('https://yybadaccess.3g.qq.com/marvis_client_login/marvis_oauth?login_type=QC').code, '')
  assert.equal(callbackFromUrl('').code, '')
})

test('Q-03 an unknown session reads as null and never as an empty success', () => {
  assert.equal(readQrSession('qr_does_not_exist'), null)
  assert.equal(qrSessionGuid('qr_does_not_exist'), '')
  // Closing something that was never opened is a no-op rather than a throw.
  closeQrSession('qr_does_not_exist')
  assert.ok(Array.isArray(listQrSessions()))
})

test('Q-04 markQrSessionDone on an unknown id is a no-op', () => {
  assert.doesNotThrow(() => markQrSessionDone('qr_does_not_exist'))
})

test('Q-05 a login type the endpoint does not know is refused before any browser starts', async () => {
  // The env-independence probe calls every export with no arguments; this guard is what keeps
  // that call from launching Chromium and holding a thousand-millisecond timeout open.
  await assert.rejects(() => startQrSession('XX'), /loginType must be QC or WX/)
  await assert.rejects(() => startQrSession(''), /loginType must be QC or WX/)
})

test('Q-06 a requested browser path that is not there is reported, not silently replaced', () => {
  assert.throws(() => findBrowser('H:/definitely/not/a/browser.exe'), /browser not found/)
  // The lifetime is a policy number the console quotes in its own copy.
  assert.equal(QR_LIFETIME_MS, 240_000)
})

test('Q-07 a profile the browser keeps locked is swept on a retry, not abandoned', async () => {
  // The one-shot rmSync in stop() leaks ~11 MB per round when Windows holds the handles open.
  // A plain open file handle does not deny deletion, so the retry loop is driven by injecting a
  // remover that fails twice - exactly the shape of EBUSY after kill().
  const { sweepProfileForTest } = await import('../lib/qr-login.js')
  const dir = mkdtempSync(join(tmpdir(), 'marvis-qr-probe-'))
  let calls = 0
  const flaky = (path) => {
    calls += 1
    if (calls <= 2) throw new Error('EBUSY: resource busy or locked')
    rmSync(path, { recursive: true, force: true })
  }
  try {
    sweepProfileForTest(dir, flaky)
    await waitFor(() => calls >= 3, 'the sweeper retried twice')
    assert.equal(calls, 3, 'the sweeper retried twice after the first failure')
    assert.equal(existsSync(dir), false, 'the third attempt finished the sweep')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Q-08 sweeping a temp root removes only this plugin’s profiles', async () => {
  const { sweepQrProfiles } = await import('../lib/qr-login.js')
  const root = mkdtempSync(join(tmpdir(), 'marvis-qr-root-'))
  try {
    mkdirSync(join(root, 'marvis-qr-aaa'))
    mkdirSync(join(root, 'marvis-qr-bbb'))
    mkdirSync(join(root, 'somebody-else'))
    const removed = sweepQrProfiles(root)
    assert.equal(removed, 2)
    await waitFor(() => !existsSync(join(root, 'marvis-qr-aaa')), 'the first profile is gone')
    assert.equal(existsSync(join(root, 'marvis-qr-aaa')), false)
    assert.equal(existsSync(join(root, 'marvis-qr-bbb')), false)
    assert.equal(existsSync(join(root, 'somebody-else')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
