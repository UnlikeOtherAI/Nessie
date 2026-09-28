import type { Prisma, PrismaClient } from '@prisma/client'
import type { MetaGraphClient } from '@nessie/comms-meta'
import {
  AT_REST_SECRET_PURPOSE,
  openSecret,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'

import { unbindCommsRoomAgents } from './comms-endpoint-room.js'
import { CommsMetaConnectionError } from './comms-meta-connect.js'
import { lockCommsMetaConnection } from './comms-meta-health.js'

/*
 * A connected Facebook Page's lifecycle after it is connected: its token, its
 * reply switch, and disconnecting it
 * (docs/plans/2026-09-28-comms/meta-channels.md §7).
 */

type Client = PrismaClient | Prisma.TransactionClient

/**
 * The one place a Page token is decrypted. It is returned only while the
 * connection is `active`: a connection Facebook refused, or one a person
 * disconnected, has no usable token until it is reconnected.
 */
export const openCommsMetaPageToken = async (
  client: Client,
  input: { connectionId: string },
  deps: { encryptionSecret: EncryptionKeyRingInput },
): Promise<string | null> => {
  const connection = await client.commsMetaPageConnection.findUnique({
    where: { id: input.connectionId },
    select: { status: true, credential: { select: { pageTokenCiphertext: true } } },
  })
  if (connection?.status !== 'active' || !connection.credential) return null
  return openSecret(
    deps.encryptionSecret,
    connection.credential.pageTokenCiphertext,
    AT_REST_SECRET_PURPOSE.commsMetaCredential,
  )
}

const lockMetaEndpoint = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; endpointId: string },
) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  const endpoint = await tx.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    include: { metaPageConnection: { select: { id: true, status: true, pageId: true } } },
  })
  if (!endpoint) throw new CommsMetaConnectionError('NOT_FOUND', 404, 'Endpoint not found')
  if (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram') {
    throw new CommsMetaConnectionError('PROVIDER_UNSUPPORTED', 409, 'Only a Facebook or Instagram channel')
  }
  return endpoint
}

/**
 * Every conversation on the endpoint changes revision and send fence, so a
 * reply admitted under the channel's previous settings is refused at dispatch.
 */
export const advanceCommsEndpointFences = (tx: Prisma.TransactionClient, endpointId: string) =>
  tx.commsConversation.updateMany({
    where: { streams: { some: { stream: { endpointId } } } },
    data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
  })

/**
 * Turn Nessie's replies on a Facebook or Instagram channel on or off. On
 * needs an `active` connection; either way the send fence of the channel's
 * conversations advances, so a reply admitted under the old setting is
 * refused at dispatch.
 */
export const setCommsMetaEndpointReplies = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; enabled: boolean; actorUserId: string; now?: Date },
): Promise<{ status: 'active' | 'read_only' }> => prisma.$transaction(async (tx) => {
  const endpoint = await lockMetaEndpoint(tx, input)
  if (endpoint.status === 'disconnected') {
    throw new CommsMetaConnectionError('ENDPOINT_DISCONNECTED', 409, 'Reconnect this channel first')
  }
  if (input.enabled && endpoint.metaPageConnection?.status !== 'active') {
    throw new CommsMetaConnectionError('CONNECTION_NOT_ACTIVE', 409, 'Reconnect this channel first')
  }
  const status = input.enabled ? 'active' as const : 'read_only' as const
  if (endpoint.status === status) return { status }
  const now = input.now ?? new Date()
  await tx.commsEndpoint.update({
    where: { id: endpoint.id },
    data: {
      status,
      ...(input.enabled ? { senderActivatedAt: now, senderActivatedByUserId: input.actorUserId } : {}),
    },
  })
  await advanceCommsEndpointFences(tx, endpoint.id)
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId,
    endpointId: endpoint.id,
    actorUserId: input.actorUserId,
    kind: input.enabled ? 'sender_activated' : 'sender_paused',
    detail: { provider: endpoint.provider },
  } })
  return { status }
})

/**
 * Stop receiving and sending on one channel. Its conversations stay readable.
 * When no other live endpoint still uses the Page connection, the credential
 * row is deleted and the connection becomes `disconnected`; the Page is then
 * unsubscribed, best effort, with the token read before it was deleted.
 */
export const disconnectCommsMetaEndpoint = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; actorUserId: string },
  deps: { encryptionSecret: EncryptionKeyRingInput; client: MetaGraphClient | null },
): Promise<{ disconnected: true; connectionClosed: boolean }> => {
  const outcome = await prisma.$transaction(async (tx) => {
    const endpoint = await lockMetaEndpoint(tx, input)
    if (endpoint.metaPageConnection) await lockCommsMetaConnection(tx, endpoint.metaPageConnection.id)
    if (endpoint.status !== 'disconnected') {
      await tx.commsEndpoint.update({ where: { id: endpoint.id }, data: { status: 'disconnected' } })
      // Its agents leave with it: their access rows and their place in the room.
      const agents = await tx.commsEndpointAgentAccess.findMany({
        where: { endpointId: endpoint.id }, select: { agentId: true },
      })
      await unbindCommsRoomAgents(tx, {
        roomChannelId: endpoint.roomChannelId, agentIds: agents.map((row) => row.agentId),
      })
      await tx.commsEndpointAgentAccess.deleteMany({ where: { endpointId: endpoint.id } })
      await advanceCommsEndpointFences(tx, endpoint.id)
      await tx.commsActivity.create({ data: {
        organizationId: input.organizationId,
        endpointId: endpoint.id,
        actorUserId: input.actorUserId,
        kind: 'endpoint_disconnected',
        detail: { provider: endpoint.provider },
      } })
    }
    const connection = endpoint.metaPageConnection
    if (!connection || connection.status === 'disconnected') return { unsubscribe: null, closed: false }
    const stillUsed = await tx.commsEndpoint.count({
      where: { metaPageConnectionId: connection.id, status: { not: 'disconnected' } },
    })
    if (stillUsed > 0) return { unsubscribe: null, closed: false }
    const token = connection.status === 'active'
      ? await openCommsMetaPageToken(tx, { connectionId: connection.id }, deps) : null
    await tx.commsMetaPageCredential.deleteMany({ where: { connectionId: connection.id } })
    await tx.commsMetaPageConnection.update({
      where: { id: connection.id },
      data: { status: 'disconnected', statusReason: null, subscribedAt: null },
    })
    return { unsubscribe: token ? { pageId: connection.pageId, pageToken: token } : null, closed: true }
  })
  if (outcome.unsubscribe && deps.client) {
    // Best effort: the channel is already disconnected here, and a Page that
    // keeps sending webhooks reaches no endpoint.
    await deps.client.unsubscribePage(outcome.unsubscribe).catch(() => undefined)
  }
  return { disconnected: true, connectionClosed: outcome.closed }
}
