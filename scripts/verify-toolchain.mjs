#!/usr/bin/env node
// V0 toolchain version gate — prints actual versions, asserts the pinned toolchain.
import { execFileSync } from 'node:child_process'

function run(cmd, args) {
  try {
    // shell:true is required on Windows where pnpm resolves to a .cmd shim
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: true }).trim()
  } catch (err) {
    return `ERR:${err.message}`
  }
}

const nodeV = process.version
const pnpmV = run('pnpm', ['--version'])
const tsdownV = run('pnpm', ['exec', 'tsdown', '--version'])
const tscV = run('pnpm', ['exec', 'tsc', '--version'])

const nodeMajor = Number(nodeV.slice(1).split('.')[0])
const problems = []
if (!(nodeMajor >= 22)) problems.push(`node ${nodeV} < 22`)
if (!/^\d+\.\d+\.\d+/.test(pnpmV)) problems.push(`pnpm unreadable: ${pnpmV}`)
if (!tsdownV.includes('0.22.2')) problems.push(`tsdown not 0.22.2: ${tsdownV}`)
if (!tscV.includes('5.9.3')) problems.push(`tsc not 5.9.3: ${tscV}`)

console.log(`TOOLCHAIN_OK node=${nodeV} pnpm=${pnpmV} tsdown=${tsdownV.split('\n')[0]} tsc=${tscV}`)
if (problems.length) {
  console.error('TOOLCHAIN_FAIL ' + problems.join(' | '))
  process.exit(1)
}
