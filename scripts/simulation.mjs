#!/usr/bin/env node
/**
 * v0.2 simulation orchestrator (P4).
 *
 * Six failure-injection scenarios, each in its own process with its own state directory,
 * plus the real headless profile pointed at the mock. The per-scenario work happens in
 * `sim-scenario.mjs`, which installs the net guard before importing the plugin.
 *
 * Usage:
 *   node scripts/simulation.mjs --scenario rate-limited --out <dir>
 *   node scripts/simulation.mjs --all --out <dir>
 *
 * Success (`--all`):
 *   SIM_PASS 6/6
 *   ZERO_REAL_REQUESTS=1
 *   NETLOG_NONMOCK=0
 *   HEADLESS_ANSWER=你好
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCENARIOS = ['rate-limited', 'cooldown', 'budget', 'no-account', 'auth-failover', 'normal']
const CHILD = fileURLToPath(new URL('./sim-scenario.mjs', import.meta.url))

function argValue(argv, name, fallback) {
  const index = argv.indexOf(name)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}

function runChild(scenario, outDir) {
  const stateDir = join(outDir, `state-${scenario}`)
  mkdirSync(stateDir, { recursive: true })
  const started = Date.now()
  const proc = spawnSync(process.execPath, [CHILD, '--scenario', scenario, '--out', outDir], {
    encoding: 'utf8',
    timeout: scenario === 'headless' ? 300000 : 120000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, MARVIS_STATE_DIR: stateDir },
  })
  const stdout = (proc.stdout || '').trim()
  const stderr = (proc.stderr || '').trim()
  const line = stdout
    .split('\n')
    .filter((entry) => entry.startsWith('SCENARIO_RESULT '))
    .pop()
  let summary = null
  if (line) {
    try {
      summary = JSON.parse(line.slice('SCENARIO_RESULT '.length))
    } catch {
      summary = null
    }
  }
  return {
    scenario,
    stateDir,
    exitCode: proc.status ?? (proc.error ? -1 : 0),
    ms: Date.now() - started,
    summary,
    stdout,
    stderr: stderr.slice(0, 4000),
  }
}

function fmtError(value) {
  return value === null || value === undefined ? 'none' : String(value)
}

function main() {
  const argv = process.argv.slice(2)
  const outIndex = argv.indexOf('--out')
  if (outIndex === -1 || !argv[outIndex + 1]) {
    // Refuse to default into process.cwd(): running from the plugin directory would
    // write evidence inside plugins/dsh-connect-marvis/artifacts.
    process.stderr.write('SIM_FAIL usage: --out <dir> is required\n')
    return 2
  }
  const outDir = resolve(argv[outIndex + 1])
  mkdirSync(outDir, { recursive: true })
  const all = argv.includes('--all')
  const only = argValue(argv, '--scenario', null)
  const list = only ? [only] : all ? [...SCENARIOS, 'headless'] : SCENARIOS

  const runs = list.map((scenario) => runChild(scenario, outDir))
  const report = { generatedAt: new Date().toISOString(), outDir, runs }
  writeFileSync(join(outDir, 'simulation-summary.json'), `${JSON.stringify(report, null, 2)}\n`)

  const lines = []
  for (const run of runs) {
    if (!run.summary) {
      lines.push(`${run.scenario.toUpperCase()} FAILED_TO_REPORT exit=${run.exitCode}`)
      if (run.stderr) lines.push(`  stderr: ${run.stderr.split('\n')[0]}`)
      continue
    }
    lines.push(
      `${run.scenario} MOCK_PORT=${run.summary.mockPort} FRAMES=${run.summary.frames} FRAMES_SOURCE=${run.summary.framesSource ?? 'client'} ` +
        `EXPECTED_ERROR=${fmtError(run.summary.expectedError)} ACTUAL_ERROR=${fmtError(run.summary.actualError)} ` +
        `ZERO_REAL=${run.summary.zeroReal === null || run.summary.zeroReal === undefined ? 'NA' : run.summary.zeroReal ? 1 : 0} PASS=${run.summary.allPass ? 1 : 0}`,
    )
  }

  const scenarios = runs.filter((run) => run.scenario !== 'headless')
  const measured = scenarios.length ? scenarios : runs
  const passed = measured.filter((run) => run.summary?.allPass === true).length
  const zeroReal = measured.every((run) => run.summary?.zeroReal === true)
  const nonMock = measured.reduce((total, run) => total + (run.summary?.net?.nonMock ?? 0), 0)
  const headless = runs.find((run) => run.scenario === 'headless')
  const headlessAnswer = headless?.summary?.headlessAnswer ?? null
  const headlessOk = headless?.summary?.allPass === true

  lines.push(`SIM_PASS ${passed}/${measured.length}`)
  lines.push(`ZERO_REAL_REQUESTS=${zeroReal ? 1 : 0}`)
  lines.push(`NETLOG_NONMOCK=${nonMock}`)
  if (headless) lines.push(`HEADLESS_ANSWER=${headlessAnswer ?? 'MISSING'}`)
  lines.push(`SIM_ALL_PASS=${passed === measured.length && zeroReal && nonMock === 0 && (!headless || headlessOk) ? 1 : 0}`)
  process.stdout.write(`${lines.join('\n')}\n`)

  const allPass = passed === measured.length && zeroReal && nonMock === 0 && (!headless || headlessOk)
  return allPass ? 0 : 1
}

process.exitCode = main()
