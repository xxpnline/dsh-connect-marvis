/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * P2 code-quality clean-up: one isRecord for the whole bundle.
 *
 * The same three-line guard had been copy-pasted into ten runtime modules and four client
 * modules; the copies had already drifted (`cloud-accounts.ts` also rejects arrays, the rest
 * do not). A single definition cannot drift, and it gives one place to document the contract.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
