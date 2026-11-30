/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Draft editing for the two console sections that write files.
 *
 * Every switch used to POST the moment it was clicked. That reads as "no save button", and
 * worse: a stray click on 自动换号 turns failover off for the next conversation and there is
 * no undo. An account *action* (test / remove / import) should fire immediately — it has an
 * answer to report. A *setting* should not: it needs a save step the operator can abandon.
 *
 * So both sections keep a draft and write only when 保存 is pressed. These helpers are pure
 * on purpose: the vm test sandbox stubs `useState` to always return null, which is exactly
 * the "no draft yet" case, so anything interesting has to be computable without state.
 */

/** Saved values with the draft layered on top. */
export function mergeDraft<T extends Record<string, unknown>>(saved: T, draft: Partial<T> | null | undefined): T {
  return Object.assign({}, saved, draft || {})
}

/** Which fields the draft actually changes. Empty means "nothing to save". */
export function dirtyKeys<T extends Record<string, unknown>>(saved: T, draft: Partial<T> | null | undefined): string[] {
  if (!draft) return []
  const keys: string[] = []
  for (const key of Object.keys(draft)) {
    if (saved[key] !== draft[key]) keys.push(key)
  }
  return keys
}

/**
 * Flip one boolean and return the new draft.
 *
 * A field that ends up equal to the saved value is dropped from the draft rather than kept,
 * so `dirtyKeys` cannot claim a change the operator has already undone by clicking twice.
 */
export function toggleDraftField<T extends Record<string, unknown>>(
  saved: T,
  draft: Partial<T> | null | undefined,
  field: string,
  value: unknown,
): Partial<T> {
  const next = Object.assign({}, draft || {}) as Record<string, unknown>
  if (saved[field] === value) delete next[field]
  else next[field] = value
  return next as Partial<T>
}
