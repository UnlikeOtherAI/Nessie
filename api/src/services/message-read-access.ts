import type { PrismaClient } from '@prisma/client'
import {
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
  type DisclosureViewer,
} from '@nessie/runtime'

export type DisclosureMessage = {
  agentId: string | null
  basisScopes: Array<{ scopeId: string; scopeType: string }>
  disclosureSources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
  id: string
}

/** One grant resolution for the whole projection, including mixed destinations. */
export const evaluateMessagesReadAccess = async (
  prisma: PrismaClient,
  input: {
    messages: readonly { channelId: string; message: DisclosureMessage }[]
    organizationId: string
    viewer: DisclosureViewer
  },
): Promise<Map<string, MessageReadAccess>> => {
  const restricted = input.messages.filter(({ message }) =>
    !viewerSatisfiesBasis(message.basisScopes, input.viewer))
  const grants = input.viewer.kind === 'user' && restricted.length > 0
    ? await resolveGrantedScopeKeysForMessages(prisma, {
      channelId: restricted[0]!.channelId,
      messages: restricted.map(({ channelId, message }) => ({
        agentId: message.agentId, basis: message.basisScopes,
        disclosureSources: message.disclosureSources, destinationChannelId: channelId, messageId: message.id,
      })),
      organizationId: input.organizationId,
      viewerChannelIds: input.viewer.scopes.filter((scope) => scope.scopeType === 'channel')
        .map((scope) => scope.scopeId),
      viewerUserId: input.viewer.userId,
    }) : new Map<string, Set<string>>()
  return new Map(input.messages.map(({ message }) => [message.id, {
    readable: viewerSatisfiesBasis(message.basisScopes, input.viewer, grants.get(message.id)),
    readableWithoutGrant: viewerSatisfiesBasis(message.basisScopes, input.viewer),
  }]))
}

export type MessageReadAccess = {
  readable: boolean
  readableWithoutGrant: boolean
}

/**
 * The one disclosure decision for compact message projections. A caller who
 * reaches a message by a grant may read it, but may not pass it on as their
 * own source material.
 */
export const evaluateMessageReadAccess = async (
  prisma: PrismaClient,
  input: {
    channelId: string
    message: DisclosureMessage
    organizationId: string
    viewer: DisclosureViewer
  },
): Promise<MessageReadAccess> => {
  const decisions = await evaluateMessagesReadAccess(prisma, {
    messages: [{ channelId: input.channelId, message: input.message }],
    organizationId: input.organizationId, viewer: input.viewer,
  })
  return decisions.get(input.message.id)!
}
