import type { Prisma, PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, channelInTeamWhere } from '@nessie/db'
import { AgentAccessUnavailableError, consumeActorHumanAuthority, prepareDerivedActorHumanAuthority } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { buildAgentVisibilityWhere, buildDisclosureReadableThreadWhere } from '@nessie/team-admin'
import { createChannelViewerAccess } from './channel-viewer-access.js'

export type RunReader = {
  organizationId: string
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
}

/** Lists and lifecycle controls consume the original request's live human admission. */
export const prepareRunReaderWhere = async (
  prisma: PrismaClient, reader: RunReader,
): Promise<Prisma.RunWhereInput | null> => {
  const organization = await prisma.organization.findUnique({ where: { id: reader.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return null
  let sourceActor = reader.sourceActor
  let uoaMembershipVerified = false
  let includeAllOrgChannels = false
  if (organization.externalOrgId) {
    const human = sourceActor?.actionContext.effectiveUserId
      ?? (sourceActor?.actor.actorType === 'user' ? sourceActor.actor.actorId : undefined)
    if (!sourceActor || human !== reader.userId || sourceActor.tenant.organizationId !== reader.organizationId
      || (sourceActor.tenant.teamId ?? sourceActor.actionContext.teamId) !== reader.teamId) return null
    let current = await consumeActorHumanAuthority(prisma, sourceActor)
    if (current.status === 'expired') {
      const prepared = await prepareDerivedActorHumanAuthority(sourceActor, sourceActor)
      sourceActor = prepared.actorContext
      current = sourceActor ? await consumeActorHumanAuthority(prisma, sourceActor) : prepared.decision
    }
    if (current.status === 'unavailable' || current.status === 'expired') throw new AgentAccessUnavailableError()
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || current.entitlements.userId !== reader.userId
      || !current.entitlements.teamIds.includes(reader.teamId)) return null
    uoaMembershipVerified = true
    includeAllOrgChannels = isAdminRole(current.entitlements.organizationRole)
  }
  const visibility = { ...reader, sourceActor, uoaMembershipVerified, includeAllOrgChannels,
    uoaIdentity: sourceActor?.actionContext.uoaIdentity }
  // Resource-owned conversations use their existing live readers. Resolve their
  // audience before the run query's limit, never filter a truncated page.
  const integrated = await prisma.channel.findMany({
    where: { organizationId: reader.organizationId, deletedAt: null, AND: [channelInTeamWhere(reader.teamId)],
      OR: [{ dashboardId: { not: null } }, { systemChannelType: 'client_channel' }] },
    select: { id: true },
  })
  const viewer = createChannelViewerAccess(prisma)
  const visibleIntegrated: string[] = []
  for (const channel of integrated) {
    if (await viewer.getVisibleChannel(reader.userId, reader.organizationId, channel.id, reader.teamId, sourceActor)) {
      visibleIntegrated.push(channel.id)
    }
  }
  return {
    agent: { AND: [agentWorkingInTeamWhere(reader.teamId), buildAgentVisibilityWhere(visibility)] },
    thread: { OR: [buildDisclosureReadableThreadWhere(visibility), { channelId: { in: visibleIntegrated } }] },
  }
}
