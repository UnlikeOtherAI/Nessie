import type { PrismaClient } from '@prisma/client'
import {
  UNRESTRICTED_MESSAGES,
  type MessageBasisAdmission,
  type MessageThreadAdmission,
} from '@nessie/retrieval'
import {
  resolveDisclosureViewer,
  resolveGrantedScopeKeysForMessages,
  viewerSatisfiesBasis,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { messageThreadAdmissionWhere } from '@nessie/team-admin'

/**
 * Which messages with a disclosure basis a person's message search may find:
 * exactly the ones a thread read shows them in full (`listThreadMessages`,
 * `message-read-model.ts`), asked through the same decision and decided before
 * any candidate query, so one they may not read never takes a slot.
 *
 * The decision has the thread read's three steps, each the shared function:
 * 1. The reader's scopes, in the selected team, for the scopes the basis rows
 *    in reach are written in (`resolveDisclosureViewer` with `requiredScopes`).
 * 2. Containment: every scope on the message is one the reader holds
 *    (`viewerSatisfiesBasis` without grants). The scope set goes into the
 *    query, so this step runs in SQL on the generator's own rows. Each scope a
 *    reader holds is decided for that scope alone, so asking about every scope
 *    in reach admits nothing a single message's read would not.
 * 3. Grants: a message the reader's scopes do not cover is readable when a
 *    live disclosure grant lifts the rest (`resolveGrantedScopeKeysForMessages`,
 *    then `viewerSatisfiesBasis` with the granted keys). Only the messages a
 *    live grant could reach are asked, and their ids go into the query.
 *
 * A scope type the reader's resolution never yields is never held, so a
 * message carrying one is left out, as a thread read withholds it.
 */
export const personMessageBasisAdmission = async (
  prisma: PrismaClient,
  viewer: { organizationId: string; teamId: string; userId: string; sourceActor: AuthorizedActionContext },
  threads: MessageThreadAdmission,
): Promise<MessageBasisAdmission> => {
  if (threads.channelIds.length === 0) return UNRESTRICTED_MESSAGES
  const inReach = { deletedAt: null, role: { not: 'system' as const }, thread: messageThreadAdmissionWhere(threads) }
  const required = await prisma.messageBasisScope.groupBy({
    by: ['scopeType', 'scopeId'],
    where: { message: inReach },
  })
  // Nothing in reach carries a basis: nothing to decide.
  if (required.length === 0) return UNRESTRICTED_MESSAGES

  const reader = await resolveDisclosureViewer(prisma, viewer.organizationId, viewer.userId, {
    requiredScopes: required.map(({ scopeType, scopeId }) => ({ scopeType, scopeId })),
    teamId: viewer.teamId,
    sourceActor: viewer.sourceActor,
    uoaIdentity: viewer.sourceActor.actionContext.uoaIdentity,
  })
  if (reader.kind !== 'user') return UNRESTRICTED_MESSAGES
  const viewerChannelIds = reader.scopes.filter((scope) => scope.scopeType === 'channel').map((scope) => scope.scopeId)

  // The grants that could lift anything here: one shared with this person or a
  // room they are in, or a standing grant into a room in reach.
  const now = new Date()
  const live = { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }
  const [messageGrants, scopeGrants] = await Promise.all([
    prisma.disclosureGrant.findMany({
      where: { organizationId: viewer.organizationId, messageId: { not: null }, AND: [live, { OR: [
        { audienceKind: 'user', audienceId: viewer.userId },
        { audienceKind: 'channel', audienceId: { in: [...new Set([...viewerChannelIds, ...threads.channelIds])] } },
      ] }] },
      select: { messageId: true },
    }),
    prisma.scopeDisclosureGrant.findMany({
      where: { organizationId: viewer.organizationId, destinationChannelId: { in: [...threads.channelIds] }, ...live },
      select: { agentId: true, destinationChannelId: true },
    }),
  ])
  const grantedMessageIds = messageGrants.flatMap((grant) => grant.messageId ? [grant.messageId] : [])
  const reachable = [
    ...(grantedMessageIds.length > 0 ? [{ id: { in: grantedMessageIds } }] : []),
    ...scopeGrants.map((grant) => ({ agentId: grant.agentId, thread: { channelId: grant.destinationChannelId } })),
  ]
  const held = { kind: 'viewer' as const, heldScopes: reader.scopes }
  if (reachable.length === 0) return { ...held, liftedMessageIds: [] }

  const candidates = await prisma.message.findMany({
    where: { AND: [inReach, { basisScopes: { some: {} } }, { OR: reachable }] },
    select: {
      id: true, agentId: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      thread: { select: { channelId: true } },
    },
  })
  const withheld = candidates.filter((message) => !viewerSatisfiesBasis(message.basisScopes, reader))
  if (withheld.length === 0) return { ...held, liftedMessageIds: [] }
  const granted = await resolveGrantedScopeKeysForMessages(prisma, {
    channelId: withheld[0]!.thread.channelId,
    sourceActor: viewer.sourceActor,
    messages: withheld.map((message) => ({
      agentId: message.agentId,
      basis: message.basisScopes,
      disclosureSources: message.disclosureSources,
      messageId: message.id,
      destinationChannelId: message.thread.channelId,
    })),
    organizationId: viewer.organizationId,
    viewerChannelIds,
    viewerUserId: reader.userId,
  })
  return {
    ...held,
    liftedMessageIds: withheld
      .filter((message) => viewerSatisfiesBasis(message.basisScopes, reader, granted.get(message.id) ?? new Set()))
      .map((message) => message.id),
  }
}
