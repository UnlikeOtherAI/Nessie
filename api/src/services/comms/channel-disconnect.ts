import type { Prisma, PrismaClient } from '@prisma/client'
import { advanceCommsEndpointFences, removeCommsEndpointAgents } from '@nessie/team-admin'

/*
 * Disconnect for the channels whose source is not a Page or a Clients-only
 * mailbox: a direct WhatsApp number and a Gmail shared with the team
 * (docs/plans/2026-11-21-clients-channel-audience.md). Disconnecting ends
 * future delivery; the conversations already in the Inbox stay with the
 * channel's audience. The route admits the caller first
 * (`findManagedCommsEndpoint`): the connecting member, a team administrator
 * for a Team channel, or the personal owner.
 */

type Input = { endpointId: string; organizationId: string; userId: string }

/** What every disconnect ends besides the source: agents, pending sends, and a line in the channel's activity. */
const endChannel = async (
  tx: Prisma.TransactionClient,
  input: Input,
  endpoint: { roomChannelId: string | null; provider: 'whatsapp' | 'email' | 'apple_business' },
) => {
  await removeCommsEndpointAgents(tx, { endpointId: input.endpointId, roomChannelId: endpoint.roomChannelId })
  await advanceCommsEndpointFences(tx, input.endpointId)
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId, endpointId: input.endpointId, actorUserId: input.userId,
    kind: 'endpoint_disconnected', detail: { provider: endpoint.provider },
  } })
}

/**
 * Stop a WhatsApp number's delivery and forget its token. The connection row
 * stays, so only the same number can be connected onto this channel again
 * (`completeWhatsApp`), which keeps its history and audience. The number's
 * lock orders this against a completion of the same number.
 */
export const disconnectClientsWhatsApp = async (prisma: PrismaClient, input: Input): Promise<boolean> => {
  const binding = await prisma.commsWhatsAppConnection.findUnique({ where: { endpointId: input.endpointId },
    select: { phoneId: true } })
  if (!binding) return false
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'whatsapp:' + binding.phoneId}, 0))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${input.endpointId}::uuid FOR UPDATE`
    // Sharing a personal number may have moved its connection to the Team channel meanwhile.
    const endpoint = await tx.commsEndpoint.findFirst({ where: { id: input.endpointId,
      organizationId: input.organizationId, provider: 'whatsapp', audience: { not: null },
      whatsAppConnection: { is: { phoneId: binding.phoneId } } }, select: { status: true, roomChannelId: true } })
    if (!endpoint) return false
    await tx.commsWhatsAppConnection.update({ where: { endpointId: input.endpointId }, data: {
      tokenCiphertext: null, subscribedAt: null, setupClaimId: null, setupRetryAt: null,
    } })
    if (endpoint.status === 'disconnected') return true
    await tx.commsEndpoint.update({ where: { id: input.endpointId }, data: { status: 'disconnected' } })
    await endChannel(tx, input, { roomChannelId: endpoint.roomChannelId, provider: 'whatsapp' })
    return true
  })
}

/**
 * Unbind a shared Gmail from its Team channel. Only the channel lets go: the
 * owner's own Google connection, its consent and their personal mail stay as
 * they are, and the mail already shared stays with the team.
 */
export const disconnectSharedGmail = async (prisma: PrismaClient, input: Input): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    await tx.$queryRaw`SELECT id FROM comms_endpoints WHERE id = ${input.endpointId}::uuid FOR UPDATE`
    const endpoint = await tx.commsEndpoint.findFirst({ where: { id: input.endpointId,
      organizationId: input.organizationId, provider: 'email', gmailProviderAccountId: { not: null } },
    select: { status: true, roomChannelId: true } })
    if (!endpoint) return false
    if (endpoint.status === 'disconnected') return true
    await tx.commsEndpoint.update({ where: { id: input.endpointId }, data: {
      status: 'disconnected', gmailConnectionId: null, syncClaimId: null, syncLeaseUntil: null,
    } })
    await endChannel(tx, input, { roomChannelId: endpoint.roomChannelId, provider: 'email' })
    return true
  })

export const disconnectAppleBusiness = async (prisma: PrismaClient, input: Input) =>
  prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
    const endpoint = await tx.commsEndpoint.findFirst({ where: { id: input.endpointId,
      organizationId: input.organizationId, provider: 'apple_business' } })
    if (!endpoint) return false
    if (endpoint.status !== 'disconnected') {
      await tx.commsEndpoint.update({ where: { id: endpoint.id }, data: { status: 'disconnected' } })
      await endChannel(tx, input, { roomChannelId: endpoint.roomChannelId, provider: 'apple_business' })
    }
    return true
  })
