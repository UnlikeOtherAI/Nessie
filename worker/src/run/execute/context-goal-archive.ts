import { hashJsonValue } from '@deep/agent'
import { loadArchivedGoalRevision, loadInheritedArchivedGoalRevision } from '@nessie/team-admin'
import type { GoalMetadata, GoalOwner, RunExecuteJobPayload } from '@nessie/schemas'
import { contextSourceReceiptHash } from './context-source-receipt.js'
import { ContextDurabilityError, retainContextEvidence, type ContextSourceReceipt } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

type ArchivedBlock = Pick<GoalMetadata['revisions'][number], 'revision' | 'bytes' | 'sha256' | 'sourceLineage'>

/** Bind only this assignment's immutable source, independently of agent prompt components. */
export const goalRevisionReceipt = (owner: GoalOwner, block: ArchivedBlock): ContextSourceReceipt => {
  const receipt: ContextSourceReceipt = { goalRevision: { owner, revision: block.revision,
    sha256: block.sha256, sourceLineage: block.sourceLineage }, basis: block.sourceLineage.basis,
    privateSources: block.sourceLineage.privateSources, versions: [], sharedScopes: [],
    source: { id: `goal-revision:${owner.kind}:${owner.id}:${block.revision}`, version: '1', hash: '' } }
  receipt.source.hash = contextSourceReceiptHash(receipt)
  return receipt
}

/** Archive exact intermediate bytes without admitting them into the working view. */
export const retainGoalRevisionArchives = async (deps: ExecutionDependencies, runId: string,
  contextKey: string, assignment: { owner: GoalOwner; archivedBlocks: ArchivedBlock[] }): Promise<void> => {
  for (const block of assignment.archivedBlocks) {
    const receipt = goalRevisionReceipt(assignment.owner, block)
    await retainContextEvidence({ prisma: deps.prisma, investigations: [],
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId, contextKey,
      payload: { kind: 'goal_revision', owner: assignment.owner, ...block }, sourceReceipts: [receipt] })
  }
}

/** The existing owner/source service revalidates this revision; lineage is not a grant. */
export const authorizeGoalRevisionReceipt = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, receipt: ContextSourceReceipt): Promise<void> => {
  const revision = receipt.goalRevision
  if (!revision) return
  const rootId = context.run.goalBudgetRootRunId
  const owner = context.run.goalOwnerId ? context.run : rootId
    ? await deps.prisma.run.findUniqueOrThrow({ where: { id: rootId },
      select: { goalOwnerKind: true, goalOwnerId: true } }) : null
  if (!owner || owner.goalOwnerKind !== revision.owner.kind || owner.goalOwnerId !== revision.owner.id) {
    throw new ContextDurabilityError('Archived Goal revision belongs to another admitted owner')
  }
  const block = context.run.goalOwnerId
    ? await loadArchivedGoalRevision(deps.prisma, payload.actorContext, revision.owner,
      revision.revision, revision.sha256)
    : await loadInheritedArchivedGoalRevision(deps.prisma, payload.actorContext, context.run.id,
      revision.revision, revision.sha256, deps.humanAuthorityAdmission)
  if (hashJsonValue(block.sourceLineage) !== hashJsonValue(revision.sourceLineage)
    || hashJsonValue(receipt.basis) !== hashJsonValue(block.sourceLineage.basis)
    || hashJsonValue(receipt.privateSources) !== hashJsonValue(block.sourceLineage.privateSources)
    || receipt.versions.length || receipt.sharedScopes.length) {
    throw new ContextDurabilityError('Archived Goal revision lineage changed')
  }
}
