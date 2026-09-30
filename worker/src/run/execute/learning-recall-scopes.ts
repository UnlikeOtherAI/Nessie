import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { rememberActorIdentity } from '@nessie/memory'
import type { Cohort } from '@remember-ninja/learning'

/** Read cutovers are checked independently; private capture never becomes a shared writer. */
export const resolveLearningRecallScopes = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; agentId: string; threadId: string },
): Promise<Cohort['scope'][]> => {
  const { actor, userId, teamId } = rememberActorIdentity(input.actorContext)
  const thread = await prisma.thread.findFirst({ where: { id: input.threadId,
    channel: { organizationId: actor.tenant.organizationId } },
  select: { channel: { select: { teamId: true, visibility: true, members: { select: { userId: true } } } } } })
  if (!thread) return []
  const personalDestination = thread.channel.visibility === 'private' && thread.channel.members.length > 0
    && thread.channel.members.every(member => member.userId === userId)
  const configs = await prisma.learningCohort.findMany({ where: { organizationId: actor.tenant.organizationId,
    agentId: input.agentId, OR: [{ scope: 'personal', userId, teamId: null },
      { scope: 'shared', userId: null, teamId }] } })
  const personal = configs.find(config => config.scope === 'personal')?.mode === 'remember'
  const shared = configs.find(config => config.scope === 'shared')?.mode === 'remember'
  if (personalDestination) return personal ? ['personal', ...(shared ? ['shared' as const] : [])] : []
  return shared && thread.channel.teamId === teamId ? ['shared'] : []
}
