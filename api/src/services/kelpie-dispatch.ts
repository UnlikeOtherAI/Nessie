import { Prisma, type PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, BrowserTargetReferenceSchema, type KelpieOperation } from '@nessie/schemas'
import { resolveKelpieAccess, kelpieRunBlockedSql } from '@nessie/runtime/kelpie'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'

export type KelpieToolPolicyGate = (policy: unknown, operation: KelpieOperation | 'result' | 'devices') => boolean
/** Refresh the saved requester's standing and current agent grant before each delivery/replay. */
export const authorizeKelpieDispatch = async (prisma: PrismaClient, jobId: string,
  policyAllows: KelpieToolPolicyGate): Promise<boolean> => {
  const job = await prisma.kelpieJob.findUnique({ where: { id: jobId }, include: {
    agent: { select: { toolPolicy: true } },
    run: { select: { cancelRequestedAt: true, status: true, browserTarget: true } },
    device: { select: { installationId: true } },
  } })
  if (!job || job.run.cancelRequestedAt || ['cancelled', 'failed'].includes(job.run.status)
    || !policyAllows(job.agent.toolPolicy, job.operation as KelpieOperation)) return false
  if (job.run.browserTarget) {
    const pin = BrowserTargetReferenceSchema.safeParse(job.run.browserTarget)
    if (!pin.success || pin.data.provider !== 'kelpie' || pin.data.installationId !== job.device.installationId) return false
  }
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
  const access = await resolveKelpieAccess(prisma, actor)
  if (access.owner.issuer !== job.ownerIssuer || access.owner.subject !== job.ownerSubject) return false
  return canUserReadRunDerivedRecord(prisma, { organizationId: job.organizationId, runId: job.runId,
    userId: job.requesterUserId, uoaIdentity: actor.actionContext.uoaIdentity, liveEntitlements: access.entitlements })
}
