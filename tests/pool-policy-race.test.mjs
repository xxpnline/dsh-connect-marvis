/**
 * R30 — two DSH windows saving the policy at the same time lose one of the two edits.
 *
 * `writePolicy` reads the file, merges the patch, writes the whole document back, with no lock.
 * Inside one process that is atomic enough (both halves are synchronous), but the console is not
 * one process: the desktop app, a second window, the CLI and anything else sharing the state
 * directory each read the old document and each write their own merge. The second one silently
 * reverts the first — and the user sees "saved" twice.
 *
 * The read side is deliberately tolerant (a damaged file degrades to the defaults), so the loss is
 * invisible: nothing reports it, the panel just shows a switch flipped back.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { policyPath, readPolicy, writePolicy } from '../.v2-test/targets/pool.js'

const POOL_MODULE = fileURLToPath(new URL('../.v2-test/targets/pool.js', import.meta.url))
const WORKER = fileURLToPath(new URL('./fixtures/policy-writer.mjs', import.meta.url))

function makeHome() {
  return mkdtempSync(join(tmpdir(), 'marvis-policy-race-'))
}

/** Start one writer child that reads, then waits for the barrier, then writes its patch. */
function startWriter(home, patch, barrier, ready) {
  const child = spawn(process.execPath, [WORKER], {
    env: {
      ...process.env,
      POLICY_MODULE: POOL_MODULE,
      POLICY_HOME: home,
      POLICY_PATCH: JSON.stringify(patch),
      POLICY_BARRIER: barrier,
      POLICY_READY: ready,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let err = ''
  child.stderr.on('data', (chunk) => { err += String(chunk) })
  return new Promise((resolve, reject) => {
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`writer exited ${code}: ${err}`))))
  })
}

test('R30a: two processes patching different switches both survive', async () => {
  const home = makeHome()
  await writePolicy({ home, env: {} }, { switchOnQuota: true, switchOnRateLimit: true })
  const barrier = join(home, 'barrier')
  const readyA = join(home, 'ready-a')
  const readyB = join(home, 'ready-b')
  mkdirSync(home, { recursive: true })
  const done = Promise.all([
    startWriter(home, { switchOnQuota: false }, barrier, readyA),
    startWriter(home, { switchOnRateLimit: false }, barrier, readyB),
  ])
  // Wait for both children to have read the document before letting either write.
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    try {
      if (readFileSync(readyA, 'utf8') && readFileSync(readyB, 'utf8')) break
    } catch {
      /* not yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  writeFileSync(barrier, 'go')
  await done
  const stored = readPolicy({ home, env: {} })
  assert.equal(stored.switchOnQuota, false, 'the first save survived')
  assert.equal(stored.switchOnRateLimit, false, 'and so did the second')
})

test('R30b: a save leaves one valid document with a timestamp', async () => {
  const home = makeHome()
  // Sequential on purpose: the cross-process case is R30a, and repeating it here only adds a
  // second chance to be slow without proving anything R30a has not already proven.
  await writePolicy({ home, env: {} }, { switchOnQuota: false })
  const raw = JSON.parse(readFileSync(policyPath(home, {}), 'utf8'))
  assert.equal(typeof raw.updatedAt, 'string')
  assert.ok(raw.updatedAt.length > 0)
})
