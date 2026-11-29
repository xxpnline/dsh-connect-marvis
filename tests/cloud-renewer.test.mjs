/**
 * K-REN01..K-REN12: background lease renewal for the cloud path.
 *
 * The renewer is what keeps a signed-in account alive while nobody is talking to it. Two rules
 * are non-obvious and both are pinned here:
 *
 *   1. A renewal may EXTEND a lease but must never TRUNCATE it. The refresh endpoint always
 *      answers `expires_in: 7200`, even for a QQ login that was granted 60 days. Writing
 *      `now + 7200` over a healthy 60-day expiry is the reported "QQ lasts a year, WeChat dies
 *      the same day" defect. (K-REN06 is the regression test for exactly that.)
 *   2. Renewal must never throw out of the process. A corrupt vault yields an empty sweep, and
 *      one account's rejection is contained so the remaining accounts still get renewed.
 *
 * The vault is seeded on disk in its real shape (see cloud-accounts.ts): `expiresAt` is unix
 * SECONDS, while `savedAt` is unix MILLISECONDS (shouldRefresh() divides it by 1000 to derive
 * the lease length). The refresh call is injected, so no test touches the network.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { RENEW_FIRST_DELAY_MS, RENEW_TICK_MS, renewDueAccounts, startRenewalLoop } from '../.v2-test/targets/cloud-renewer.js'
import { cloudAccountsPath } from '../.v2-test/targets/cloud-accounts.js'

const DAY_MS = 24 * 60 * 60 * 1000
const DAY_S = 24 * 60 * 60
/** Fixed clock so the lease arithmetic is deterministic (2027-01-15T08:00:00Z). */
const NOW_MS = 1_800_000_000_000
const NOW_S = Math.floor(NOW_MS / 1000)

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-renew-'))
  return {
    home,
    env: { MARVIS_STATE_DIR: join(home, 'state') },
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** One vault record in the exact on-disk shape: savedAt is ms, expiresAt is seconds. */
function account(openid, overrides = {}) {
  return {
    openid,
    label: 'acct-' + openid.slice(-4),
    loginType: 'QC',
    accessToken: 'mv_old_' + openid,
    refreshToken: 'rt_' + openid,
    guid: 'guid-' + openid.slice(-4),
    expiresAt: NOW_S + 30 * DAY_S,
    savedAt: NOW_MS - 30 * DAY_MS,
    ...overrides,
  }
}

function vaultPath(box) {
  return cloudAccountsPath(box)
}

function seedVault(box, accounts) {
  const file = vaultPath(box)
  mkdirSync(dirname(file), { recursive: true })
  const state = { version: 1, active: accounts[0]?.openid ?? null, accounts }
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  return file
}

function readVault(box) {
  return JSON.parse(readFileSync(vaultPath(box), 'utf8'))
}

/** A successful refresh reply shaped exactly like parseRefreshResponse() output. */
function okReply(overrides = {}) {
  return { ok: true, expiresInSeconds: 7200, accessToken: 'mv_old', tokenChanged: false, ...overrides }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Poll a predicate so a background sweep is never raced by a fixed sleep. */
async function waitUntil(predicate, timeoutMs = 500, stepMs = 10) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await delay(stepMs)
  }
  return predicate()
}

test('K-REN01 the loop cadence constants are the documented ones', () => {
  assert.equal(RENEW_TICK_MS, 5 * 60 * 1000, 'the sweep runs every five minutes so an idle account is seen long before its lease ends')
  assert.equal(RENEW_FIRST_DELAY_MS, 15 * 1000, 'the first sweep waits fifteen seconds so a short-lived CLI process never reaches it')
})

test('K-REN02 an empty vault is an empty sweep, not an error', async () => {
  const box = sandbox()
  try {
    const sweep = await renewDueAccounts({ ...box, now: () => NOW_MS, refresh: async () => okReply() })
    assert.equal(sweep.attempted.length, 0, 'a vault with no accounts attempts nothing')
    assert.equal(sweep.renewed.length, 0, 'a vault with no accounts renews nothing')
    assert.equal(sweep.failed.length, 0, 'a vault with no accounts fails nothing')
    assert.equal(sweep.skipped, 0, 'a vault with no accounts skips nothing (there was nobody to skip)')
  } finally {
    box.dispose()
  }
})

test('K-REN03 a corrupt vault yields an empty sweep and never throws out of the process', async () => {
  const box = sandbox()
  try {
    const file = seedVault(box, [])
    writeFileSync(file, '{ this is not json', 'utf8')
    let refreshCalls = 0
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => {
        refreshCalls += 1
        return okReply()
      },
    })
    assert.equal(sweep.attempted.length, 0, 'a damaged vault cannot name a due account, so nothing is attempted')
    assert.equal(sweep.renewed.length, 0, 'a damaged vault renews nothing')
    assert.equal(sweep.failed.length, 0, 'a damaged vault is not reported as an account failure')
    assert.equal(sweep.skipped, 0, 'a damaged vault has no accounts to skip')
    assert.equal(refreshCalls, 0, 'the renewer must not reach the network when it cannot read the vault')
  } finally {
    box.dispose()
  }
})

test('K-REN04 an account far from expiry is skipped and refresh is never called', async () => {
  const box = sandbox()
  try {
    // 60-day lease with ~55 days left: the refresh window is half the lease, so it is not due.
    seedVault(box, [
      account('openid-far-0001', { savedAt: NOW_MS - 5 * DAY_MS, expiresAt: NOW_S + 55 * DAY_S }),
    ])
    let refreshCalls = 0
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => {
        refreshCalls += 1
        return okReply()
      },
    })
    assert.equal(sweep.skipped, 1, 'a healthy account with most of its lease left is counted as skipped')
    assert.equal(sweep.attempted.length, 0, 'a skipped account is not attempted')
    assert.equal(sweep.renewed.length, 0, 'a skipped account is not renewed')
    assert.equal(refreshCalls, 0, 'an account outside the window must not cost a network round-trip')
  } finally {
    box.dispose()
  }
})

test('K-REN05 an account inside the window is renewed and the new token is persisted', async () => {
  const box = sandbox()
  try {
    // Two-hour lease with 30 minutes left: remaining <= half the lease, so it is due.
    const openid = 'openid-due-0002'
    seedVault(box, [
      account(openid, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => okReply({ accessToken: 'mv_renewed_token', tokenChanged: true }),
    })
    assert.deepEqual(sweep.attempted, [openid], 'the due account is listed as attempted')
    assert.deepEqual(sweep.renewed, [openid], 'the successful renewal is listed for that account')
    assert.equal(sweep.failed.length, 0, 'a successful renewal reports no failure')
    assert.equal(sweep.skipped, 0, 'the only account was due, so nothing is skipped')

    const stored = readVault(box).accounts.find((item) => item.openid === openid)
    assert.equal(stored.accessToken, 'mv_renewed_token', 'the renewed access token must land on disk, otherwise the next process starts from the stale one')
    assert.equal(stored.savedAt, NOW_MS, 'a fresh lease must move savedAt, or the next run measures the new expiry against the old capture')
    assert.ok(stored.expiresAt >= NOW_S + 7200, 'the persisted expiry must cover at least the two-hour lease the server just granted')
  } finally {
    box.dispose()
  }
})

test('K-REN06 a 60-day lease is extended, never truncated by the 2-hour refresher reply (QQ-lasts-a-year / WeChat-dies-today regression)', async () => {
  const box = sandbox()
  try {
    // THE reported bug: QQ was granted 60 days and has 30 days left; the refresh endpoint still
    // answers `expires_in: 7200`. Writing now+7200 over the 60-day expiry is what made a healthy
    // account render as "expiring today" right after it was renewed.
    const openid = 'openid-qq-0003'
    const originalExpiresAt = NOW_S + 30 * DAY_S
    seedVault(box, [
      account(openid, { savedAt: NOW_MS - 30 * DAY_MS, expiresAt: originalExpiresAt }),
    ])
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => okReply({ expiresInSeconds: 7200, accessToken: 'mv_new', tokenChanged: true }),
    })
    assert.deepEqual(sweep.renewed, [openid], 'the inside-the-window 60-day account is renewed')

    const stored = readVault(box).accounts.find((item) => item.openid === openid)
    assert.notEqual(stored.expiresAt, NOW_S + 7200, 'a renewal must not pull a 60-day lease back to the two-hour refresher reply')
    assert.equal(stored.expiresAt, originalExpiresAt, 'a renewal may extend a lease but never truncate it, so the far-future expiry is kept verbatim')
    assert.ok(stored.expiresAt - NOW_S > 29 * DAY_S, 'the persisted expiry must still be about thirty days away, not two hours away')
  } finally {
    box.dispose()
  }
})

test('K-REN07 a rejected refresh lands in failed and leaves the vault untouched', async () => {
  const box = sandbox()
  try {
    const openid = 'openid-refused-0004'
    const file = seedVault(box, [
      account(openid, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    const before = readFileSync(file, 'utf8')
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => ({ ok: false, expiresInSeconds: 0, accessToken: '', tokenChanged: false }),
    })
    assert.deepEqual(sweep.attempted, [openid], 'a due account is attempted even when the server will refuse it')
    assert.deepEqual(sweep.failed, [openid], 'a refusal is reported per account rather than thrown')
    assert.equal(sweep.renewed.length, 0, 'a refused account is never reported as renewed')
    assert.equal(readFileSync(file, 'utf8'), before, 'a failed renewal must not rewrite the vault at all')
  } finally {
    box.dispose()
  }
})

test('K-REN08 a throwing refresh is contained and the next account still renews', async () => {
  const box = sandbox()
  try {
    const broken = 'openid-broken-0005'
    const healthy = 'openid-healthy-0006'
    seedVault(box, [
      account(broken, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
      account(healthy, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    const errors = []
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async (credentials) => {
        if (credentials.openid === broken) throw new Error('transport exploded')
        return okReply({ accessToken: 'mv_healthy_new', tokenChanged: true })
      },
      onError: (err, openid) => errors.push({ err, openid }),
    })
    assert.deepEqual(sweep.attempted, [broken, healthy], 'both due accounts are attempted in vault order')
    assert.deepEqual(sweep.failed, [broken], 'the throwing account is the only failure')
    assert.deepEqual(sweep.renewed, [healthy], 'one account throwing must not stop the remaining account from renewing')
    assert.equal(errors.length, 1, 'the injected failure is reported exactly once through onError')
    assert.equal(errors[0].openid, broken, 'onError names the account that actually failed')
    assert.equal(errors[0].err.message, 'transport exploded', 'onError receives the original error, not a lossy replacement')

    const stored = readVault(box).accounts.find((item) => item.openid === healthy)
    assert.equal(stored.accessToken, 'mv_healthy_new', 'the healthy account was written back despite the sibling failure')
  } finally {
    box.dispose()
  }
})

test('K-REN09 onRenewed reports the renewed account and the reply', async () => {
  const box = sandbox()
  try {
    const openid = 'openid-observed-0007'
    seedVault(box, [
      account(openid, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    const renewed = []
    await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => okReply({ accessToken: 'mv_observed_new', tokenChanged: true }),
      onRenewed: (renewedOpenid, result) => renewed.push({ renewedOpenid, result }),
    })
    assert.equal(renewed.length, 1, 'a success is announced exactly once')
    assert.equal(renewed[0].renewedOpenid, openid, 'onRenewed names the account that was renewed')
    assert.equal(renewed[0].result.accessToken, 'mv_observed_new', 'onRenewed carries the reply so a caller can project the new state without re-reading')
    assert.equal(renewed[0].result.expiresInSeconds, 7200, 'the reply keeps the lease the server actually reported')
  } finally {
    box.dispose()
  }
})

test('K-REN10 two accounts split correctly into skipped and renewed', async () => {
  const box = sandbox()
  try {
    const due = 'openid-due-0008'
    const far = 'openid-far-0009'
    seedVault(box, [
      account(due, { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
      account(far, { savedAt: NOW_MS - 5 * DAY_MS, expiresAt: NOW_S + 55 * DAY_S }),
    ])
    const sweep = await renewDueAccounts({
      ...box,
      now: () => NOW_MS,
      refresh: async () => okReply({ accessToken: 'mv_due_new', tokenChanged: true }),
    })
    assert.equal(sweep.skipped, 1, 'only the account outside the window is skipped')
    assert.deepEqual(sweep.attempted, [due], 'only the due account is attempted')
    assert.deepEqual(sweep.renewed, [due], 'only the due account is renewed')
    assert.deepEqual(sweep.failed, [], 'the healthy pair contains no failure')
  } finally {
    box.dispose()
  }
})

test('K-REN11 startRenewalLoop returns an idempotent stop that cancels the first sweep', async () => {
  const box = sandbox()
  try {
    seedVault(box, [
      account('openid-cancel-0010', { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    let refreshCalls = 0
    const stop = startRenewalLoop({
      ...box,
      now: () => NOW_MS,
      firstDelayMs: 20,
      refresh: async () => {
        refreshCalls += 1
        return okReply()
      },
    })
    assert.equal(typeof stop, 'function', 'the loop must hand back a stop function so an embedding host can shut it down')
    assert.doesNotThrow(() => stop(), 'the first stop call must not throw')
    assert.doesNotThrow(() => stop(), 'stopping an already-stopped loop is an idempotent no-op, not an error')
    await delay(80)
    assert.equal(refreshCalls, 0, 'stop() before the first tick means the background sweep never reaches the network')
  } finally {
    box.dispose()
  }
})

test('K-REN12 startRenewalLoop renews on the first tick and stop halts further sweeps', async () => {
  const box = sandbox()
  try {
    seedVault(box, [
      account('openid-loop-0011', { savedAt: NOW_MS - 90 * 60 * 1000, expiresAt: NOW_S + 30 * 60 }),
    ])
    let refreshCalls = 0
    const stop = startRenewalLoop({
      ...box,
      now: () => NOW_MS,
      firstDelayMs: 0,
      refresh: async () => {
        refreshCalls += 1
        return okReply({ accessToken: 'mv_loop_new', tokenChanged: true })
      },
    })
    try {
      const swept = await waitUntil(() => readVault(box).accounts[0].accessToken === 'mv_loop_new')
      assert.ok(swept, 'a zero first-delay sweeps as soon as the loop starts instead of waiting five minutes')
      assert.equal(refreshCalls, 1, 'exactly one renewal is attempted for the single due account')
    } finally {
      stop()
    }
    await delay(80)
    assert.equal(refreshCalls, 1, 'after stop() the loop performs no further sweeps')
  } finally {
    box.dispose()
  }
})
