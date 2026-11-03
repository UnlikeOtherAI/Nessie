import type { Prisma, PrismaClient } from '@prisma/client'
import {
  isAgentAccessibleToActor, liveEntitlementsMatchReader, resolveAgentReadEntitlements, type LiveEntitlements,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'

/** Conversation callers carry viewer fields; resolve their live role before the shared agent predicate. */
export const canReadOrdinaryConversationAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { agentId: string; organizationId: string; teamId: string; userId: string;
    sourceActor?: AuthorizedActionContext; liveEntitlements?: LiveEntitlements; uoaIdentity?: UoaSessionIdentity },
): Promise<boolean> => {
  const entitlements = input.liveEntitlements ?? await resolveAgentReadEntitlements(prisma, input)
  if (!liveEntitlementsMatchReader(entitlements, input.organizationId, input.userId, input.teamId)) return false
  const membership = entitlements.kind === 'local' ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true, deactivatedAt: true },
  }) : null
  if (entitlements.kind === 'local' && (!membership || membership.deactivatedAt)) return false
  const context = AuthorizedActionContextSchema.safeParse({
    actor: { actorId: input.userId, actorType: 'user',
      roles: [entitlements.kind === 'uoa' ? entitlements.organizationRole : membership!.role] },
    tenant: { organizationId: input.organizationId, teamId: input.teamId },
    actionContext: { requestId: 'conversation-history-read', uoaIdentity: input.uoaIdentity },
  })
  if (!context.success) return false
  // With verified entitlements this shared predicate performs only the agent query,
  // which is also supported by Prisma's transaction client.
  return isAgentAccessibleToActor(prisma as PrismaClient, context.data, input.agentId, entitlements)
}
