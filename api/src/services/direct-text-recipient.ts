import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { actorHumanAssuranceResolver } from '@nessie/runtime'
import { personDmKey, type AuthorizedActionContext } from '@nessie/schemas'
import { listLiveTeamPeople } from '@nessie/team-admin'

/** Recheck the exact DM and its live participants at the write, including retries. */
export async function canSendDirectText(prisma: PrismaClient, actor: AuthorizedActionContext,
  threadId: string, recipientId: string) {
  const senderId = actor.actor.actorId
  if (actor.actor.actorType !== 'user' || senderId === recipientId) return false
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const pair = [senderId, recipientId] as const
  const destination = await prisma.thread.findFirst({
    where: { id: threadId, agentId: null, channel: {
      organizationId, type: 'dm', visibility: 'private', deletedAt: null, systemChannelType: null,
      dmKey: personDmKey({ organizationId, teamId, userIds: pair }), agentBindings: { none: {} },
      members: { every: { userId: { in: [...pair] } } },
      AND: pair.map(userId => ({ members: { some: { userId } } })),
    } },
    select: { id: true },
  })
  if (!destination) return false
  const people = await listLiveTeamPeople(prisma, {
    organizationId, teamId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, { assuranceResolver: actorHumanAssuranceResolver(actor) })
  return pair.every(id => people.some(person => person.userId === id))
}
