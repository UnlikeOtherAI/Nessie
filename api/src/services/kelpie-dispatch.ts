import { Prisma, type PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type KelpieOperation } from '@nessie/schemas'
import { resolveKelpieAccess, kelpieOperationCapability, kelpieRunBlockedSql } from '@nessie/runtime/kelpie'
import { canUserReadRunDerivedRecord, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'

export type KelpieToolPolicyGate = (policy: unknown, operation: KelpieOperation | 'result' | 'devices') => boolean
/** Refresh the saved requester's standing and current agent grant before each delivery/replay. */
export const authorizeKelpieDispatch = async (prisma: PrismaClient, jobId: string,
  policyAllows: KelpieToolPolicyGate, accessDeps: ResolveLiveEntitlementsDeps): Promise<boolean> => {
  const job = await prisma.kelpieJob.findUnique({ where: { id: jobId }, include: {
    agent: { select: { toolPolicy: true } }, run: { select: { cancelRequestedAt: true, status: true } },
    device: { select: { capabilities: true } },
  } })
  if (!job || job.run.cancelRequestedAt || ['cancelled', 'failed'].includes(job.run.status)
    || !policyAllows(job.agent.toolPolicy, job.operation as KelpieOperation)) return false
  const capability = kelpieOperationCapability(job.operation)
  if (!job.device.capabilities.includes(capability)) return false
  const active = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT r.id FROM runs r WHERE r.id = ${job.runId}::uuid AND NOT ${kelpieRunBlockedSql()}`)
  if (!active.length) return false
  const state = job.resumeState as { actorContext?: unknown } | null
  const parsed = AuthorizedActionContextSchema.safeParse(state?.actorContext)
  if (!parsed.success) return false
  const actor = parsed.data
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (userId !== job.requesterUserId || actor.tenant.organizationId !== job.organizationId
    || actor.tenant.teamId !== job.teamId || actor.actionContext.threadId !== job.threadId) return false
  const access = await resolveKelpieAccess(prisma, actor, accessDeps)
  if (access.owner.issuer !== job.ownerIssuer || access.owner.subject !== job.ownerSubject) return false
  return canUserReadRunDerivedRecord(prisma, { organizationId: job.organizationId, runId: job.runId,
    userId: job.requesterUserId, uoaIdentity: actor.actionContext.uoaIdentity, liveEntitlements: access.entitlements })
}
