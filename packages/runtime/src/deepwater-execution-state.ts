import type { DeepWaterScopeState, LedgerResearchStatusDto } from '@nessie/schemas'

/** Only newer explicit upstream execution facts update the stage register. */
export const applyDeepWaterExecutionStatus = (
  state: DeepWaterScopeState,
  status: LedgerResearchStatusDto,
): { state: DeepWaterScopeState; changed: boolean } => {
  const newer = status.stages !== null && status.stagesAt !== null
    && (state.stagesAt === null || Date.parse(status.stagesAt) > Date.parse(state.stagesAt))
  const outputTier = status.outputTier ?? state.outputTier
  const next = {
    ...state,
    outputTier,
    ...(newer ? { stages: status.stages, stagesAt: status.stagesAt } : {}),
  }
  return { state: next, changed: newer || outputTier !== state.outputTier }
}
