/**
 * One policy writer: read the document, announce readiness, wait for the barrier, then write.
 *
 * Used by `tests/pool-policy-race.test.mjs` to prove the read-modify-write in `writePolicy` is
 * serialised across processes. A same-process test cannot show this: both halves run to completion
 * before the other caller starts.
 */
import { existsSync, writeFileSync } from 'node:fs'

const modulePath = process.env.POLICY_MODULE
const home = process.env.POLICY_HOME
const patch = JSON.parse(process.env.POLICY_PATCH ?? '{}')
const barrier = process.env.POLICY_BARRIER
const ready = process.env.POLICY_READY

if (!modulePath || !home || !barrier || !ready) {
  console.error('missing POLICY_MODULE / POLICY_HOME / POLICY_BARRIER / POLICY_READY')
  process.exit(2)
}

const pool = await import(new URL(`file:///${modulePath.replace(/\\/g, '/')}`).href)

// Announce that this writer is about to read, then hold until the parent releases both.
pool.readPolicy({ home, env: {} })
writeFileSync(ready, 'ready')

const deadline = Date.now() + 20_000
while (Date.now() < deadline) {
  if (existsSync(barrier)) break
  await new Promise((resolve) => setTimeout(resolve, 10))
}

await pool.writePolicy({ home, env: {} }, patch)
