import type { PrismaClient } from '@prisma/client'

import { removeCommsEndpointAgents } from './comms-endpoint-agents.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'

/** Disconnect a Clients-only mailbox while retaining its restricted history. */
export const disconnectClientsEmail = async (
  prisma: PrismaClient,
  input: { endpointId: string; organizationId: string; teamId: string; userId: string },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${input.endpointId}::uuid FOR UPDATE`
  const endpoint = await tx.commsEndpoint.findFirst({
    where: {
      id: input.endpointId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      provider: 'email',
      grantRequired: true,
      grants: { some: { userId: input.userId, role: 'manager' } },
      mailboxConnection: { clientsOnly: true, teamId: input.teamId },
    },
    select: { id: true, mailboxConnectionId: true, roomChannelId: true, status: true },
  })
  if (!endpoint?.mailboxConnectionId) return false
  if (endpoint.status === 'disconnected') return true
  await tx.commsEndpoint.update({
    where: { id: endpoint.id },
    data: { status: 'disconnected', syncClaimId: null, syncLeaseUntil: null },
  })
  await tx.mailboxConnection.update({
    where: { id: endpoint.mailboxConnectionId },
    data: { status: 'disabled', ownershipRevision: { increment: 1 } },
  })
  await tx.mailboxConnectionCredential.deleteMany({ where: { connectionId: endpoint.mailboxConnectionId } })
  await removeCommsEndpointAgents(tx, { endpointId: endpoint.id, roomChannelId: endpoint.roomChannelId })
  await advanceCommsEndpointFences(tx, endpoint.id)
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId, endpointId: endpoint.id, actorUserId: input.userId,
    kind: 'endpoint_disconnected', detail: { provider: 'email' },
  } })
  return true
})
