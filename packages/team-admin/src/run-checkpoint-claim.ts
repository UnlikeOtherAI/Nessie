import type { Prisma } from '@prisma/client'
import { NarrativeCheckpointSourcesSchema, type AuthorizedActionContext, type InvestigationReceipt } from '@nessie/schemas'

export type RunResumeFailure =
  | 'already_resumed'
  | 'busy'
  | 'invalid_resume_state'
  | 'run_not_waiting'

export class ResumeRollback extends Error {
  constructor(readonly reason: RunResumeFailure) {
    super(reason)
  }
}

/** The source or its reader may become eligible again before the next wake. */
export class CheckpointEvidenceUnavailable extends ResumeRollback {
  constructor() {
    super('invalid_resume_state')
  }
}

export type VerifyCheckpointEvidence = (
  tx: Prisma.TransactionClient, receipts: InvestigationReceipt[], actor: AuthorizedActionContext,
) => Promise<boolean>

export type PrepareCheckpointEvidence = (
  runId: string, fallback: AuthorizedActionContext,
) => Promise<VerifyCheckpointEvidence>

/** The single-use claim for every narrative successor. Pin the exact envelope we admitted so that an
 * intervening writer cannot swap in another note's evidence. A reply also pins the note it will inject. */
export const claimCheckpointForRun = async (
  tx: Prisma.TransactionClient, checkpoint: { id: string; reason: string; sources: unknown; note?: string },
  successorId: string, authorize?: (receipts: InvestigationReceipt[]) => Promise<boolean>,
): Promise<boolean> => {
  const parsed = NarrativeCheckpointSourcesSchema.safeParse(checkpoint.sources)
  if (checkpoint.reason === 'crash' || !parsed.success) throw new ResumeRollback('invalid_resume_state')
  const receipts = parsed.data.investigationReceipts
  if (receipts.length && (!authorize || !await authorize(receipts))) throw new CheckpointEvidenceUnavailable()
  const claim = await tx.runCheckpoint.updateMany({
    where: { id: checkpoint.id, consumedByRunId: null, reason: checkpoint.reason, note: checkpoint.note,
      sources: { equals: checkpoint.sources as Prisma.InputJsonValue } },
    data: { consumedAt: new Date(), consumedByRunId: successorId },
  })
  return claim.count === 1
}
