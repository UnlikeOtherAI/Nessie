import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, resolveLiveEntitlementDecision } from '@nessie/runtime'
import { channelInTeamWhere, selectedTeamIdOf, type TeamScope } from '@nessie/db'
import { TeamMembershipSnapshotError } from '@nessie/team-admin'

type Participant = { userId: string; organizationId: string; teamId: string; actorContext?: AuthorizedActionContext }

export const isCurrentTeamParticipant = async (prisma: PrismaClient, input: Participant) => {
  const actor = input.actorContext
  if (actor && (actor.actor.actorType !== 'user' || actor.actor.actorId !== input.userId
    || actor.tenant.organizationId !== input.organizationId || selectedTeamIdOf(actor.tenant) !== input.teamId)) {
    return false
  }
  const authority = actor?.actionContext.uoaIdentity
    ? await consumeActorHumanAuthority(prisma, actor)
    : await resolveLiveEntitlementDecision(prisma, input)
  if (authority.status === 'unavailable' || authority.status === 'expired') {
    throw new TeamMembershipSnapshotError('unavailable')
  }
  if (authority.status !== 'allowed') return false
  if (authority.entitlements.kind === 'uoa') return authority.entitlements.teamIds.includes(input.teamId)
  return Boolean(await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: input.teamId, userId: input.userId } }, select: { id: true },
  }))
}

// Order participation writes with visibility changes, archiving, and other requests.
// `teamId` may be a project guest's reach, which finds only a room of their projects.
export const lockParticipationChannel = async (tx: Prisma.TransactionClient,
  input: { channelId: string; organizationId: string; teamId: TeamScope }, visibility: 'public' | 'protected') => {
  await tx.$queryRaw`SELECT id FROM channels WHERE id = ${input.channelId}::uuid
    AND organization_id = ${input.organizationId}::uuid FOR UPDATE`
  return tx.channel.findFirst({ where: { id: input.channelId, organizationId: input.organizationId,
    AND: [channelInTeamWhere(input.teamId)], type: 'standard', systemChannelType: null,
    dashboardId: null, deletedAt: null, archivedAt: null, visibility }, select: { id: true } })
}
