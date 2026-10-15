import { Prisma, type PrismaClient } from '@prisma/client'
import { APPROVAL_ACTIONS, AuthorizedActionContextSchema } from '@nessie/schemas'
import { runApprovalEffect, approvalResumeEffect, deepCrmApprovalPresser } from './approval-effects.js'
import { resumeDeepCrmRunFromApproval, terminalizeRejectedToolApproval } from './approval-resume.js'

const RETRY_MS = 60_000
const LEASE_MS = 5 * 60_000

/** At-least-once effect delivery. Each effect's existing durable transition is idempotent. */
export const deliverApprovalEffect = async (prisma: PrismaClient, approvalId: string): Promise<void> => {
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
  try {
    const actorContext = AuthorizedActionContextSchema.parse(approval.effectActorContext)
    if (actorContext.actor.actorId !== approval.resolverId
      || actorContext.tenant.organizationId !== approval.organizationId) {
      throw new Error('Approval effect authority does not match its resolver')
    }
    let note: string | undefined
    let retry = false
    if (approval.status === 'approved') {
      const effect = await runApprovalEffect(prisma, { id: approval.id, action: approval.action,
        context: approval.context as Record<string, unknown> | null }, actorContext)
      note = effect.note
      retry = effect.retry ?? false
    } else if (approval.action === APPROVAL_ACTIONS.toolInvoke) {
      note = await terminalizeRejectedToolApproval(prisma, approval.id) ? 'run rejected' : 'run no longer waiting'
    } else if (approval.action === APPROVAL_ACTIONS.deepCrmToolContinue) {
      const effect = approvalResumeEffect(await resumeDeepCrmRunFromApproval(prisma, approval.id,
        deepCrmApprovalPresser(actorContext)))
      note = effect.note
      retry = effect.retry ?? false
    }
    if (retry) {
      throw new Error(note)
    }
    await prisma.approvalRequest.updateMany({
      where: { id: approval.id, effectClaimedAt: now, effectCompletedAt: null },
      data: { effectCompletedAt: new Date(), effectClaimedAt: null, effectRetryAt: null,
        ...(note ? { resolutionNote: `${approval.resolutionNote ? `${approval.resolutionNote} · ` : ''}effect: ${note}` } : {}) },
    })
  } catch (error) {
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
export const sweepApprovalEffects = async (prisma: PrismaClient): Promise<void> => {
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
      await deliverApprovalEffect(prisma, approval.id)
    } catch {
      // A claim/read/storage failure affects this intent only. Its lease or
      // retry remains durable, and the rest of the batch still makes progress.
      console.error('[approval-effects] effect delivery failed', approval.id)
    }
  }
}
