import type { BoardColumnStateBinding } from './boards.js'

/** Same exact eligibility for drag targets, keyboard pickers and server move admission. */
export const managedColumnTargetState = (
  link: { sourceId: string; validStateIds?: readonly string[] } | null | undefined,
  column: { sourceStateRetired?: boolean; stateBindings: readonly BoardColumnStateBinding[] },
  managedSourceId: string,
): string | null => {
  if (!link || link.sourceId !== managedSourceId || column.sourceStateRetired) return null
  const matches = column.stateBindings.filter(binding => binding.sourceId === link.sourceId
    && link.validStateIds?.includes(binding.externalStateId))
  return matches.length === 1 ? matches[0]!.externalStateId : null
}
