/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * v1.24.2 R9 — the bench file loses rows when two writers overlap.
 *
 * `benchCloudAccount` is `readCloudPool()` → mutate → `writeCloudPool()`, with no lock and no
 * merge. Inside one process that is fine (both calls are synchronous, so nothing interleaves),
 * but the file is shared: a `dsh` running a turn, a second `dsh` window, and the renewal loop's
 * bench all read the same `cloud-pool.json`. Two of them benching different accounts means the
 * last writer wins and the other account is silently un-benched — it gets retried immediately,
 * which on a density-driven risk control is the worst possible outcome for an account that had
 * just been refused.
 *
 * These tests run real child processes, because the defect only exists across processes. An
 * in-process test would pass against the broken code and prove nothing.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const MODULE = join(HERE, '..', '.v2-test', 'targets', 'cloud-pool.js')
const NODE = process.execPath

/**
 * A state dir holding a vault with `count` accounts and no bench file yet.
 *
 * The files live under `<home>/marvis/`, because that is what `stateDir()` resolves for any
 * caller-supplied root. Writing them at the root instead makes every read fall through to the
 * real `%USERPROFILE%\.dsh\marvis` — which is exactly the mistake the first version of this
 * test made, and it looked like a product bug (an unrelated bench row appeared).
 */
function makeHome(count) {
  const home = mkdtempSync(join(tmpdir(), 'marvis-r9-'))
  const dir = join(home, 'marvis')
  mkdirSync(dir, { recursive: true })
  const accounts = []
  for (let i = 0; i < count; i += 1) {
    accounts.push({
      openid: `openid-r9-${i}`,
      label: `acct ${i}`,
      loginType: i % 2 === 0 ? 'QC' : 'WX',
      accessToken: `token-${i}`,
      refreshToken: `refresh-${i}`,
      guid: `guid-${i}`,
      expiresAt: 0,
      savedAt: 0,
    })
  }
  writeFileSync(join(dir, 'cloud-accounts.json'), `${JSON.stringify({ version: 1, active: accounts[0].openid, accounts }, null, 2)}\n`)
  return home
}

/**
 * Child program: bench one account, after a barrier file appears.
 *
 * The barrier is what makes the race deterministic enough to assert on: both children have read
 * the file before either writes, on every run.
 */
const CHILD = `
const pool = require(process.env.R9_MODULE)
const fs = require('node:fs')
const path = require('node:path')
const openid = process.env.R9_OPENID
const home = process.env.R9_HOME
const barrier = process.env.R9_BARRIER
// Read once to mirror the real call order (read -> decide -> write) and to make sure both
// children hold the pre-write content before either one writes.
pool.readCloudPool({ home })
fs.writeFileSync(barrier + '.' + process.pid, '')
const dir = path.dirname(barrier)
const base = path.basename(barrier)
const deadline = Date.now() + 5000
while (Date.now() < deadline) {
  if (fs.readdirSync(dir).filter((n) => n.startsWith(base)).length >= 2) break
}
pool.benchCloudAccount(openid, 60000, 'MARVIS_RATE_LIMITED', { home })
`

function childScript(home, openid) {
  const script = join(home, `child-${openid}.cjs`)
  writeFileSync(script, CHILD)
  return script
}

/** Spawn two children that both bench, concurrently, and wait for both to exit. */
function benchTwo(home, first, second) {
  const barrier = join(home, 'barrier')
  const base = { ...process.env, R9_MODULE: MODULE, R9_HOME: home, R9_BARRIER: barrier }
  const jobs = [first, second].map((openid) =>
    spawn(NODE, [childScript(home, openid)], { env: { ...base, R9_OPENID: openid }, stdio: 'ignore' }),
  )
  return Promise.all(
    jobs.map(
      (child) =>
        new Promise((resolve, reject) => {
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child exited ${code}`))))
          child.on('error', reject)
        }),
    ),
  )
}

function benchedRows(home) {
  const raw = JSON.parse(readFileSync(join(home, 'marvis', 'cloud-pool.json'), 'utf8'))
  return Object.keys(raw.benched ?? {}).sort()
}

function runInline(home, body) {
  execFileSync(NODE, ['-e', body], {
    env: { ...process.env, R9_MODULE: MODULE, R9_HOME: home },
    stdio: 'ignore',
  })
}

test('R9a: two processes benching different accounts both survive', async () => {
  const home = makeHome(2)
  try {
    await benchTwo(home, 'openid-r9-0', 'openid-r9-1')
    assert.deepEqual(benchedRows(home), ['openid-r9-0', 'openid-r9-1'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R9b: repeated overlap never drops a row', async () => {
  // A lost update is probabilistic under real scheduling; five rounds makes a silent pass
  // unlikely if the merge is missing.
  for (let round = 0; round < 5; round += 1) {
    const home = makeHome(2)
    try {
      await benchTwo(home, 'openid-r9-0', 'openid-r9-1')
      assert.deepEqual(benchedRows(home), ['openid-r9-0', 'openid-r9-1'], `round ${round}`)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }
})

test('R9c: a bench that already expired is not resurrected by the merge', async () => {
  const home = makeHome(2)
  try {
    writeFileSync(
      join(home, 'marvis', 'cloud-pool.json'),
      `${JSON.stringify({ version: 1, benched: { 'openid-r9-0': { until: Date.now() - 1000, reason: 'old' } } }, null, 2)}\n`,
    )
    runInline(home, "require(process.env.R9_MODULE).benchCloudAccount('openid-r9-1', 60000, 'MARVIS_QUOTA', { home: process.env.R9_HOME })")
    assert.deepEqual(benchedRows(home), ['openid-r9-1'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R9d: clearing a bench in one process keeps the other account benched', async () => {
  const home = makeHome(2)
  try {
    writeFileSync(
      join(home, 'marvis', 'cloud-pool.json'),
      `${JSON.stringify(
        {
          version: 1,
          benched: {
            'openid-r9-0': { until: Date.now() + 60000, reason: 'a' },
            'openid-r9-1': { until: Date.now() + 60000, reason: 'b' },
          },
        },
        null,
        2,
      )}\n`,
    )
    runInline(home, "require(process.env.R9_MODULE).clearCloudBench('openid-r9-0', { home: process.env.R9_HOME })")
    assert.deepEqual(benchedRows(home), ['openid-r9-1'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R9e: the vault is untouched by bench writes', async () => {
  const home = makeHome(2)
  try {
    const before = readFileSync(join(home, 'marvis', 'cloud-accounts.json'), 'utf8')
    await benchTwo(home, 'openid-r9-0', 'openid-r9-1')
    assert.equal(readFileSync(join(home, 'marvis', 'cloud-accounts.json'), 'utf8'), before)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
