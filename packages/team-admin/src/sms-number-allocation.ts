import type { Prisma } from '@prisma/client'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { removeCommsEndpointAgents } from './comms-endpoint-agents.js'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'

/** The old Clients endpoint stays in its old team, including every queued intake receipt. */
export const allocateSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; revision: number; teamId: string | null; name: string; description: string
}) => deps.prisma.$transaction(async (tx) => {
  await requireSmsAdmin(tx, actor)
  await lockSmsNumber(tx, input.numberId)
  const number = await ownSmsNumber(tx, actor, input.numberId)
  if (number.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
  if (number.status === 'released') throw new SmsDomainError('NUMBER_RELEASED')
  const allocation = await tx.smsAllocation.findFirst({
    where: { numberId: number.id, endedAt: null }, include: { endpoint: true },
  })
  if (input.teamId && input.teamId !== allocation?.endpoint.teamId) {
    const team = await tx.team.findFirst({ where: { id: input.teamId, project: { organizationId: actor.organizationId } } })
    if (!team) throw new SmsDomainError('TEAM_UNAVAILABLE')
  }
  const changedTeam = (allocation?.endpoint.teamId ?? null) !== input.teamId
  if (changedTeam && allocation) await retireSmsAllocation(tx, allocation, actor.userId)
  if (changedTeam && input.teamId) {
    const endpoint = await tx.commsEndpoint.create({ data: {
      organizationId: actor.organizationId, teamId: input.teamId, provider: 'sms',
      // Each allocation owns its endpoint; number routing resolves the current allocation independently.
      externalAccountId: `${number.accountSid}:${number.providerSid}:${number.revision + 1}`,
      address: number.number, label: input.name,
      status: number.status === 'active' && number.routingReady && number.registrationReady ? 'active' : 'read_only',
      grants: { create: { userId: actor.userId, grantedByUserId: actor.userId, role: 'manager' } },
    } })
    await tx.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id } })
  } else if (allocation && !changedTeam) {
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { label: input.name } })
  }
  const updated = await tx.smsNumber.update({ where: { id: number.id }, data: {
    name: input.name, description: input.description, revision: { increment: 1 },
  } })
  await smsAudit(tx, actor, changedTeam ? 'number.allocate' : 'number.edit', number.id)
  return updated
})

export const retireSmsAllocation = async (tx: Prisma.TransactionClient,
  allocation: { id: string; endpointId: string }, _actorUserId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
  await advanceCommsEndpointFences(tx, allocation.endpointId)
  const endpoint = await tx.commsEndpoint.findUniqueOrThrow({
    where: { id: allocation.endpointId }, select: { roomChannelId: true },
  })
  await removeCommsEndpointAgents(tx, { endpointId: allocation.endpointId, roomChannelId: endpoint.roomChannelId })
  await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
  await tx.smsAllocation.update({ where: { id: allocation.id }, data: { endedAt: new Date() } })
}
