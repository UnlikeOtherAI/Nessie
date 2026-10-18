import { specialistHumanEntitlements } from './specialist-human-authority.js'
import type { PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutcomeJobError, requireOutcomeJob } from './outcome-jobs.js'

export const requireReadableOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  jobId: string,
) => {
  const result = await requireOutcomeJob(prisma, context, jobId)
  const { job, viewer } = result
  if (job.rootRunId && !await canUserReadRunDerivedRecord(prisma, {
    organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements, runId: job.rootRunId,
  })) throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
  const lead = await prisma.agent.findFirst({ where: {
    id: job.leadAgentId, organizationId: viewer.organizationId, deletedAt: null,
  } })
  if (!lead || !lead.systemManaged && !await prisma.agent.findFirst({ where: {
    id: lead.id, organizationId: viewer.organizationId,
    AND: [buildVisibleAgentWhere(viewer)],
  }, select: { id: true } })) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
  }
  return { ...result, lead }
}

export const canReadOutcomeSetup = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  revision: { approvalCardId: string | null; proposedByRunId: string | null } | null,
): Promise<boolean> => {
  if (!revision?.approvalCardId || context.actor.actorType !== 'user') return false
  const card = await prisma.agentCard.findUnique({ where: { id: revision.approvalCardId },
    select: { runId: true } })
  if (!card) return false
  const entitlements = await specialistHumanEntitlements(prisma, context)
  const canReadRun = (runId: string) => canUserReadRunDerivedRecord(prisma, {
    organizationId: context.tenant.organizationId, userId: context.actor.actorId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: entitlements, runId,
  })
  return await canReadRun(card.runId)
    && (!revision.proposedByRunId || await canReadRun(revision.proposedByRunId))
}
