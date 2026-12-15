import type { Prisma } from '@prisma/client'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { removeCommsEndpointAgents } from './comms-endpoint-agents.js'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { retireSmsPrepaidAuthority } from './sms-prepaid-retirement.js'

/** The old Clients endpoint stays in its old team, including every queued intake receipt. */
export const allocateSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; revision: number; teamId: string | null; name: string; description: string
}) => deps.prisma.$transaction(async (tx) => {
  await requireSmsAdmin(tx, actor)
  await lockSmsNumber(tx, input.numberId)
  const number = await ownSmsNumber(tx, actor, input.numberId, {
    allowUnallocated: input.teamId === actor.numberTeamId,
  })
  if (number.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
  if (['released', 'suspended', 'unacquired'].includes(number.status)) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  if (await tx.smsOperation.count({ where: { numberId: number.id, kind: 'routing',
    state: { in: ['dispatching', 'uncertain'] } } })) throw new SmsDomainError('ROUTING_PENDING')
  const allocation = await tx.smsAllocation.findFirst({
    where: { numberId: number.id, endedAt: null }, include: { endpoint: true },
  })
  if (input.teamId && input.teamId !== allocation?.endpoint.teamId) {
    if (!await actor.authorizeTargetTeam(input.teamId)) throw new SmsDomainError('TEAM_UNAVAILABLE')
  }
  const changedTeam = (allocation?.endpoint.teamId ?? null) !== input.teamId
  if (changedTeam && allocation) await retireSmsAllocation(tx, allocation, actor.userId)
  if (changedTeam && input.teamId) {
    const endpoint = await tx.commsEndpoint.create({ data: {
      organizationId: actor.organizationId, teamId: input.teamId, provider: 'sms',
      // Each allocation owns its endpoint; number routing resolves the current allocation independently.
      externalAccountId: `${number.accountSid}:${number.providerSid}:${number.revision + 1}`,
      address: number.number, label: input.name,
      status: number.smsCapable ? 'read_only' : 'disconnected',
      grants: number.smsCapable ? { create: {
        userId: actor.userId, role: 'manager', grantedByUserId: actor.userId,
      } } : undefined,
    } })
    // The allocator proof compares this timestamp with the application-written audit timestamp.
    await tx.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id, startedAt: new Date() } })
  } else if (allocation && !changedTeam) {
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { label: input.name } })
  }
  const allocationStatus = number.smsCapable || !input.teamId ? 'setup' : number.status === 'paused' ? 'paused' : 'active'
  const updated = await tx.smsNumber.update({ where: { id: number.id }, data: {
    name: input.name, description: input.description, revision: { increment: 1 },
    ...(changedTeam ? { routingReady: false, status: allocationStatus } : {}),
  } })
  await smsAudit(tx, actor, changedTeam ? 'number.allocate' : 'number.edit', number.id)
  return updated
})

export const retireSmsAllocation = async (tx: Prisma.TransactionClient,
  allocation: { id: string; endpointId: string }, _actorUserId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
  const owned = await tx.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id }, select: { numberId: true } })
  await retireSmsPrepaidAuthority(tx, owned.numberId, allocation.id, true)
  await advanceCommsEndpointFences(tx, allocation.endpointId)
  const endpoint = await tx.commsEndpoint.findUniqueOrThrow({
    where: { id: allocation.endpointId }, select: { roomChannelId: true },
  })
  await removeCommsEndpointAgents(tx, { endpointId: allocation.endpointId, roomChannelId: endpoint.roomChannelId })
  await tx.commsEndpoint.updateMany({ where: { id: allocation.endpointId, status: { not: 'disconnected' } }, data: { status: 'read_only' } })
  await tx.smsAllocation.update({ where: { id: allocation.id }, data: { endedAt: new Date() } })
}
