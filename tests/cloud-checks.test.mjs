/**
 * C-CLD01..C-CLD18: the cloud half of the diagnostics list (`src/cloud-checks.ts`, v1.15).
 *
 * These verdicts replaced seven gateway checks that could only ever say "no Marvis client
 * installed" on a machine that never had one. What makes them worth testing separately is the
 * rule that a missing or unreadable vault must never turn into a clean bill of health: a `null`
 * `CloudFacts` has to produce a finding, not silence.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { STRANDED_WINDOW_MS, cloudFacts, cloudVerdicts } from '../.v2-test/targets/cloud-checks.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_700_000_000_000
const nowSec = Math.floor(NOW / 1000)

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'marvis-chk-'))
  return {
    home,
    env: { MARVIS_STATE_DIR: join(home, 'state') },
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
    expiresAt: nowSec + 30 * 86400,
    savedAt: NOW,
    ...overrides,
  }
}

function seedVault(box, records, active = records[0]?.openid ?? null) {
  const dir = join(box.home, 'state')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'cloud-accounts.json'), JSON.stringify({ version: 1, active, accounts: records }), 'utf8')
}

function facts(overrides = {}) {
  return {
    accounts: 1,
    usable: 1,
    active: 'openid-test-0001',
    renewing: 1,
    stranded: 0,
    expired: 0,
    nearestDays: 30,
    // No `addon` key: a hand-built facts object that never probed the addon must stay quiet,
    // which is exactly the behaviour those five-verdict assertions pin down.
    riskPausedMs: 0,
    ...overrides,
  }
}

/** The verdict for one id, which is all most cases care about. */
function verdict(factsValue, id) {
  const found = cloudVerdicts(factsValue).find((item) => item.id === id)
  assert.ok(found, `verdict ${id} is emitted`)
  return found
}

test('C-CLD01 the strand window is seven days', () => {
  assert.equal(STRANDED_WINDOW_MS, 7 * DAY)
})

test('C-CLD02 an empty vault reads as zeroes without creating a file', () => {
  const box = sandbox()
  try {
    const read = cloudFacts({ ...box, now: NOW })
    assert.equal(read.accounts, 0)
    assert.equal(read.usable, 0)
    assert.equal(read.active, null)
    assert.equal(read.renewing, 0)
    assert.equal(read.stranded, 0)
    assert.equal(read.expired, 0)
    assert.equal(read.nearestDays, null)
  } finally {
    box.dispose()
  }
})

test('C-CLD03 an unreadable vault throws so the caller can report it as a failure', () => {
  const box = sandbox()
  try {
    const dir = join(box.home, 'state')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'cloud-accounts.json'), '{not json', 'utf8')
    assert.throws(() => cloudFacts({ ...box, now: NOW }))
  } finally {
    box.dispose()
  }
})

test('C-CLD04 expiry is unix SECONDS; a day-scale comparison must not overflow', () => {
  const box = sandbox()
  try {
    // Ten days out, expressed in seconds. A millisecond read would call this account decades
    // expired, which is exactly the kind of silent wrongness this pins.
    seedVault(box, [record('openid-a-0001', { expiresAt: nowSec + 10 * 86400 })])
    const read = cloudFacts({ ...box, now: NOW })
    assert.equal(read.expired, 0)
    assert.equal(read.usable, 1)
    assert.equal(read.nearestDays, 10)
  } finally {
    box.dispose()
  }
})

test('C-CLD05 expired accounts count as expired and are not usable', () => {
  const box = sandbox()
  try {
    seedVault(box, [
      record('openid-a-0001', { expiresAt: nowSec - 86400 }),
      record('openid-b-0002', { expiresAt: nowSec + 5 * 86400 }),
    ])
    const read = cloudFacts({ ...box, now: NOW })
    assert.equal(read.accounts, 2)
    assert.equal(read.expired, 1)
    assert.equal(read.usable, 1)
    // The nearest future expiry, not the already-past one.
    assert.equal(read.nearestDays, 5)
  } finally {
    box.dispose()
  }
})

test('C-CLD06 an account with a refresh token renews; one without and near expiry is stranded', () => {
  const box = sandbox()
  try {
    seedVault(box, [
      record('openid-a-0001', { expiresAt: nowSec + 3 * 86400, refreshToken: 'rt_a' }),
      record('openid-b-0002', { expiresAt: nowSec + 3 * 86400, refreshToken: '' }),
      record('openid-c-0003', { expiresAt: nowSec + 20 * 86400, refreshToken: '' }),
    ])
    const read = cloudFacts({ ...box, now: NOW })
    assert.equal(read.renewing, 1, 'only the one with a token renews')
    assert.equal(read.stranded, 1, 'near-expiry and no token is stranded; far-out is not')
    assert.equal(read.nearestDays, 3)
  } finally {
    box.dispose()
  }
})

test('C-CLD07 an account with no expiry at all is usable but not on the nearest list', () => {
  const box = sandbox()
  try {
    seedVault(box, [record('openid-a-0001', { expiresAt: 0 })])
    const read = cloudFacts({ ...box, now: NOW })
    assert.equal(read.expired, 0)
    assert.equal(read.usable, 1)
    assert.equal(read.nearestDays, null)
    assert.equal(read.renewing, 0)
    assert.equal(read.stranded, 0)
  } finally {
    box.dispose()
  }
})

test('C-CLD08 the active openid comes from the vault, not from row order', () => {
  const box = sandbox()
  try {
    seedVault(box, [record('openid-a-0001'), record('openid-b-0002')], 'openid-b-0002')
    assert.equal(cloudFacts({ ...box, now: NOW }).active, 'openid-b-0002')
  } finally {
    box.dispose()
  }
})

test('C-CLD09 a null vault read is a finding, never a clean bill of health', () => {
  const verdicts = cloudVerdicts(null)
  assert.equal(verdicts.length, 5)
  const vault = verdict(null, 'cloud.vault')
  assert.equal(vault.level, 'fail')
  assert.match(vault.detail, /读取云端账号库失败/)
  assert.equal(verdict(null, 'cloud.usable').level, 'warn')
  assert.equal(verdict(null, 'cloud.renewal').level, 'warn')
  assert.equal(verdict(null, 'cloud.credits').level, 'warn')
  assert.equal(verdict(null, 'cloud.active').level, 'warn')
})

test('C-CLD10 an omitted facts field behaves exactly like a failed read', () => {
  // `undefined` and `null` are the same finding: nobody read the vault.
  assert.equal(JSON.stringify(cloudVerdicts(undefined)), JSON.stringify(cloudVerdicts(null)))
})

test('C-CLD11 five verdicts are always emitted, in a stable order', () => {
  const ids = cloudVerdicts(facts()).map((item) => item.id)
  assert.deepEqual(ids, ['cloud.vault', 'cloud.usable', 'cloud.renewal', 'cloud.credits', 'cloud.active'])
})

test('C-CLD19 a finished risk window is reported as history, not as a fault', () => {
  const item = verdict(facts({ riskWindow: { minutes: 335, open: false, startedAt: 1, endedAt: 2, count: 12 } }), 'cloud.riskHistory')
  assert.equal(item.level, 'ok', 'a window that ended is not a fault')
  assert.equal(item.label, '上次风控')
  assert.match(item.detail, /5 小时 35 分/)
  assert.match(item.detail, /12 次拒绝/)
  assert.match(item.detail, /恢复正常/)
})

test('C-CLD20 an open risk window is a warning and says how long it has lasted', () => {
  const item = verdict(facts({ riskPausedMs: 30_000, riskWindow: { minutes: 42, open: true, startedAt: 1, endedAt: 0, count: 3 } }), 'cloud.riskHistory')
  assert.equal(item.level, 'warn')
  assert.equal(item.label, '风控中')
  assert.match(item.detail, /42 分钟/)
  assert.match(item.detail, /3 次拒绝/)
  assert.match(item.detail, /不要连续重试/)
  // The short-window branch has to render minutes, not a zero-hour prefix.
  const short = verdict(facts({ riskWindow: { minutes: 9, open: false, startedAt: 1, endedAt: 2, count: 1 } }), 'cloud.riskHistory')
  assert.match(short.detail, /9 分钟/)
  // No window at all: no line. `null` is 'not probed', and a healthy machine has nothing to say.
  assert.equal(cloudVerdicts(facts()).some((v) => v.id === 'cloud.riskHistory'), false)
})

test('C-CLD12 every verdict is bilingual and says something in both languages', () => {
  for (const item of cloudVerdicts(facts())) {
    assert.equal(typeof item.label, 'string')
    assert.equal(typeof item.labelEn, 'string')
    assert.ok(item.label.length > 0, `${item.id}.label`)
    assert.ok(item.labelEn.length > 0, `${item.id}.labelEn`)
    assert.ok(item.detail.length > 0, `${item.id}.detail`)
    assert.equal(['ok', 'warn', 'fail'].includes(item.level), true, `${item.id} level`)
    // A verdict that leaked a whole openid or a token would be a worse bug than no verdict.
    assert.equal(/token\s*[=:]/i.test(item.detail), false, `${item.id} leaks a token assignment`)
    assert.equal(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}/.test(item.detail), false, `${item.id} leaks a uuid`)
  }
})

test('C-CLD13 an empty vault is a warning on the first two counts and never ok', () => {
  const empty = facts({ accounts: 0, usable: 0, active: null, renewing: 0, stranded: 0, expired: 0, nearestDays: null })
  assert.equal(verdict(empty, 'cloud.vault').level, 'warn')
  assert.match(verdict(empty, 'cloud.vault').detail, /空的/)
  assert.equal(verdict(empty, 'cloud.usable').level, 'fail')
  assert.equal(verdict(empty, 'cloud.renewal').level, 'warn')
  assert.equal(verdict(empty, 'cloud.credits').level, 'warn')
  assert.equal(verdict(empty, 'cloud.active').level, 'warn')
})

test('C-CLD14 all accounts expired is a hard failure on usable', () => {
  const dead = facts({ accounts: 2, usable: 0, expired: 2 })
  const usable = verdict(dead, 'cloud.usable')
  assert.equal(usable.level, 'fail')
  assert.match(usable.detail, /2 个账号全部过期/)
})

test('C-CLD15 a stranded account is a renewal warning that names the window', () => {
  const read = facts({ stranded: 2, nearestDays: 3 })
  const renewal = verdict(read, 'cloud.renewal')
  assert.equal(renewal.level, 'warn')
  assert.match(renewal.detail, /2 个账号/)
  assert.match(renewal.detail, /3 天/)
})

test('C-CLD16 an active account is ok and names its tail; a missing one is a warning', () => {
  const chosen = verdict(facts({ active: 'openid-test-9abc' }), 'cloud.active')
  assert.equal(chosen.level, 'ok')
  assert.match(chosen.detail, /9abc/)

  const none = verdict(facts({ active: null }), 'cloud.active')
  assert.equal(none.level, 'warn')
  assert.match(none.detail, /没有选中任何一个/)

  // Active but every account is dead: the selection exists, the capability does not.
  const dead = verdict(facts({ active: 'openid-test-9abc', usable: 0 }), 'cloud.active')
  assert.equal(dead.level, 'warn')
})

test('C-CLD17 the healthy path is ok everywhere', () => {
  const verdicts = cloudVerdicts(facts())
  assert.equal(verdicts.length, 5)
  for (const item of verdicts) assert.equal(item.level, 'ok', `${item.id} should be ok on a healthy vault`)
})

test('C-CLD18 a short active id is not sliced into nonsense', () => {
  // `slice(-4)` on a 3-character id would return the whole string anyway, but a 1-character id
  // must not produce "4 characters of tail" fabricated from nothing.
  const short = verdict(facts({ active: 'ab' }), 'cloud.active')
  assert.match(short.detail, /ab/)
  assert.equal(short.detail.includes('undefined'), false)
})
