import { InvestigationReceiptsSchema, type InvestigationReceipt, type RunExecuteJobPayload } from '@nessie/schemas'
import { z } from 'zod'
import { InvestigationReplayError, investigationReceipts, mergeInvestigationCitations,
  resolveInvestigationCitations } from './investigation-receipts.js'
import type { ExecutionDependencies, RunContext } from './types.js'

// The note and this envelope share one upsert. Older writers replace the entire
// envelope with their URL array, so an old note never keeps a newer receipt.
const CheckpointSources = z.object({
  version: z.literal(1),
  links: z.array(z.object({ title: z.string().optional(), url: z.string() })),
  investigationReceipts: InvestigationReceiptsSchema,
}).strict()

export const readNarrativeSources = (raw: unknown) => {
  const result = CheckpointSources.safeParse(raw)
  if (!result.success || new Set(result.data.investigationReceipts.map(r => r.questionId)).size
    !== result.data.investigationReceipts.length) throw new InvestigationReplayError()
  return result.data
}

export const checkedNarrativeReceipts = async (
  context: Pick<RunContext, 'investigationCitations' | 'assertInvestigationCurrent'>,
) => {
  if (context.investigationCitations?.length) {
    if (!context.assertInvestigationCurrent) throw new InvestigationReplayError()
    await context.assertInvestigationCurrent()
  }
  return investigationReceipts(context.investigationCitations)
}

/** Merge only after every source was re-read. A refused candidate cannot change the live output policy. */
export const admitNarrativeInvestigations = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, receipts: readonly InvestigationReceipt[]) => {
  if (!receipts.length) return
  const restored = await resolveInvestigationCitations(deps, payload, context, receipts)
  context.investigationCitations = mergeInvestigationCitations(context, restored)
  const inherited = new Map((context.inheritedInvestigationReceipts ?? []).map(r => [r.questionId, r]))
  for (const receipt of receipts) inherited.set(receipt.questionId, receipt)
  context.inheritedInvestigationReceipts = [...inherited.values()]
}

/** A restart or Goal successor can carry working context across a run that never wrote a note of its own. */
export const readNarrativeAncestry = async (deps: ExecutionDependencies, context: RunContext) => {
  let child: Pick<RunContext['run'], 'id' | 'continuationOfRunId' | 'restartOfRunId' |
    'goalOwnerKind' | 'delegationRootRunId'> = context.run
  const seen = new Set<string>()
  for (;;) {
    const parentId: string | null | undefined = child.continuationOfRunId ?? child.restartOfRunId
    if (!parentId) return []
    if (seen.has(parentId) || seen.size >= 64) throw new InvestigationReplayError()
    seen.add(parentId)
    const row = await deps.prisma.run.findFirst({ where: { id: parentId, agentId: context.agent.id,
      threadId: context.run.threadId }, select: { id: true, continuationOfRunId: true, restartOfRunId: true,
      goalOwnerKind: true, delegationRootRunId: true, checkpoint: { select: { reason: true,
        consumedByRunId: true, sources: true } } } })
    if (!row) throw new InvestigationReplayError()
    if (row.checkpoint && row.checkpoint.reason !== 'crash') {
      if (child.continuationOfRunId && row.checkpoint.consumedByRunId !== child.id) throw new InvestigationReplayError()
      return readNarrativeSources(row.checkpoint.sources).investigationReceipts
    }
    // Continue, approval, auto-budget and ordinary replies all require the parent's one-shot claim.
    // Goal dispatch and specialist return also allow successors without a narrative checkpoint.
    if (child.continuationOfRunId && (!child.goalOwnerKind && !child.delegationRootRunId
      || await deps.prisma.taskEvent.findFirst({ where: { eventType: 'run.continued', task: { runId: child.id } },
        select: { id: true } }))) throw new InvestigationReplayError()
    child = row
  }
}
