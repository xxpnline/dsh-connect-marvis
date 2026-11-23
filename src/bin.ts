/**
 * V0 pilot CLI entry — zero host-package static imports (workbuddy issue #47).
 * V1 migrates the real 607-line CLI here; reachable host peers must use dynamic import().
 */
const version = typeof __MARVIS_VERSION__ === 'string' ? __MARVIS_VERSION__ : '0.6.0'

const args = process.argv.slice(2)
if (args[0] === '--version' || args[0] === '-v' || args[0] === 'version') {
  process.stdout.write(`dsh-connect-marvis ${version}\n`)
} else {
  process.stdout.write(`dsh-connect-marvis v${version}\n`)
}
