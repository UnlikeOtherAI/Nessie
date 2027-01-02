import { viewerSatisfiesBasis, type DisclosureViewer } from '@nessie/runtime'
import type { LoadedRunCheckpoint } from './checkpoint.js'
import { withRunSourceAccess } from './disclosure-viewer.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { investigationsForRun } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { readContextView } from './context-state-store.js'
import { authorizeContextSources, ContextSourceDenied } from './context-source-authority.js'

/** A claimed note may quote archived results. Check the full view again before prompt assembly. */
export const admitClaimedCheckpointSources = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  checkpoint: Pick<LoadedRunCheckpoint, 'sourceRunId' | 'basisScopes' | 'disclosureSources'>, viewer: DisclosureViewer,
): Promise<boolean> => {
  const prior = await readContextView(deps.prisma, checkpoint.sourceRunId)
  if (!prior) return false
  try {
    await context.assertHumanAuthority?.()
    const resumer = await withRunSourceAccess(deps.prisma, viewer, checkpoint.basisScopes)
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
    // Only an explicit denial can withhold a note. An incomplete source read
    // must never let a reply continue with the blocks but without their basis.
    // A specialist must finish the exact delegated work. Let setup cancel
    // the return through its existing refusal path, without a fresh turn.
    if (context.conversationReturn && error instanceof ContextSourceDenied) return false
    if (error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'
      && !context.conversationReturn) return false
    throw error
  }
}
