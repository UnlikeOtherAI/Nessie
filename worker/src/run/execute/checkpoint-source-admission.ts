import { QueueRetryAfterError, viewerSatisfiesBasis, type DisclosureViewer } from '@nessie/runtime'
import type { LoadedRunCheckpoint } from './checkpoint.js'
import { withRunSourceAccess } from './disclosure-viewer.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import { isTemporaryRunAuthorityFailure } from '../run-live-authority.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { investigationsForRun } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { readContextView } from './context-state-store.js'
import { authorizeContextSources } from './context-source-authority.js'

/** A claimed note may quote archived results. Check the full view again before prompt assembly. */
export const admitClaimedCheckpointSources = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  checkpoint: Pick<LoadedRunCheckpoint, 'sourceRunId' | 'basisScopes' | 'disclosureSources'>, viewer: DisclosureViewer,
): Promise<boolean> => {
  const prior = await readContextView(deps.prisma, checkpoint.sourceRunId)
  if (!prior) return false
  try {
    await context.assertHumanAuthority?.()
  } catch (error) {
    if (error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'
      && !context.conversationReturn) return false
    throw error
  }
  // Propagate reader lookup errors. Missing access is a decision, a failed read is not.
  const resumer = await withRunSourceAccess(deps.prisma, viewer, checkpoint.basisScopes)
  try {
    if (!viewerSatisfiesBasis(checkpoint.basisScopes, resumer)) return false
    if (context.conversationReturn && !viewerSatisfiesBasis(checkpoint.disclosureSources.map(
      source => ({ scopeType: 'channel', scopeId: source.sourceChannelId })), resumer)) return false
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
