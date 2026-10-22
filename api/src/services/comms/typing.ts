import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { PrismaClient } from '@prisma/client'
import { MetaGraphError, type MetaGraphClient } from '@nessie/comms-meta'
import type { AuthorizedActionContext, CommsTypingInput } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { claimCommsEndpointHealth, commsReplyWindow, openCommsMetaPageToken } from '@nessie/team-admin'

import { loadCommsConversationAccess } from './access.js'
import { authorizeReplier, CommsReplyFailure } from './reply.js'

type TypingDeps = {
  uoaIdentityDirectory?: UoaIdentityDirectory
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  /** The deployment's Meta client; null when Facebook and Instagram are not configured. */
  meta: { client: MetaGraphClient } | null
}

const unavailable = () => new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This channel cannot send this reply now')

/**
 * The typing bubble on a Facebook or Instagram conversation, for the person
 * writing its reply (docs/standards/clients-meta-channels.md, Sending). It is
 * allowed exactly where that person's reply would be — they hold the
 * conversation, the channel sends, and they may still reply in its team — and
 * only inside Meta's standard 24-hour window: the Human Agent days are a
 * concession for messages, not for signals. No agent can send one; this is a
 * person's route and no tool reaches it.
 */
export const sendCommsTypingSignal = async (
  deps: TypingDeps,
  actor: AuthorizedActionContext,
  conversationId: string,
  input: CommsTypingInput,
): Promise<{ sent: true }> => {
  const { prisma } = deps
  if (!deps.meta) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'Facebook and Instagram are not set up on this server')
  }
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access) throw new CommsReplyFailure(404, 'NOT_FOUND', 'Conversation not found')
  const link = access.conversation.streams.find((item) => item.streamId === input.streamId)
  const endpoint = link?.stream.endpoint
  const provider = endpoint?.provider === 'facebook' || endpoint?.provider === 'instagram' ? endpoint.provider : null
  const connectionId = endpoint?.metaPageConnectionId ?? null
  if (!access.permissions.canReply || !link || !endpoint || !provider || !connectionId
    || endpoint.status !== 'active' || endpoint.metaPageConnection?.status !== 'active') {
    throw unavailable()
  }
  const latest = await prisma.commsMessage.findFirst({
    where: { conversationId, streamId: input.streamId, kind: 'inbound' },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { occurredAt: true },
  })
  const window = commsReplyWindow({
    provider, lastInboundAt: latest?.occurredAt ?? null, author: 'person', humanAgentTag: false, now: new Date(),
  })
  if (window.state !== 'open') {
    throw new CommsReplyFailure(409, 'REPLY_WINDOW_CLOSED', "Meta's reply window for this conversation has closed")
  }
  const authorize = authorizeReplier(prisma, actor, conversationId, endpoint.teamId, deps.uoaIdentityDirectory)
  if (!await authorize()) throw unavailable()
  const connection = await prisma.commsMetaPageConnection.findUnique({
    where: { id: connectionId }, select: { pageId: true },
  })
  const pageToken = connection
    ? await openCommsMetaPageToken(prisma, { connectionId }, { encryptionSecret: deps.encryptionSecret }) : null
  if (!connection || !pageToken) throw unavailable()
  try {
    await deps.meta.client.senderAction({
      pageId: connection.pageId,
      pageToken,
      customerId: link.stream.customerAddress,
      action: input.typing ? 'typing_on' : 'typing_off',
    })
  } catch (error) {
    if (!(error instanceof MetaGraphError)) throw error
    // A refused token is the channel's health, whichever call met it first.
    if (error.code === 'NEEDS_REAUTHORIZATION') {
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'provider_needs_reauthorization' })
      throw new CommsReplyFailure(422, 'CHANNEL_NEEDS_RECONNECTING', 'This channel must be reconnected')
    }
    throw new CommsReplyFailure(error.uncertain ? 502 : 422, error.code, error.message)
  }
  return { sent: true }
}
