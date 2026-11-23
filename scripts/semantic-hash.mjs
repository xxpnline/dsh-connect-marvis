// Semantic hash of a DSH profile's structural config files.
// Purpose (GATE0-V2 E8): prove the user's desktop profile was not structurally
// modified by our work, without false alarms from DSH's periodic byte-level
// whitespace rewrites of cordis.patch.yml.
//
// Method:
//   - package.json / pnpm-workspace.yaml -> parse to object -> canonical JSON
//     (sorted keys) -> sha256. Key order and whitespace do not affect the hash.
//   - cordis.yml / cordis.patch.yml -> parse YAML to object -> canonical JSON
//     -> sha256. Only a semantic change to the settings changes the hash.
//   - pnpm-lock.yaml -> raw sha256 (it is generated, and we do not want a
//     dependency change to be masked); reported but not part of INVARIANT.
//
// Usage:
//   node scripts/semantic-hash.mjs <profileDir> [--json]
// Output (default, one per line):
//   SEMANTIC <file> <sha256>
//   INVARIANT <file> <sha256>       (package.json, cordis.yml, pnpm-workspace.yaml)
//   PROFILE_SEMANTIC_HASH <combined sha256 over the 3 INVARIANT hashes>
//
// js-yaml resolution order matters on this machine: the profile's real
// node_modules copy is readable by bare node, while the app.asar copy is only
// readable when ELECTRON_RUN_AS_NODE=1. Try the profile copy first.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const profileDir = process.argv[2]
const asJson = process.argv.includes('--json')
if (!profileDir) {
  console.error('usage: node scripts/semantic-hash.mjs <profileDir> [--json]')
  process.exit(2)
}

function loadYaml() {
  const candidates = [
    join(profileDir, 'node_modules', 'js-yaml'),
    'H:/deepseek/resources/app.asar/dsh/node_modules/js-yaml',
  ]
  for (const p of candidates) {
    try {
      return require(p)
    } catch {
      // try next
    }
  }
  throw new Error('js-yaml not resolvable from profile or asar')
}

const yaml = loadYaml()
const sha = (s) => createHash('sha256').update(s).digest('hex')
const stable = (v) => {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).sort()
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
  }
  return JSON.stringify(v)
}

const INVARIANTS = ['package.json', 'cordis.yml', 'pnpm-workspace.yaml']
const YAML_FILES = ['cordis.yml', 'cordis.patch.yml']
const lines = []
const records = {}

for (const file of INVARIANTS.concat('cordis.patch.yml', 'pnpm-lock.yaml')) {
  const path = join(profileDir, file)
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    lines.push(`MISSING ${file}`)
    records[file] = { present: false }
    continue
  }
  let valueHash
  if (file === 'package.json') {
    valueHash = sha(stable(JSON.parse(raw)))
  } else if (YAML_FILES.includes(file)) {
    const doc = yaml.load(raw)
    valueHash = sha(stable(doc))
  } else {
    valueHash = sha(raw) // pnpm-lock.yaml: raw
  }
  const rawHash = sha(raw)
  records[file] = { present: true, semantic: valueHash, raw: rawHash }
  if (INVARIANTS.includes(file)) {
    lines.push(`INVARIANT ${file} ${valueHash}`)
  }
  lines.push(`SEMANTIC ${file} ${valueHash}`)
  lines.push(`RAW ${file} ${rawHash}`)
}

const combined = sha(INVARIANTS.map((f) => records[f]?.semantic ?? 'MISSING').join('|'))
lines.push(`PROFILE_SEMANTIC_HASH ${combined}`)

if (asJson) {
  console.log(JSON.stringify({ combined, records }, null, 2))
} else {
  console.log(lines.join('\n'))
}
