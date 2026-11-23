/**
 * V0 pilot entry — align with v0.5.1 `lib/index.js` surface:
 * name / inject / Config / apply. The pilot re-exports the three migrated
 * leaf modules so `unbundle:true` emits them to the build output.
 * V1 replaces this file with the real adapter wiring.
 */
import { Config } from './config.js'
import type { MarvisConfig } from './config.js'
import { CODES } from './errors.js'
import { gatewayUrl } from './protocol.js'

export const name = 'dsh-connect-marvis'
export const inject = ['llm']
export const ConfigSchema = Config
export type { MarvisConfig }

// V0 pilot re-exports (removed in V1 when the real index is migrated)
export { CODES, gatewayUrl }

export function apply(_ctx: unknown, _config?: MarvisConfig): void {
  // V0 scaffold: no runtime wiring yet. V1 wires adapter/web routes here.
}
