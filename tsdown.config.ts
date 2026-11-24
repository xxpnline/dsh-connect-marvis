import { defineConfig } from 'tsdown'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mapFloorProblems } from './scripts/map-floor.mjs'

const HOST_PEERS = [
  '@deepseek-ai/schemastery',
  'cordis',
  '@deepseek-ai/dsh-atomic-write',
  '@deepseek-ai/dsh-attachment',
  '@deepseek-ai/dsh-home-paths',
  '@deepseek-ai/dsh-host-webserver',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-llm-pi-ai',
  '@deepseek-ai/dsh-settings',
  '@earendil-works/pi-ai',
]

const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  'cordis',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-locale/client',
  '@deepseek-ai/dsh-client-ui-settings-plugins/client',
  '@deepseek-ai/dsh-client-ui-primitives',
]

// Post-cutover: the default build target is the real lib/ directory (the TypeScript
// sources in src/ are now the single source of truth). Wave builds still override
// this via MARVIS_BUILD_OUT. The guard below refuses to let clean:true wipe lib/
// unless the FULL runtime set is present in the migration map.
const OUT = process.env.MARVIS_BUILD_OUT || 'lib'

// Wave build (docs/V1-HYBRID-BUILD.md): compile ONLY the ported modules into the
// wave dir; scripts/stage-legacy.mjs then copies the still-pending lib/*.js into
// the same directory verbatim. One directory therefore holds exactly one copy of
// every runtime module, so `import './errors.js'` always resolves to the same
// file whether the caller is ported or pending.
const MAP = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/MIGRATION-MAP.json'), 'utf8'))

const nodeEntries = {}
for (const e of MAP.entries) {
  if (e.to.includes('*')) continue // client wildcard is the separate browser entry
  if (e.status !== 'ported') continue
  const name = e.to.split('/').pop().replace(/\.tsx?$/, '')
  nodeEntries[name] = e.to
}

// Cutover guard: never let a partial entry set clean the real lib/ directory.
// Every entry must be ported; a partial map or any pending/deferred entry must refuse
// before clean:true. The size floor lives in scripts/map-floor.mjs so every gate agrees:
// the set may grow, but it may never shrink below the approved high-water mark.
const OUT_ABS = resolve(process.cwd(), OUT)
const LIB_ABS = resolve(process.cwd(), 'lib')
if (OUT_ABS === LIB_ABS) {
  const nodeCount = Object.keys(nodeEntries).length
  const clientCount = MAP.entries.filter((e) => e.to.includes('*')).length
  const allPorted = MAP.entries.every((e) => e.status === 'ported')
  if (
    mapFloorProblems(MAP).length > 0 ||
    nodeCount + clientCount !== MAP.runtimeTotal ||
    !allPorted
  ) {
    throw new Error('REFUSE_CLEAN_LIB_PARTIAL_ENTRY')
  }
}

export default defineConfig([
  {
    // Explicit entry list so every module keeps ALL its exports (no tree-shaking).
    entry: nodeEntries,
    outDir: OUT,
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    clean: true,
    dts: true,
    unbundle: true,
    root: '.',
    // Pending entries live under lib/, which would otherwise emit as
    // <out>/lib/<name>.js. Force every entry to its flat entry name so the wave
    // dir holds exactly one file per runtime module.
    outputOptions: { entryFileNames: '[name].js' },
    define: { __MARVIS_VERSION__: JSON.stringify('0.6.0') },
    deps: { neverBundle: HOST_PEERS },
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: OUT,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    clean: false,
    dts: false,
    outputOptions: {
      entryFileNames: 'client.js',
      banner: 'window.__ModuleLoader__.load({ id: "dsh-connect-marvis", factory: (require) => {',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
    deps: { neverBundle: CLIENT_EXTERNALS },
  },
])
