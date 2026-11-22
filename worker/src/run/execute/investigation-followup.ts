import type { RunCompletionFollowupJobPayload } from '@nessie/schemas'
import { InvestigationUnavailableError } from './investigation-note.js'
import { restoreInvestigations, revalidateInvestigation, sameInvestigation } from './investigation-receipts.js'
import { readNarrativeAncestry } from './narrative-investigation.js'
import { investigationsForRun, mergeStoredInvestigations } from './context-investigations.js'
import { inheritProtectedRunContext } from './context-assignment.js'
import { ContextDurabilityError, readContextView } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Room broadcasts and push carry only a refetch marker. Each downstream summary rechecks its bytes. */
export const investigationFollowup = async (
  deps: ExecutionDependencies, payload: RunCompletionFollowupJobPayload, context: RunContext,
) => {
  let delivery = payload.delivery
  let traceable = true
  try {
    const inherited = await readNarrativeAncestry(deps, context)
    const stored = await readContextView(deps.prisma, context.run.id)
    // A pre-execution local refusal, for example, has no working context to carry.
    const parent = stored ? null : await inheritProtectedRunContext(deps, payload.source, context)
    const working = stored ? investigationsForRun(stored)
      : mergeStoredInvestigations([...(parent?.investigations.values() ?? [])])
    traceable = [...inherited, ...working].every(parent => payload.investigationReceipts
      ?.some(r => sameInvestigation(r, parent)))
  } catch (error) {
    if (!(error instanceof InvestigationUnavailableError || error instanceof ContextDurabilityError)) throw error
    traceable = false
  }
  if (traceable && payload.investigationReceipts === undefined) {
    // Old jobs may contain an evidence answer but have no original digest.
    try { await restoreInvestigations(deps, payload.source, context, undefined) } catch (error) {
      if (!(error instanceof InvestigationUnavailableError)) throw error
      traceable = false
    }
  }
  const needsEvidence = !traceable || Boolean(payload.investigationReceipts?.length)
  if (needsEvidence && (delivery.kind === 'message' || delivery.kind === 'watch')) {
    delivery = { ...delivery, restricted: true, content: '' }
  }
  const currentAnswer = async () => {
    await context.assertHumanAuthority?.()
    if (!traceable) return ''
    try {
      await revalidateInvestigation(deps, payload.source, context, payload.investigationReceipts)
      return payload.responseText
    } catch (error) {
      if (!(error instanceof InvestigationUnavailableError)) throw error
      traceable = false
      return ''
    }
  }
  return { delivery, needsEvidence, currentAnswer }
}
