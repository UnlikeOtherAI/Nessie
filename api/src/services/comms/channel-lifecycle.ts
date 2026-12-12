import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { disconnectClientsEmail, disconnectCommsMetaEndpoint, setCommsMetaEndpointReplies } from '@nessie/team-admin'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { MetaGraphClient } from '@nessie/comms-meta'
import { CommsChannelError } from './channel-error.js'
import { requireManagedChannel } from './channel-access.js'
import { disconnectAppleBusiness, disconnectClientsWhatsApp, disconnectSharedGmail } from './channel-disconnect.js'

export const setChannelReplies = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string, enabled: boolean,
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const { status } = await setCommsMetaEndpointReplies(prisma, {
    organizationId: actor.tenant.organizationId, endpointId: endpoint.id,
    enabled, actorUserId: actor.actor.actorId,
  })
  return { repliesEnabled: status === 'active', status }
}

/**
 * Rename a channel. A channel on a connected IMAP/SMTP mailbox shares its
 * mailbox's name, so both are written together and Clients keeps one name, not
 * two; a Google-backed email channel, which has no stored sign-in to edit, has
 * only this. The address is the channel's identity and stays.
 */
export const renameChannel = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string, label: string,
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  if (endpoint.status === 'disconnected') throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  const renamed = await prisma.$transaction(async (tx) => {
    if (endpoint.mailboxConnectionId) {
      await tx.mailboxConnection.updateMany({
        data: { label }, where: { id: endpoint.mailboxConnectionId, organizationId: endpoint.organizationId },
      })
    }
    return tx.commsEndpoint.update({ data: { label }, select: { id: true, label: true }, where: { id: endpoint.id } })
  })
  return { id: renamed.id, label: renamed.label }
}

export const disconnectChannel = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string,
  deps: { encryptionSecret: EncryptionKeyRingInput; client: MetaGraphClient | null },
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  // A direct WhatsApp number and a shared Gmail let go of their source; their history stays with the audience.
  if (endpoint.provider === 'apple_business' || endpoint.provider === 'whatsapp' || (endpoint.provider === 'email' && endpoint.gmailProviderAccountId)) {
    const target = { endpointId: endpoint.id, organizationId: endpoint.organizationId, userId: actor.actor.actorId }
    const disconnected = endpoint.provider === 'apple_business' ? await disconnectAppleBusiness(prisma, target) : endpoint.provider === 'whatsapp'
      ? await disconnectClientsWhatsApp(prisma, target) : await disconnectSharedGmail(prisma, target)
    if (!disconnected) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  } else if (endpoint.provider === 'email' && endpoint.grantRequired) {
    const disconnected = await disconnectClientsEmail(prisma, {
      endpointId: endpoint.id, organizationId: endpoint.organizationId,
      teamId: endpoint.teamId, userId: actor.actor.actorId,
    })
    if (!disconnected) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  } else {
    await disconnectCommsMetaEndpoint(prisma, {
      organizationId: endpoint.organizationId, endpointId: endpoint.id, actorUserId: actor.actor.actorId,
    }, deps)
  }
  return { disconnected: true }
}
