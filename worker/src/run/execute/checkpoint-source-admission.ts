import { QueueRetryAfterError } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { isTemporaryRunAuthorityFailure } from '../run-live-authority.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { investigationsForRun } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { readContextView } from './context-state-store.js'
import { authorizeContextSources } from './context-source-authority.js'

/** A claimed note may quote archived results. Check the full view again before prompt assembly. */
export const admitClaimedCheckpointSources = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, sourceRunId: string,
): Promise<boolean> => {
  const prior = await readContextView(deps.prisma, sourceRunId)
  if (!prior) return false
  try {
    await admitNarrativeInvestigations(deps, payload, context, investigationsForRun(prior))
    await authorizeContextSources(deps, payload, context, prior.sourceReceipts)
    for (const receipt of prior.sourceReceipts) for (const version of receipt.versions) {
      context.consumedSources.recordAdmittedVersion?.(version)
    }
    return true
  } catch (error) {
    // Redelivery reuses the committed claim. An outage says nothing about access.
    if (isTemporaryRunAuthorityFailure(error)
      || context.conversationReturn && error instanceof QueueRetryAfterError) throw error
    return false
  }
}
