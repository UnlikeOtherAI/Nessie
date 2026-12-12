import { Prisma } from '@prisma/client'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { removeCommsEndpointAgents } from './comms-endpoint-agents.js'
import { lockSmsNumber, SmsDomainError, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'

/** A personal claim is exclusive to its current allocation; an admin must remove it before reassignment. */
export const setPhoneNumberOwner = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; teamId: string; revision: number; ownerSubject: string | null
  authorizeTeamManagement: () => Promise<boolean>
  authorizeOwner: (subject: string) => Promise<boolean>
}): Promise<void> => {
  if (!await input.authorizeTeamManagement()) throw new SmsDomainError('NOT_FOUND', 404)
  if (input.ownerSubject && !await input.authorizeOwner(input.ownerSubject)) {
    throw new SmsDomainError('PERSONAL_OWNER_NOT_IN_TEAM')
  }
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, input.numberId)
    if (!await input.authorizeTeamManagement()) throw new SmsDomainError('NOT_FOUND', 404)
    const number = await tx.smsNumber.findFirst({ where: {
      id: input.numberId, organizationId: actor.organizationId, revision: input.revision,
      status: { notIn: ['released', 'suspended', 'unacquired'] },
    }, select: { id: true } })
    if (!number) throw new SmsDomainError('REVISION_CHANGED')
    const allocation = await tx.smsAllocation.findFirst({ where: {
      numberId: number.id, endedAt: null, endpoint: {
        organizationId: actor.organizationId, teamId: input.teamId,
      },
    }, select: { id: true, personalOwnerSub: true, endpointId: true,
      endpoint: { select: { roomChannelId: true } } } })
    if (!allocation) throw new SmsDomainError('NOT_FOUND', 404)
    if (allocation.personalOwnerSub === input.ownerSubject) return
    if (allocation.personalOwnerSub && input.ownerSubject) {
      throw new SmsDomainError('PERSONAL_NUMBER_CLAIMED')
    }
    const activeCall = await tx.phoneCall.count({ where: { allocationId: allocation.id, endedAt: null } })
    if (activeCall) throw new SmsDomainError('NUMBER_IN_USE')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
    await removeCommsEndpointAgents(tx, { endpointId: allocation.endpointId,
      roomChannelId: allocation.endpoint.roomChannelId })
    await advanceCommsEndpointFences(tx, allocation.endpointId)
    await tx.smsAllocation.update({ where: { id: allocation.id }, data: {
      personalOwnerSub: input.ownerSubject,
      voiceBindingAgentId: null,
      voiceBinding: Prisma.DbNull,
    } })
    await tx.smsNumber.update({ where: { id: number.id }, data: {
      voiceAllowed: false, revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'number.owner', number.id)
  })
}
