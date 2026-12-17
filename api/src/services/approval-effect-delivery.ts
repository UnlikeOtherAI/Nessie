import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { approvalVisibilityWhere } from './approval-visibility.js'
import { ApprovalEffectAuthorityDenied, prepareApprovalEffectActor } from './approval-effect-authority.js'
import { Prisma, type ApprovalRequest, type DocumentPublicationOutcome, type PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, AuthorizedActionContextSchema, isAdminRole } from '@nessie/schemas'
import { settleCommsRecordApprovalDeclined, settleCommsServiceApprovalDeclined } from '@nessie/team-admin'
import { runApprovalEffect, approvalResumeEffect, deepCrmApprovalPresser,
  type ApprovalEffectServices } from './approval-effects.js'
import { drainTerminalizedRun, resumeDeepCrmRunFromApproval, terminalizeRejectedToolApproval,
  terminalizeWaitingApprovalRunInTransaction } from './approval-resume.js'
import { pairedApprovalPerson } from './mcp-agent/approval-authority.js'
import { rejectOutreachBatchForApproval } from './comms/outreach/effect.js'

const RETRY_MS = 60_000
const LEASE_MS = 5 * 60_000

const settleCustomerApproval = async (
  tx: Prisma.TransactionClient, approval: Pick<ApprovalRequest, 'id' | 'action'>,
  resolverId: string, reason: 'cancelled' | 'authority',
) => {
  if (approval.action === APPROVAL_ACTIONS.clientsServiceRun) {
    const settled = await settleCommsServiceApprovalDeclined(tx, { approvalRequestId: approval.id, reason,
      actor: { actorType: reason === 'cancelled' ? 'user' : 'system', actorId: resolverId } })
    return settled ? 'customer request cancelled' : 'customer request no longer waiting'
  }
  if (approval.action === APPROVAL_ACTIONS.clientsRecordApply) {
    const settled = await settleCommsRecordApprovalDeclined(tx, { approvalRequestId: approval.id, reason })
    return settled ? 'customer record entry declined' : 'customer record entry no longer waiting'
  }
}

/** At-least-once effect delivery. Each effect's existing durable transition is idempotent. */
export const deliverApprovalEffect = async (
  prisma: PrismaClient, approvalId: string, humanAuthority?: HumanAuthorityAdmission,
  services: ApprovalEffectServices = {},
): Promise<void> => {
  const now = new Date()
  const claimed = await prisma.approvalRequest.updateMany({
    where: { id: approvalId, status: { in: ['approved', 'rejected'] }, effectCompletedAt: null,
      AND: [
        { OR: [{ effectClaimedAt: null }, { effectClaimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }] },
        { OR: [{ effectRetryAt: null }, { effectRetryAt: { lte: now } }] },
      ] },
    data: { effectClaimedAt: now },
  })
  if (claimed.count !== 1) return
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
  let paired = false
  try {
    // Close an old delivery without replaying publication or overwriting historical evidence.
    if (approval.action === APPROVAL_ACTIONS.knowledgePagePublish && approval.status === 'approved') {
      await prisma.approvalRequest.updateMany({
        where: { id: approvalId, effectClaimedAt: now, effectCompletedAt: null },
        data: { effectCompletedAt: now, effectClaimedAt: null, effectRetryAt: null },
      })
      return
    }
    // A crash between the page commit and delivery acknowledgement can leave work here.
    // The publication receipt was written in the page transaction, even if the page has since changed.
    if (approval.action === APPROVAL_ACTIONS.knowledgePagePublishV2 && approval.documentPublicationOutcome === 'published') {
      await prisma.approvalRequest.updateMany({
        where: { id: approvalId, effectClaimedAt: now, effectCompletedAt: null },
        data: { effectCompletedAt: now, effectClaimedAt: null, effectRetryAt: null,
          resolutionNote: `${approval.resolutionNote ? `${approval.resolutionNote} · ` : ''}effect: already published` },
      })
      return
    }
    const original = AuthorizedActionContextSchema.parse(approval.effectActorContext)
    if (original.actor.actorId !== approval.resolverId || original.tenant.organizationId !== approval.organizationId) {
      throw new Error('Approval effect authority does not match its resolver')
    }
    paired = pairedApprovalPerson(original)
    const actorContext = await prepareApprovalEffectActor(prisma, original, humanAuthority)
    if (approval.requiredApproverRole && !(isAdminRole(approval.requiredApproverRole)
      ? actorContext.actor.roles?.some(isAdminRole)
      : actorContext.actor.roles?.includes(approval.requiredApproverRole))) {
      throw new ApprovalEffectAuthorityDenied('Original approval resolver no longer holds the required role')
    }
    const visible = await prisma.approvalRequest.count({ where: { id: approval.id,
      organizationId: actorContext.tenant.organizationId, AND: [approvalVisibilityWhere(actorContext)] } })
    if (visible !== 1) throw new ApprovalEffectAuthorityDenied('Original approval resolver can no longer access this decision')
    let documentPublicationOutcome: DocumentPublicationOutcome | undefined
    let note: string | undefined
    let retry = false
    if (approval.status === 'approved') {
      const effect = await runApprovalEffect(prisma, { id: approval.id, claimedAt: now, action: approval.action,
        context: approval.context as Record<string, unknown> | null }, actorContext, humanAuthority, services)
      documentPublicationOutcome = effect.documentPublicationOutcome
      note = effect.note
      retry = effect.retry ?? false
    } else if (approval.action === APPROVAL_ACTIONS.clientsBatchSend) {
      note = await rejectOutreachBatchForApproval(prisma, approval)
    } else if (approval.action === APPROVAL_ACTIONS.toolInvoke) {
      note = await terminalizeRejectedToolApproval(prisma, approval.id) ? 'run rejected' : 'run no longer waiting'
    } else if (approval.action === APPROVAL_ACTIONS.clientsServiceRun
      || approval.action === APPROVAL_ACTIONS.clientsRecordApply) {
      note = await prisma.$transaction(tx =>
        settleCustomerApproval(tx, approval, actorContext.actor.actorId, 'cancelled'))
    } else if (approval.action === APPROVAL_ACTIONS.deepCrmToolContinue) {
      const effect = approvalResumeEffect(await resumeDeepCrmRunFromApproval(prisma, approval.id,
        deepCrmApprovalPresser(actorContext), humanAuthority))
      note = effect.note
      retry = effect.retry ?? false
    }
    if (retry) {
      throw new Error(note)
    }
    await prisma.approvalRequest.updateMany({
      where: { id: approval.id, effectClaimedAt: now, effectCompletedAt: null,
        ...(documentPublicationOutcome && documentPublicationOutcome !== 'published' ? { documentPublicationOutcome: null } : {}) },
      data: { documentPublicationOutcome, effectCompletedAt: new Date(), effectClaimedAt: null, effectRetryAt: null,
        ...(note ? { resolutionNote: `${approval.resolutionNote ? `${approval.resolutionNote} · ` : ''}effect: ${note}` } : {}) },
    })
  } catch (error) {
    if (paired && approval.resolverId && error instanceof ApprovalEffectAuthorityDenied) {
      const resolverId = approval.resolverId
      const run = await prisma.$transaction(async tx => {
        const settled = await tx.approvalRequest.updateMany({
          where: { id: approvalId, effectClaimedAt: now, effectCompletedAt: null },
          data: {
            effectCompletedAt: new Date(), effectClaimedAt: null, effectRetryAt: null,
            ...(approval.action === APPROVAL_ACTIONS.knowledgePagePublishV2 ? { documentPublicationOutcome: 'denied' } : {}),
            resolutionNote: `${approval.resolutionNote ? approval.resolutionNote + ' · ' : ''}effect refused: ${error.message}`,
          },
        })
        if (settled.count !== 1) return null
        await settleCustomerApproval(tx, approval, resolverId, 'authority')
        return terminalizeWaitingApprovalRunInTransaction(tx, approvalId, 'rejected', 'authority_ended')
      })
      if (run) await drainTerminalizedRun(prisma, run)
      return
    }
    if (approval.status === 'approved' && approval.action === APPROVAL_ACTIONS.knowledgePagePublishV2
      && error instanceof ApprovalEffectAuthorityDenied) {
      await prisma.approvalRequest.updateMany({
        where: { id: approvalId, effectClaimedAt: now, effectCompletedAt: null, documentPublicationOutcome: null },
        data: { documentPublicationOutcome: 'denied', effectCompletedAt: now, effectClaimedAt: null, effectRetryAt: null,
          resolutionNote: `${approval.resolutionNote ? `${approval.resolutionNote} · ` : ''}effect: resolver no longer has permission to publish this draft` },
      })
      return
    }
    // Keep the decision and original note; failures remain visible while a
    // delayed retry moves poison rows behind other actionable effects.
    const message = error instanceof Error ? error.message : String(error)
    await prisma.approvalRequest.updateMany({
      where: { id: approval.id, effectClaimedAt: now, effectCompletedAt: null },
      data: { effectClaimedAt: null, effectRetryAt: new Date(Date.now() + RETRY_MS),
        resolutionNote: `${approval.resolutionNote?.split(' · effect failed:')[0] ?? ''} · effect failed: ${message}` },
    })
  }
}

/** New decisions and migrated legacy intents recover without a second human click. */
export const sweepApprovalEffects = async (
  prisma: PrismaClient, humanAuthority?: HumanAuthorityAdmission, services: ApprovalEffectServices = {},
): Promise<void> => {
  const now = new Date()
  const pending = await prisma.approvalRequest.findMany({
    where: { status: { in: ['approved', 'rejected'] }, effectCompletedAt: null,
      effectActorContext: { not: Prisma.DbNull },
      AND: [
        { OR: [{ effectRetryAt: null }, { effectRetryAt: { lte: now } }] },
        { OR: [{ effectClaimedAt: null }, { effectClaimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }] },
      ] },
    orderBy: [{ effectRetryAt: { sort: 'asc', nulls: 'first' } }, { resolvedAt: 'asc' }, { id: 'asc' }],
    take: 50, select: { id: true },
  })
  for (const approval of pending) {
    try {
      await deliverApprovalEffect(prisma, approval.id, humanAuthority, services)
    } catch {
      // A claim/read/storage failure affects this intent only. Its lease or
      // retry remains durable, and the rest of the batch still makes progress.
      console.error('[approval-effects] effect delivery failed', approval.id)
    }
  }
}
