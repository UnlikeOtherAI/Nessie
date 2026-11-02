export type CreateBlockerInput = {
  hasModel: boolean
  hasName: boolean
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
