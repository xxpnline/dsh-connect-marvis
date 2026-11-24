// Verify that every approved runtime module is covered by a test, either directly
// (`tests/<name>.test.mjs`) or through the module import graph from a directly-tested module.
//
// Why this exists: ATTACK W (review round 3) emptied a module body in place — same path, same
// count, same status — and the four build gates stayed green. The tests DID catch it
// (`tests/cloud-refresh.test.mjs` went red), but nothing declared that dependency, so "the gates
// are green" said nothing about the module being tested. Worse, deleting a module's test file was
// invisible too (ATTACK G), and that is exactly how ATTACK W becomes possible.
//
// So coverage is now an explicit precondition of the approved set:
//   1. every approved module needs a direct test, or a declared indirect path
//   2. an indirect claim is checked against the real import graph, not trusted
//   3. a stale exemption (the module has a direct test now) is a failure, so the list cannot rot
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { APPROVED_RUNTIME_MODULES, INDIRECTLY_TESTED_MODULES } from './approved-modules.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const TESTS = resolve(ROOT, 'tests')
const approved = new Set(APPROVED_RUNTIME_MODULES)
const exempt = new Map(INDIRECTLY_TESTED_MODULES.map((e) => [e.name, e.via]))

/**
 * Static import graph between runtime modules, read from `src/*.ts`.
 *
 * It cannot be read from `lib/`: every `lib/<name>.js` is a bundled entry whose dependencies are
 * inlined, so it contains no `from './x.js'` at all (verified — `grep -c "from './" lib/bin.js`
 * is 0). The source is the only place the module graph is expressed, and the gates build from the
 * source anyway, so this matches what gets compiled.
 * @returns {Map<string, string[]>}
 */
function moduleEdges() {
  const edges = new Map()
  for (const name of APPROVED_RUNTIME_MODULES) {
    const abs = resolve(ROOT, 'src', `${name}.ts`)
    if (!existsSync(abs)) {
      edges.set(name, [])
      continue
    }
    const text = readFileSync(abs, 'utf8')
    const deps = [...text.matchAll(/from\s+["']\.\/([A-Za-z0-9_-]+)\.js["']/g)].map((m) => m[1])
    edges.set(name, [...new Set(deps)])
  }
  return edges
}

const testFiles = readdirSync(TESTS).filter((f) => f.endsWith('.test.mjs'))
const directTests = new Set(
  testFiles.map((f) => f.replace(/\.test\.mjs$/, '')).filter((n) => approved.has(n))
)
const edges = moduleEdges()

/**
 * Every module reachable in the import graph starting from the directly-tested ones.
 * @returns {Set<string>}
 */
function reachableFromDirectTests() {
  const reached = new Set(directTests)
  const queue = [...directTests]
  while (queue.length > 0) {
    const current = queue.pop()
    for (const dep of edges.get(current) ?? []) {
      if (!reached.has(dep)) {
        reached.add(dep)
        queue.push(dep)
      }
    }
  }
  return reached
}

const reached = reachableFromDirectTests()
const problems = []

// 1 + 3. Coverage or a declared exemption, and no stale exemption.
for (const name of APPROVED_RUNTIME_MODULES) {
  if (directTests.has(name)) {
    if (exempt.has(name)) {
      problems.push(`${name} has a direct test now; remove it from INDIRECTLY_TESTED_MODULES`)
    }
    continue
  }
  if (!exempt.has(name)) {
    problems.push(`${name} is approved but has no tests/${name}.test.mjs and no declared indirect path`)
  }
}

// 2. Every declared indirect claim must hold against the real graph.
for (const [name, via] of exempt) {
  if (!approved.has(name)) {
    problems.push(`${name} is declared indirectly tested but is not an approved module`)
    continue
  }
  if (!approved.has(via)) {
    problems.push(`${name} claims coverage via ${via}, which is not an approved module`)
    continue
  }
  if (directTests.has(name)) {
    problems.push(`${name} has a direct test now; remove it from INDIRECTLY_TESTED_MODULES`)
    continue
  }
  // The claimed consumer must itself be covered, and must actually reach this module.
  const seen = new Set([via])
  const queue = [via]
  let holds = false
  while (queue.length > 0) {
    const current = queue.pop()
    if (current === name) {
      holds = true
      break
    }
    for (const dep of edges.get(current) ?? []) {
      if (!seen.has(dep)) {
        seen.add(dep)
        queue.push(dep)
      }
    }
  }
  if (!holds) {
    problems.push(`${name} claims coverage via ${via}, but ${via} does not reach it in the import graph`)
    continue
  }
  if (!reached.has(via)) {
    problems.push(`${name} claims coverage via ${via}, but ${via} is not reachable from any direct test either`)
  }
}

// Accounting: nothing approved may be silently uncovered.
const uncovered = APPROVED_RUNTIME_MODULES.filter((n) => !directTests.has(n) && !exempt.has(n))
if (uncovered.length > 0) {
  problems.push(`approved modules with no coverage at all: ${uncovered.join(', ')}`)
}

console.log(
  `TEST_COVERAGE approved=${APPROVED_RUNTIME_MODULES.length} direct=${directTests.size} exempt=${exempt.size} reached=${reached.size}`
)

if (problems.length > 0) {
  console.error('COVERAGE_FAIL\n - ' + problems.join('\n - '))
  process.exit(1)
}
console.log('TEST_COVERAGE_OK')
