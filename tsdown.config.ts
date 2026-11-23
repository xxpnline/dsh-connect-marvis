import { defineConfig } from 'tsdown'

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

// Default to the disposable build dir so `pnpm build` and `pnpm verify:entries`
// are self-consistent without requiring callers to set MARVIS_BUILD_OUT.
const OUT = process.env.MARVIS_BUILD_OUT || '.v0-out'

export default defineConfig([
  {
    // Explicit entry list so every module keeps ALL its exports (no tree-shaking).
    // V0 ports 3 pilots; V1 expands this to all 31 runtime modules.
    entry: {
      index: 'src/index.ts',
      bin: 'src/bin.ts',
      errors: 'src/errors.ts',
      protocol: 'src/protocol.ts',
      config: 'src/config.ts',
    },
    outDir: OUT,
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    clean: true,
    dts: true,
    unbundle: true,
    root: 'src',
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
