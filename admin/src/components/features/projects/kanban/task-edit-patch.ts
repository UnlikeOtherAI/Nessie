/**
 * What saving an edited ticket sends: only what the dialog changed, measured
 * against the ticket as the server last returned it. Sending whole values
 * would overwrite what a colleague changed while this dialog was open.
 */

/**
 * Only the fields that actually changed, with a cleared one sent as `null` so
 * the server's merge removes it.
 */
export const fieldValuesPatch = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, unknown> => {
  const patch: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const next = after[key]
    if (JSON.stringify(next ?? null) === JSON.stringify(before[key] ?? null)) continue
    patch[key] = next ?? null
  }
  return patch
}

export const changedFieldValues = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean => Object.keys(fieldValuesPatch(before, after)).length > 0

/** A label set is a replace-set: it rides the save only when its members changed. */
export const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && [...left].sort().join(',') === [...right].sort().join(',')
