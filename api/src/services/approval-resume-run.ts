import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { ApprovalResumeStateSchema, type ApprovalResumeState, type RunExecuteJobPayload } from '@nessie/schemas'
import { prepareNarrativeReader, resumeRunWithNarrativeAdmission } from '@nessie/worker/checkpoint-admission'
import { ResumeRollback, updateApprovalCardsStatus,
  type RunResumeFailure } from '@nessie/team-admin'
import { prepareRunOwnerGrant } from './run-owner-authority.js'

type ResumeFailure = RunResumeFailure

export type ResumeApprovalResult =
  | { kind: 'resumed'; runId: string; taskId: string }
  | { kind: ResumeFailure }

type ResumedApprovalRow = {
  toolName: string | null
  continuationToken: string
  id: string
  resolutionNote: string | null
  status: string
}

/** How one approval kind continues its parked run: the proof it carries, and any call made before a model turn. */
type ApprovalContinuation = {
  actorContextExtra: Record<string, unknown>
  cardStatus: 'approved' | 'rejected'
  deepCrmContinuation?: RunExecuteJobPayload['deepCrmContinuation']
  preparedToolCalls?: RunExecuteJobPayload['preparedToolCalls']
}

/**
 * Create the one fresh run that may consume a parked run's checkpoint. The
 * suspended row is terminalized inside the same advisory-locked transaction
 * before the slot probe, so its own `waiting_approval` state cannot deadlock
 * its continuation.
 */
export const resumeParkedApprovalRun = async (
  prisma: PrismaClient,
  approvalId: string,
  select: { action: string; statuses: Array<'approved' | 'rejected'> },
  continuationFor: (approval: ResumedApprovalRow, resumeState: ApprovalResumeState) => ApprovalContinuation,
  humanAuthority?: HumanAuthorityAdmission,
): Promise<ResumeApprovalResult> => {
  try {
    const source = await prisma.approvalRequest.findUnique({ where: { id: approvalId },
      select: { runId: true, organizationId: true, resumeState: true } })
    if (!source?.runId) throw new ResumeRollback('invalid_resume_state')
    const ownerGrant = await prepareRunOwnerGrant(prisma, {
      runId: source.runId, organizationId: source.organizationId,
    }, humanAuthority)
    const saved = ApprovalResumeStateSchema.safeParse(source.resumeState)
    const reader = await prepareNarrativeReader(prisma, { id: source.runId }, {
      actor: saved.data?.actorContext, admission: humanAuthority,
    })
    return await prisma.$transaction(async (tx) => {
      const approval = await tx.approvalRequest.findFirst({
        where: { action: select.action, id: approvalId, status: { in: select.statuses } },
        select: {
          continuationToken: true,
          toolName: true,
          id: true,
          organizationId: true,
          resolutionNote: true,
          resolverId: true,
          resumeState: true,
          runId: true,
          status: true,
        },
      })
      if (!approval?.runId || approval.runId !== source.runId || approval.organizationId !== source.organizationId) throw new ResumeRollback('invalid_resume_state')
      const resumeState = ApprovalResumeStateSchema.safeParse(approval.resumeState)
      if (
        !resumeState.success
        || resumeState.data.actorContext.tenant.organizationId !== approval.organizationId
      ) {
        throw new ResumeRollback('invalid_resume_state')
      }

      // Tenancy: the parked run must belong to the approval's organisation.
      const scoped = await tx.run.findFirst({
        select: { threadId: true },
        where: {
          id: approval.runId,
          thread: { channel: { organizationId: approval.organizationId } },
        },
      })
      if (!scoped) throw new ResumeRollback('invalid_resume_state')

      const continuation = continuationFor(approval, resumeState.data)
      const resumed = await resumeRunWithNarrativeAdmission(tx, {
        actorContextExtra: continuation.actorContextExtra,
        ownerGrant,
        ...(continuation.deepCrmContinuation ? { deepCrmContinuation: continuation.deepCrmContinuation } : {}),
        eventPayload: { fromApprovalId: approval.id },
        interactive: resumeState.data.interactive,
        organizationId: approval.organizationId,
        ...(continuation.preparedToolCalls ? { preparedToolCalls: continuation.preparedToolCalls } : {}),
        queueKeyPrefix: 'run:approval',
        resumeActorContext: resumeState.data.actorContext,
        // Who decided, who need not be whoever the parked run acted as.
        resumedByUserId: approval.resolverId,
        runId: approval.runId,
        suspendedStatus: 'waiting_approval',
        triggerMessageId: resumeState.data.messageId,
      }, reader)

      await updateApprovalCardsStatus(tx, {
        approvalId: approval.id,
        status: continuation.cardStatus,
      })

      return { kind: 'resumed' as const, runId: resumed.runId, taskId: resumed.taskId }
    })
  } catch (error) {
    if (error instanceof ResumeRollback) return { kind: error.reason }
    throw error
  }
}

