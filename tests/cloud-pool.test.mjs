/**
 * Direct tests for `cloud-pool.ts`, the short-lived bench table that keeps a failing cloud
 * account out of rotation.
 *
 * Covered: path resolution, the tolerant reader (missing / expired / malformed / corrupt), the
 * write path that must never fail a turn, the bench and clear round-trips with their duration
 * rules, and every selection rule in `pickCloudAccount`.
 *
 * One design point matters for reading the assertions: this file is operational state, not
 * identity. The vault holds tokens the user cannot re-derive without logging in again, so a
 * damaged vault is a hard error; a damaged bench table only costs one extra failed call, so
 * every read here degrades to "nothing is benched" instead of throwing into a live turn.
 * `assertCloudPoolReadable` is the one deliberate exception, reserved for the console.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readCloudAccounts, writeCloudAccounts } from '../.v2-test/targets/cloud-accounts.js'
import {
  CLOUD_POOL_FILE,
  assertCloudPoolReadable,
  benchCloudAccount,
  benchOf,
  clearCloudBench,
  cloudBenchMsFor,
  cloudPoolPath,
  cloudSwitchableOn,
  pickCloudAccount,
  pickStartingAccount,
  readCloudPool,
  writeCloudPool,
} from '../.v2-test/targets/cloud-pool.js'

/** Frozen wall-clock instant: every call gets `now: () => NOW`, so no test depends on wall time. */
const NOW = Date.parse('2026-11-29T04:00:00.000Z')
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

/** An isolated home plus a private state dir, so no test can touch the real Marvis state. */
function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-pool-'))
  const env = { MARVIS_STATE_DIR: join(home, 'state') }
  return {
    home,
    env,
    dispose: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** Every pool call in this file goes through here, so the clock is never implicit. */
function optionsAt(box, extra = {}) {
  return { home: box.home, env: box.env, now: () => NOW, ...extra }
}

/** One vault record shaped like the ones the console writes. */
function account(openid, loginType, accessToken = `tok-${openid}`) {
  return {
    openid,
    label: openid,
    loginType,
    accessToken,
    refreshToken: `rt-${openid}`,
    guid: `guid-${openid}`,
    expiresAt: 1_900_000_000,
    savedAt: 1_800_000_000,
  }
}

function seedVault(box, active, accounts) {
  writeCloudAccounts({ version: 1, active, accounts }, optionsAt(box))
}

test('cloudPoolPath resolves under MARVIS_STATE_DIR and keeps the canonical filename', () => {
  const box = sandbox()
  try {
    const file = cloudPoolPath({ home: box.home, env: box.env })
    assert.equal(
      file.endsWith(CLOUD_POOL_FILE),
      true,
      'the path is printed by the console, so the pool filename is part of the visible contract',
    )
    assert.equal(
      file,
      join(box.env.MARVIS_STATE_DIR, CLOUD_POOL_FILE),
      'the MARVIS_STATE_DIR override must win over the home directory, or tests and the console would read different files',
    )
  } finally {
    box.dispose()
  }
})

test('cloudPoolPath falls back to <home>/marvis when MARVIS_STATE_DIR is unset', () => {
  const box = sandbox()
  try {
    assert.equal(
      cloudPoolPath({ home: box.home, env: {} }),
      join(box.home, 'marvis', CLOUD_POOL_FILE),
      'without the override the pool must live beside the vault and usage files, not in an unrelated directory',
    )
  } finally {
    box.dispose()
  }
})

test('a missing pool file is an empty table, not an error', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    const state = readCloudPool(options)
    assert.equal(state.version, 1, 'readers expect the versioned shape even on first run, so callers never special-case missing files')
    assert.equal(Object.keys(state.benched).length, 0, 'a first run must start with nobody benched, or the first account would be skipped')
    assert.equal(benchOf('acc-1', options), null, 'an unknown account is free and must read as null so callers can branch on one sentinel')
    assert.equal(existsSync(cloudPoolPath(options)), false, 'a pure read must not materialise the file, or a read-only state dir would look like a write failure')
    assert.doesNotThrow(
      () => assertCloudPoolReadable(options),
      'a file that does not exist yet has nothing to be corrupt about, so the console guard must stay quiet',
    )
  } finally {
    box.dispose()
  }
})

test('benchCloudAccount persists the reason where benchOf and the console can see it', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    benchCloudAccount('acc-1', MINUTE_MS, 'QUOTA', options)
    const bench = benchOf('acc-1', options)
    assert.equal(bench?.reason, 'QUOTA', 'the provider code is what the console turns into a sentence, so it must survive the round-trip')
    assert.equal(bench?.until, NOW + MINUTE_MS, 'the bench must last exactly the requested time measured from the injected clock')
    const onDisk = JSON.parse(readFileSync(cloudPoolPath(options), 'utf8'))
    assert.equal(onDisk.benched['acc-1'].reason, 'QUOTA', 'the bench must survive the process, otherwise the next call retries the dead account')
    assert.equal(onDisk.benched['acc-1'].until, NOW + MINUTE_MS, 'the on-disk deadline must match what benchOf reports, not a re-derived timestamp')
    assert.equal(benchOf('acc-2', options), null, 'benching one account must not affect its neighbours')
  } finally {
    box.dispose()
  }
})

test('readCloudPool drops expired and malformed rows instead of trusting the file', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    mkdirSync(box.env.MARVIS_STATE_DIR, { recursive: true })
    writeFileSync(
      cloudPoolPath(options),
      JSON.stringify({
        version: 1,
        benched: {
          expired: { until: NOW - 1, reason: 'QUOTA' },
          'at-now': { until: NOW, reason: 'QUOTA' },
          live: { until: NOW + 5_000, reason: 'MARVIS_RATE_LIMITED' },
          garbage: 'not a bench',
          'bad-until': { until: 'soon' },
          'bad-reason': { until: NOW + 1_000, reason: 42 },
        },
      }),
    )
    const state = readCloudPool(options)
    assert.equal('expired' in state.benched, false, 'a bench that has already expired must not keep a healthy account out of rotation')
    assert.equal(benchOf('expired', options), null, 'benchOf must never surface an expired row either, or the two readers would disagree')
    assert.equal('at-now' in state.benched, false, 'at the stated instant the account is free again; keeping it would waste one call')
    assert.equal('garbage' in state.benched, false, 'a row that cannot describe a deadline must not be treated as a bench')
    assert.equal('bad-until' in state.benched, false, 'a non-numeric deadline cannot expire, and a never-expiring bench would remove the account forever')
    assert.equal(state.benched.live.reason, 'MARVIS_RATE_LIMITED', 'a well-formed row in the same file must survive the malformed neighbours')
    assert.equal(state.benched['bad-reason'].reason, '', 'a non-string reason is normalised to an empty string rather than leaking a number into the console')
  } finally {
    box.dispose()
  }
})

test('benchCloudAccount ignores non-positive durations', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    benchCloudAccount('acc-1', 0, 'QUOTA', options)
    assert.equal(benchOf('acc-1', options), null, 'a zero-length bench means "this account is fine", so it must not remove it from rotation')
    benchCloudAccount('acc-1', -5_000, 'QUOTA', options)
    assert.equal(benchOf('acc-1', options), null, 'a negative duration is a policy bug, not a reason to bench; it must be clamped to a no-op')
    assert.equal(
      existsSync(cloudPoolPath(options)),
      false,
      'a no-op must not create or rewrite the file, or a broken policy value would keep touching disk on every call',
    )
  } finally {
    box.dispose()
  }
})

test('benchCloudAccount clamps an absurd duration to 24 hours', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    benchCloudAccount('acc-1', 30 * DAY_MS, 'QUOTA', options)
    const bench = benchOf('acc-1', options)
    assert.equal(
      bench.until - NOW,
      DAY_MS,
      'a misconfigured policy must not bench an account for a month, so the cap is exactly one day',
    )
    assert.equal(bench.until - NOW <= 24 * 60 * 60 * 1000, true, 'the documented guarantee is a ceiling, so nothing may exceed 24 hours')
    benchCloudAccount('acc-2', Number.NaN, 'QUOTA', options)
    assert.equal(benchOf('acc-2', options), null, 'an unusable duration is treated as "do not bench", never as "bench forever"')
  } finally {
    box.dispose()
  }
})

test('a corrupt pool file degrades to empty for readers but is surfaced by the guard', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    mkdirSync(box.env.MARVIS_STATE_DIR, { recursive: true })
    writeFileSync(cloudPoolPath(options), '{ this is not json', 'utf8')
    const state = readCloudPool(options)
    assert.equal(state.version, 1, 'a corrupt file still returns the normal shape, because every caller assumes an object')
    assert.equal(Object.keys(state.benched).length, 0, 'a damaged bench table costs one extra failed call, while throwing costs the whole turn')
    assert.equal(benchOf('anything', options), null, 'the tolerant reader must answer "nobody benched" rather than propagate the parse error')
    assert.throws(
      () => assertCloudPoolReadable(options),
      (err) => {
        assert.equal(err.code, 'MARVIS_STATE_CORRUPT', 'the console needs the canonical code to translate the sentence and to offer the repair')
        assert.equal(err.name, 'MarvisError', 'callers branch on the error class, so a plain Error would slip through the handling')
        return true
      },
      'the explicit guard must report corruption even though readCloudPool deliberately tolerates it',
    )
  } finally {
    box.dispose()
  }
})

test('writeCloudPool reports the path and never fails a turn when the state dir is unusable', () => {
  const box = sandbox()
  try {
    const blocked = join(box.home, 'blocked')
    writeFileSync(blocked, 'this is a file, so it cannot also be the state directory', 'utf8')
    const options = { home: box.home, env: { MARVIS_STATE_DIR: blocked }, now: () => NOW }
    let returned = null
    assert.doesNotThrow(
      () => {
        returned = writeCloudPool({ version: 1, benched: { 'acc-1': { until: NOW + MINUTE_MS, reason: 'QUOTA' } } }, options)
      },
      'a read-only or broken state dir must not abort the request; the bench is only an optimisation',
    )
    assert.equal(returned, join(blocked, CLOUD_POOL_FILE), 'the writer still reports the path it tried so the caller can log it')
    assert.equal(benchOf('acc-1', options), null, 'the bench could not be persisted, and losing it must look like "nobody benched" rather than an error')
  } finally {
    box.dispose()
  }
})

test('clearCloudBench removes a row and tolerates an unknown openid', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    benchCloudAccount('acc-1', MINUTE_MS, 'QUOTA', options)
    benchCloudAccount('acc-2', MINUTE_MS, 'MARVIS_AUTH', options)
    clearCloudBench('acc-1', options)
    assert.equal(benchOf('acc-1', options), null, 'a successful call must put the account straight back into rotation')
    const onDisk = JSON.parse(readFileSync(cloudPoolPath(options), 'utf8'))
    assert.equal('acc-1' in onDisk.benched, false, 'the row must be gone from disk too, or a restart would resurrect a bench that was already lifted')
    assert.equal(onDisk.benched['acc-2'].reason, 'MARVIS_AUTH', 'clearing one account must not clear the other benches in the same file')
    const state = clearCloudBench('never-seen', options)
    assert.equal(Object.keys(state.benched).length, 1, 'an unknown openid is a harmless no-op, not a rewrite that could drop other rows')
    assert.equal(benchOf('acc-2', options)?.reason, 'MARVIS_AUTH', 'the no-op path must leave the surviving bench untouched')
  } finally {
    box.dispose()
  }
})

test('pickCloudAccount skips the openids this call already tried', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    seedVault(box, 'acc-1', [account('acc-1', 'QC'), account('acc-2', 'QC'), account('acc-3', 'QC')])
    assert.equal(pickCloudAccount(options)?.openid, 'acc-1', 'with nothing excluded the first eligible account is the answer')
    assert.equal(
      pickCloudAccount({ ...options, exclude: ['acc-1'] })?.openid,
      'acc-2',
      'an account that already failed this call must not be offered again, or the retry loop would spin on the same identity',
    )
    assert.equal(
      pickCloudAccount({ ...options, exclude: ['acc-1', 'acc-2'] })?.openid,
      'acc-3',
      'the exclusion list is a set of every attempt so far, not just the last one',
    )
    assert.equal(
      pickCloudAccount({ ...options, exclude: ['acc-1', 'acc-2', 'acc-3'] }),
      null,
      'an exhausted pool returns null so the caller can report "no account" instead of looping forever',
    )
  } finally {
    box.dispose()
  }
})

test('pickCloudAccount skips benched accounts and re-admits them once the bench expires', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    seedVault(box, 'acc-1', [account('acc-1', 'QC'), account('acc-2', 'QC'), account('acc-3', 'QC')])
    benchCloudAccount('acc-1', MINUTE_MS, 'QUOTA', options)
    benchCloudAccount('acc-2', MINUTE_MS, 'MARVIS_AUTH', options)
    assert.equal(pickCloudAccount(options)?.openid, 'acc-3', 'a benched account is known to be failing right now, so it must not be picked again')
    const later = { ...options, now: () => NOW + 2 * MINUTE_MS }
    assert.equal(
      pickCloudAccount(later)?.openid,
      'acc-1',
      'a bench that has already expired must not keep a healthy account out of rotation',
    )
  } finally {
    box.dispose()
  }
})

test('pickCloudAccount prefers a login type other than the active account one', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    seedVault(box, 'qc-1', [account('qc-1', 'QC'), account('qc-2', 'QC'), account('wx-1', 'WX')])
    assert.equal(
      pickCloudAccount(options)?.openid,
      'wx-1',
      'a provider-wide outage hits one login type, so a different type is the safer first switch even when it is later in the vault',
    )
    benchCloudAccount('wx-1', MINUTE_MS, 'QUOTA', options)
    assert.equal(
      pickCloudAccount(options)?.openid,
      'qc-1',
      'when the preferred type is benched the pool still offers the active type rather than returning null',
    )
  } finally {
    box.dispose()
  }
})

test('pickCloudAccount skips an account without an access token and returns null when none qualifies', () => {
  const box = sandbox()
  try {
    const options = optionsAt(box)
    // The vault's own normaliser refuses a record with no access token, so a token-less row is
    // filtered one layer before the picker; asserting that keeps this test honest about which
    // guard actually does the work. (A whitespace-only token survives the normaliser and is
    // treated as usable by `Boolean(account.accessToken)` — a known gap, reported separately.)
    seedVault(box, 'qc-1', [account('qc-1', 'QC'), account('wx-1', 'WX', '')])
    assert.equal(
      readCloudAccounts(options).accounts.map((record) => record.openid).join(','),
      'qc-1',
      'a record with no token must never reach rotation, and the vault drops it before the picker can consider it',
    )
    assert.equal(pickCloudAccount(options)?.openid, 'qc-1', 'a token-less record cannot answer, so the usable account must win')
    assert.equal(
      pickCloudAccount({ ...options, exclude: ['qc-1'] }),
      null,
      'with only a token-less account left the picker must return null, never a record that would fail on its first request',
    )
    seedVault(box, null, [])
    assert.equal(pickCloudAccount(options), null, 'an empty vault is a normal state (nothing logged in) and must answer null instead of throwing')
  } finally {
    box.dispose()
  }
})

test('cloudSwitchableOn switches only on the four account-level codes', () => {
  const cases = [
    ['MARVIS_AUTH', true, 'a rejected token belongs to one identity, so another account may still answer'],
    ['QUOTA', true, 'an exhausted wallet is per account, and QUOTA is the literal string constant'],
    ['MARVIS_RATE_LIMITED', true, 'a rate limit is applied per account, so the next identity can take the call'],
    ['MARVIS_COOLDOWN', true, 'a cooldown is the same per-account backpressure as a rate limit'],
    ['MARVIS_RISK_BLOCKED', false, 'a provider-wide risk block is triggered BY rotating accounts, so the default must not rotate'],
    ['MARVIS_CONFIG', false, 'a bad setting would fail every account the same way, so switching would only waste a call'],
    ['MARVIS_UNREACHABLE', false, 'the gateway being down is not something another account can fix'],
    ['MARVIS_TIMEOUT', false, 'a timeout says nothing about the identity, so another account must not be burned for it'],
    ['MARVIS_GATEWAY_ERROR', false, 'a generic gateway error is not evidence that this account is unusable'],
    ['', false, 'an absent code must not be treated as switchable, or every unknown failure would rotate accounts'],
    ['quota', false, 'codes are compared literally, and a lowercase lookalike is not the QUOTA constant'],
  ]
  for (const [code, expected, why] of cases) {
    assert.equal(cloudSwitchableOn(code), expected, `switch decision for ${JSON.stringify(code)}: ${why}`)
  }
})

test('cloudBenchMsFor maps each switchable code to its policy duration', () => {
  const policy = { benchQuotaMs: 1_800_000, benchRateLimitMs: 120_000, benchAuthMs: 3_600_000 }
  assert.equal(cloudBenchMsFor('QUOTA', policy), 1_800_000, 'a spent wallet needs the longest rest, so QUOTA must use benchQuotaMs and not fall through')
  assert.equal(cloudBenchMsFor('MARVIS_RATE_LIMITED', policy), 120_000, 'a 429 clears quickly, so it must use benchRateLimitMs rather than the auth duration')
  assert.equal(cloudBenchMsFor('MARVIS_COOLDOWN', policy), 120_000, 'a cooldown is the same backpressure as a rate limit and must share its duration')
  assert.equal(cloudBenchMsFor('MARVIS_AUTH', policy), 3_600_000, 'an auth failure is the slowest to recover, so it must use benchAuthMs')
  assert.equal(
    cloudBenchMsFor('MARVIS_RISK_BLOCKED', policy),
    120_000,
    'v1.21: a risk block says the provider is refusing the machine, not that the account is bad — benching it for the auth window painted "paused 30 minutes" over eight perfectly good accounts',
  )
  assert.equal(
    cloudBenchMsFor('MARVIS_UNREACHABLE', policy),
    3_600_000,
    'any code that reaches this function without a rule still gets a finite duration, because a zero bench would silently disable the cooldown',
  )
})

// ---- v1.24.40: pickStartingAccount — a new turn must not start on a benched active ------------
function seedPolicy(box, patch) {
  mkdirSync(box.env.MARVIS_STATE_DIR, { recursive: true })
  writeFileSync(join(box.env.MARVIS_STATE_DIR, 'pool-policy.json'), JSON.stringify(patch))
}

function bench(box, openid, until) {
  writeFileSync(cloudPoolPath(optionsAt(box)), JSON.stringify({ version: 1, benched: { [openid]: { until, reason: 'QUOTA' } } }))
}

test('P-start1: a benched active starts the turn on a healthy alternate, vault untouched', () => {
  const box = sandbox()
  try {
    seedVault(box, 'primary', [account('primary', 'QC'), account('backup', 'WX')])
    seedPolicy(box, { autoSwitch: true, switchOnQuota: true })
    bench(box, 'primary', NOW + 30 * 60_000)
    const picked = pickStartingAccount(optionsAt(box))
    assert.equal(picked?.openid, 'backup', 'the new turn must skip the resting active')
    assert.equal(readCloudAccounts(optionsAt(box)).active, 'primary', 'R20: the vault selection is the user\'s, never rewritten by a bench')
  } finally {
    box.dispose()
  }
})

test('P-start2: two consecutive turns with a benched active both start healthy (no QUOTA burn)', () => {
  const box = sandbox()
  try {
    seedVault(box, 'primary', [account('primary', 'QC'), account('backup', 'WX')])
    seedPolicy(box, { autoSwitch: true, switchOnQuota: true })
    bench(box, 'primary', NOW + 30 * 60_000)
    // Simulating index.ts: every turn calls the hook; the stored active never changes.
    assert.equal(pickStartingAccount(optionsAt(box))?.openid, 'backup')
    assert.equal(pickStartingAccount(optionsAt(box))?.openid, 'backup', 'the second turn must not regress to the benched active')
  } finally {
    box.dispose()
  }
})

test('P-start3: autoSwitch off (policy or hard config) keeps the active account', () => {
  const box = sandbox()
  try {
    seedVault(box, 'primary', [account('primary', 'QC'), account('backup', 'WX')])
    bench(box, 'primary', NOW + 30 * 60_000)
    seedPolicy(box, { autoSwitch: false })
    assert.equal(pickStartingAccount(optionsAt(box))?.openid, 'primary', 'stored policy off means no silent starting-account change')
    seedPolicy(box, { autoSwitch: true, switchOnQuota: true })
    assert.equal(pickStartingAccount({ ...optionsAt(box), enabled: false })?.openid, 'primary', 'config hard-off wins over the stored policy')
  } finally {
    box.dispose()
  }
})

test('P-start4: an expired bench returns to the active account', () => {
  const box = sandbox()
  try {
    seedVault(box, 'primary', [account('primary', 'QC'), account('backup', 'WX')])
    seedPolicy(box, { autoSwitch: true, switchOnQuota: true })
    bench(box, 'primary', NOW - 1)
    assert.equal(pickStartingAccount(optionsAt(box))?.openid, 'primary', 'a bench that already expired must not keep diverting turns')
  } finally {
    box.dispose()
  }
})

test('P-start5: all accounts benched falls back to active instead of a local no-account', () => {
  const box = sandbox()
  try {
    seedVault(box, 'primary', [account('primary', 'QC'), account('backup', 'WX')])
    seedPolicy(box, { autoSwitch: true, switchOnQuota: true })
    writeFileSync(cloudPoolPath(optionsAt(box)), JSON.stringify({
      version: 1,
      benched: {
        primary: { until: NOW + 30 * 60_000, reason: 'QUOTA' },
        backup: { until: NOW + 30 * 60_000, reason: 'QUOTA' },
      },
    }))
    assert.equal(pickStartingAccount(optionsAt(box))?.openid, 'primary', 'with no healthy alternate the provider error must surface on the wire, not a local NO_ACCOUNT')
  } finally {
    box.dispose()
  }
})

test('P-start6: an empty vault returns null so the cookie-jar path stays intact', () => {
  const box = sandbox()
  try {
    seedVault(box, null, [])
    assert.equal(pickStartingAccount(optionsAt(box)), null)
  } finally {
    box.dispose()
  }
})
