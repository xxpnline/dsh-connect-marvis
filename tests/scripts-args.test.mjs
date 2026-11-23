import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const ARTIFACTS_DIR = join(PLUGIN_DIR, 'artifacts')

// X01/X02: the simulation scripts must refuse to run without `--out` rather than
// defaulting into process.cwd(). Running from the plugin directory used to create
// plugins/dsh-connect-marvis/artifacts, which is evidence pollution. Mutation check:
// restore the `join(process.cwd(), 'artifacts', ...)` default and these tests fail.
function runWithoutOut(script) {
  return spawnSync(process.execPath, [join(PLUGIN_DIR, 'scripts', script)], {
    cwd: PLUGIN_DIR,
    encoding: 'utf8',
    timeout: 30000,
  })
}

test('X01 simulation.mjs without --out exits 2 and writes nothing into the plugin', () => {
  const result = runWithoutOut('simulation.mjs')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /usage: --out <dir> is required/)
  assert.equal(existsSync(ARTIFACTS_DIR), false, 'no artifacts/ directory may be created')
})

test('X02 sim-scenario.mjs without --out exits 2 and writes nothing into the plugin', () => {
  const result = runWithoutOut('sim-scenario.mjs')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /usage: --out <dir> is required/)
  assert.equal(existsSync(ARTIFACTS_DIR), false, 'no artifacts/ directory may be created')
})
