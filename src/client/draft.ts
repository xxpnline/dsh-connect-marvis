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

/** Lane ids, de-duplicated, order of first appearance. The server canonicalises the order. */
export function laneList(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const seen: string[] = []
  for (const item of list) {
    const lane = String(item ?? '').trim()
    if (lane && seen.indexOf(lane) === -1) seen.push(lane)
  }
  return seen
}

/** Add or remove one lane in the draft; the draft is null until the first click. */
export function toggleLaneDraft(saved: string[], draft: string[] | null | undefined, lane: string): string[] {
  const base = laneList(draft === null || draft === undefined ? saved : draft)
  const index = base.indexOf(lane)
  if (index === -1) base.push(lane)
  else base.splice(index, 1)
  return base
}

/** Set equality: the same lanes folded, whatever order the two sides are in. */
export function lanesDirty(saved: string[], draft: string[] | null | undefined): boolean {
  if (draft === null || draft === undefined) return false
  const left = laneList(saved).slice().sort()
  const right = laneList(draft).slice().sort()
  if (left.length !== right.length) return true
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return true
  return false
}
