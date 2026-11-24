#!/usr/bin/env node
// V0 migration-map gate: 31 unique from/to, all `from` present in lib/, statuses ported=3/pending=27/deferred=1.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { HISTORICAL_FLOOR, mapFloorProblems } from './map-floor.mjs'

const map = JSON.parse(readFileSync('docs/MIGRATION-MAP.json', 'utf8'))
const entries = map.entries
const problems = []

const froms = entries.map((e) => e.from)
const tos = entries.map((e) => e.to)
if (new Set(froms).size !== froms.length) problems.push('duplicate `from`')
if (new Set(tos).size !== tos.length) problems.push('duplicate `to`')
for (const e of entries) {
  if (!existsSync(e.from)) problems.push(`missing source ${e.from}`)
  if (!/^src\//.test(e.to)) problems.push(`bad target ${e.to}`)
}

const count = (s) => entries.filter((e) => e.status === s).length
const ported = count('ported'), pending = count('pending'), deferred = count('deferred')

// v0.7: the map now describes the whole runtime set (all ported after cutover), and it
// grows when new modules are added. Assert structure + monotonic floor, not a frozen split:
// the old 3/27/1 assertion documented the V0 starting point and is obsolete post-cutover.
const expected = map.runtimeTotal
console.log(`MIGRATION_MAP ${entries.length}/${expected} ported=${ported} pending=${pending} deferred=${deferred}`)
problems.push(...mapFloorProblems(map))
if (entries.length !== expected) problems.push(`entries ${entries.length} != runtimeTotal ${expected}`)
if (pending + deferred > 0) problems.push(`post-cutover map must be fully ported (pending=${pending} deferred=${deferred})`)

if (problems.length) {
  console.error('MAP_FAIL\n - ' + problems.join('\n - '))
  process.exit(1)
}
