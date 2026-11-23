#!/usr/bin/env node
// V0 migration-map gate: 31 unique from/to, all `from` present in lib/, statuses ported=3/pending=27/deferred=1.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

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

console.log(`MIGRATION_MAP ${entries.length}/31 ported=${ported} pending=${pending} deferred=${deferred}`)
if (entries.length !== 31) problems.push(`entries ${entries.length} != 31`)
if (ported !== 3 || pending !== 27 || deferred !== 1) problems.push(`status split ${ported}/${pending}/${deferred} != 3/27/1`)

if (problems.length) {
  console.error('MAP_FAIL\n - ' + problems.join('\n - '))
  process.exit(1)
}
