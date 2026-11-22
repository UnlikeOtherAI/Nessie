import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { disconnectClientsEmail, disconnectCommsMetaEndpoint, setCommsMetaEndpointReplies } from '@nessie/team-admin'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { MetaGraphClient } from '@nessie/comms-meta'
import { CommsChannelError } from './channel-error.js'
import { requireManagedChannel } from './channel-access.js'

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

export const disconnectChannel = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string,
  deps: { encryptionSecret: EncryptionKeyRingInput; client: MetaGraphClient | null; allowClientsEmail: boolean },
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  if (deps.allowClientsEmail && endpoint.provider === 'email' && endpoint.grantRequired) {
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
