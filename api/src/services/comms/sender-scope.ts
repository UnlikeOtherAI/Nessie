import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { loadCommsConversationAccess } from './access.js'
import { commsConversationWhere, resolveCommsConversationScope } from './conversation-query.js'

/** A sender is a team-scoped transport identity. An anchor is a doorway, never authority. */
export const loadCommsSenderScope = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, anchorId: string, identityId: string, endpointId?: string,
) => {
  const anchor = await loadCommsConversationAccess(prisma, actor, anchorId)
  const scope = await resolveCommsConversationScope(prisma, actor)
  if (!anchor || !scope || !anchor.conversation.streams.some(({ stream }) =>
    stream.identityId === identityId && stream.endpoint.provider === 'email')) return null
  const identity = await prisma.commsContactIdentity.findFirst({ where: {
    id: identityId, organizationId: scope.organizationId, teamId: { in: scope.teamIds }, provider: 'email',
  }, select: { id: true, senderKey: true } })
  if (!identity || endpointId && !scope.endpoints.some((endpoint) => endpoint.id === endpointId)) return null
  const where = { AND: [commsConversationWhere(scope, { ...(endpointId ? { endpointId } : {}) }),
    { streams: { some: { stream: { identityId } }, every: { stream: { identityId } } } }] }
  const oldest = await prisma.commsConversation.findFirst({ where,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
  if (!oldest) return null
  const owner = oldest.id === anchorId ? anchor : await loadCommsConversationAccess(prisma, actor, oldest.id)
  return owner ? { anchor: owner, identity, where } : null
}
