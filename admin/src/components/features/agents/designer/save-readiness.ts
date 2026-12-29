export type CreateBlockerInput = {
  hasModel: boolean
  hasName: boolean
}

/** A restored tool refusal must survive a slower read of its catalogue.
 * A complete catalogue can legitimately omit a retired tool. */
export const draftNeedsToolCatalog = (
  catalog: { complete: boolean; options: readonly { key: string }[] },
  choices: Readonly<Record<string, boolean>>,
): boolean => {
  if (catalog.complete) return false
  const chosen = Object.keys(choices)
  if (!chosen.length) return false
  const known = new Set(catalog.options.map((tool) => tool.key))
  return chosen.some((key) => !known.has(key))
}

/**
 * Create is gated on a name and a resolvable model, and a gate the form never
 * explains reads as a broken button — the Design Assistant reports the agent
 * is configured while Create sits dead. Return the one sentence that names
 * what the person still has to do, or `null` when nothing is missing.
 */
export const createBlockedReason = (
  { hasModel, hasName }: CreateBlockerInput,
  t: (key: string) => string,
): string | null => {
  if (!hasName && !hasModel) return t('designer.saveBlocked.create.nameAndModel')
  if (!hasName) return t('designer.saveBlocked.create.name')
  if (!hasModel) return t('designer.saveBlocked.create.model')
  return null
}
