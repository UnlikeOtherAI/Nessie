export type SaveBlockerInput = {
  action: 'create' | 'save'
  hasModel: boolean
  hasName: boolean
}

/**
 * The save action is gated on a name and a resolvable model, and a gate the
 * form never explains reads as a broken button — the Design Assistant reports
 * the agent is configured while Create sits dead. Return the one sentence that
 * names what the person still has to do, or `null` when nothing is missing.
 */
export const saveBlockedReason = (
  { action, hasModel, hasName }: SaveBlockerInput,
  t: (key: string) => string,
): string | null => {
  if (!hasName && !hasModel) return t(`designer.saveBlocked.${action}.nameAndModel`)
  if (!hasName) return t(`designer.saveBlocked.${action}.name`)
  if (!hasModel) return t(`designer.saveBlocked.${action}.model`)
  return null
}
