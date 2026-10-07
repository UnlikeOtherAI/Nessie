import { DeepWaterScopeStateSchema } from '@nessie/schemas'

import { deepWaterBriefJson, lockDeepWaterBriefRun, type DeepWaterBriefDb } from './deepwater-brief-run-record.js'

/** The first stored summary owns its file receipt; final delivery never changes it. */
export const recordDeepWaterSummaryFile = async (
  tx: DeepWaterBriefDb,
  input: { organizationId: string; runId: string; researchId: string; fileId: string; truncated: boolean },
): Promise<{ fileId: string; stored: boolean }> => {
  const locked = await lockDeepWaterBriefRun(tx, input)
  const state = locked?.run.scopeState
  if (!locked || !state || locked.run.externalRunId !== input.researchId) {
    throw new Error('Summary receipt does not name the bound research')
  }
  if (state.summary) return { fileId: state.summary.fileId, stored: false }
  if (!state.stages?.some((stage) => stage.id === 'summary' && stage.state === 'completed')) {
    throw new Error('Summary receipt requires verified completion evidence')
  }
  const scopeState = DeepWaterScopeStateSchema.parse({ ...state,
    summary: { fileId: input.fileId, truncated: input.truncated, pageId: null, spaceId: null },
  })
  await tx.productIntegrationRun.update({ where: { id: input.runId },
    data: { scopeJson: deepWaterBriefJson(scopeState) } })
  return { fileId: input.fileId, stored: true }
}

/** Record only the page built from the exact winning file, under the same row lock. */
export const recordDeepWaterSummaryPage = async (
  tx: DeepWaterBriefDb,
  input: { organizationId: string; runId: string; fileId: string; pageId: string; spaceId: string },
): Promise<boolean> => {
  const locked = await lockDeepWaterBriefRun(tx, input)
  const state = locked?.run.scopeState
  if (!state?.summary || state.summary.fileId !== input.fileId) return false
  if (state.summary.pageId !== null) return false
  const scopeState = DeepWaterScopeStateSchema.parse({ ...state,
    summary: { ...state.summary, pageId: input.pageId, spaceId: input.spaceId },
  })
  await tx.productIntegrationRun.update({ where: { id: input.runId },
    data: { scopeJson: deepWaterBriefJson(scopeState) } })
  return true
}
