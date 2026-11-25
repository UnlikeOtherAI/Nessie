import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { lockSmsNumber, requireSmsAdmin, SmsDomainError, smsAudit, type SmsActor, type SmsDomainDeps } from './sms-domain.js'

/** Repair only the allocator's missing initial grant, with fresh human authority in the selected team.
 * An explicit role change/revocation wins. The worker never creates human grants.
 */
export const ensureSmsInboxAccess = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  endpointId: string; teamId: string
}) => {
  if (actor.auditActorType === 'system') throw new SmsDomainError('FORBIDDEN', 403)
  await requireSmsAdmin(deps.prisma, actor)
  if (!await actor.authorizeTargetTeam(input.teamId)) throw new SmsDomainError('TEAM_UNAVAILABLE')
  const allocation = await deps.prisma.smsAllocation.findFirst({ where: { endpointId: input.endpointId,
    endedAt: null, endpoint: { organizationId: actor.organizationId, teamId: input.teamId, provider: 'sms' } } })
  if (!allocation) throw new SmsDomainError('NOT_FOUND', 404)
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, allocation.numberId)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    const current = await tx.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id },
      include: { number: true } })
    if (!current.number.smsCapable || current.endedAt || ['released', 'suspended', 'unacquired'].includes(current.number.status)) {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    const granted = await tx.commsEndpointGrant.findUnique({ where: {
      endpointId_userId: { endpointId: input.endpointId, userId: actor.userId },
    } })
    const explicit = await tx.commsActivity.findFirst({ where: { endpointId: input.endpointId,
      kind: 'grant_changed', detail: { path: ['userId'], equals: actor.userId } }, select: { id: true } })
    const allocator = await tx.auditLog.findFirst({ where: { organizationId: actor.organizationId,
      resourceType: 'sms', resourceId: current.numberId, action: 'sms.number.allocate', outcome: 'success', actorType: 'user',
      createdAt: { gte: current.startedAt } }, orderBy: { createdAt: 'desc' }, select: { actorId: true } })
    const restore = !granted && !explicit && allocator?.actorId === actor.userId
    if (restore) {
      await tx.commsEndpointGrant.create({ data: { endpointId: input.endpointId, userId: actor.userId,
        role: 'manager', grantedByUserId: actor.userId } })
      await advanceCommsEndpointFences(tx, input.endpointId)
      await smsAudit(tx, actor, 'number.inbox-access', current.numberId)
    }
    return { id: current.numberId, granted: Boolean(granted) || restore }
  })
}
