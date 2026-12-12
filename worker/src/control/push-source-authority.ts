import { Prisma, type PrismaClient } from '@prisma/client'
import { isTriggerVisibleTo, projectOwningTeamId, resolveChannelOwningTeamId, triggerVisibilityOf } from '@nessie/db'

export type PushAuthorityTarget =
  | { kind: 'comms'; endpointId: string }
  | { kind: 'workflow'; installationId: string }
  | { kind: 'trigger'; triggerId: string; healthRevision: number; visibilityRevision: string | null }
  | { kind: 'budget'; scopeType: string; scopeId: string }
  | { kind: 'executor_session'; executorId: string; teamId: string }
  | { kind: 'supervisor_concern'; concernId: string; teamId: string }

type Source = { teamId: string | null; allowed: boolean; requiresAdmin: boolean }

/** Product routing and grants only. Human membership is proved independently by
 * the receiving endpoint; none of these rows supplies an identity or profile.
 */
export const readPushSource = async (
  prisma: PrismaClient, organizationId: string, userId: string, target: PushAuthorityTarget,
): Promise<Source | null> => {
  if (target.kind === 'comms') {
    const endpoint = await prisma.commsEndpoint.findFirst({ where: { id: target.endpointId, organizationId },
      select: { teamId: true, monitorUserId: true, grants: { where: { userId }, select: { role: true } } } })
    return endpoint ? { teamId: endpoint.teamId, requiresAdmin: false,
      allowed: endpoint.grants.some(grant => grant.role === 'manager')
        || endpoint.monitorUserId === userId && endpoint.grants.length > 0 } : null
  }
  if (target.kind === 'executor_session') {
    // A coding session acts as its computer's pairing owner and rings nobody
    // else; the team is the one the alert was written in, still checked
    // against the receiving endpoint's own selected team.
    const executor = await prisma.executor.findFirst({
      where: { id: target.executorId, organizationId, removedAt: null, scopeKind: 'private',
        status: { not: 'revoked' } },
      select: { pairingOwnerUserId: true },
    })
    return executor ? { teamId: target.teamId, requiresAdmin: false,
      allowed: executor.pairingOwnerUserId === userId } : null
  }
  if (target.kind === 'supervisor_concern') {
    // Rings only an admin of the concern's own team; the receiving endpoint's
    // live authority must prove both (`requiresAdmin`).
    const concern = await prisma.supervisorConcern.findFirst({
      where: { id: target.concernId, organizationId, teamId: target.teamId, alerts: { some: { userId } } },
      select: { teamId: true },
    })
    return concern ? { teamId: concern.teamId, requiresAdmin: true, allowed: true } : null
  }
  if (target.kind === 'workflow') {
    const installation = await prisma.workflowInstallation.findFirst({
      where: { id: target.installationId, organizationId },
      select: { teamId: true, channelId: true, projectId: true, createdByActorId: true, createdByActorType: true } })
    if (!installation) return null
    const teamId = installation.teamId ?? (installation.channelId
      ? await resolveChannelOwningTeamId(prisma, { organizationId, channelId: installation.channelId })
      : installation.projectId ? await projectOwningTeamId(prisma, installation.projectId) : null)
    const creator = installation.createdByActorType === 'user' && installation.createdByActorId === userId
    const manager = installation.channelId ? await prisma.channelMember.findFirst({
      where: { channelId: installation.channelId, userId, role: 'owner' }, select: { id: true },
    }) : null
    return { teamId, allowed: Boolean(creator || manager), requiresAdmin: false }
  }
  if (target.kind === 'trigger') {
    const trigger = await prisma.agentTrigger.findUnique({ where: {
      id: target.triggerId, healthRevision: target.healthRevision,
      status: { in: ['error', 'needs_reauthorization'] },
      config: { path: ['visibilityRevision'], equals: target.visibilityRevision ?? Prisma.AnyNull },
    }, select: {
      agent: { select: { organizationId: true, teamId: true, visibility: true, ownerUserId: true } },
      agentId: true, config: true, type: true,
      targetChannel: { select: { id: true, organizationId: true } },
      workflowInstallation: { select: { organizationId: true, teamId: true } },
    } })
    const sourceOrg = trigger?.agent?.organizationId ?? trigger?.targetChannel?.organizationId
      ?? trigger?.workflowInstallation?.organizationId
    if (!trigger || sourceOrg !== organizationId) return null
    const teamId = trigger.agent?.teamId ?? trigger.workflowInstallation?.teamId ?? (trigger.targetChannel
      ? await resolveChannelOwningTeamId(prisma, { organizationId, channelId: trigger.targetChannel.id }) : null)
    const privateAgent = trigger.agent?.visibility === 'private'
    return { teamId, allowed: isTriggerVisibleTo(trigger, userId)
      && (!privateAgent || trigger.agent?.ownerUserId === userId),
    requiresAdmin: !privateAgent && triggerVisibilityOf(trigger) === 'team' }
  }
  if (target.scopeType === 'organization') {
    return target.scopeId === organizationId ? { teamId: null, allowed: true, requiresAdmin: true } : null
  }
  if (target.scopeType === 'team') {
    const team = await prisma.team.findFirst({ where: { id: target.scopeId, project: { organizationId } },
      select: { id: true } })
    return team ? { teamId: team.id, allowed: true, requiresAdmin: true } : null
  }
  if (target.scopeType === 'project') {
    const project = await prisma.project.findFirst({ where: { id: target.scopeId, organizationId, deletedAt: null },
      select: { id: true } })
    return project ? { teamId: await projectOwningTeamId(prisma, project.id),
      allowed: true, requiresAdmin: true } : null
  }
  return null
}

/** Candidate references for a bound organization; delivery must still admit
 * each exact endpoint. This never materializes a local membership roster.
 */
export const pushEndpointCandidateIds = async (
  prisma: Pick<PrismaClient, 'deviceToken' | 'webPushSubscription'>, organizationId: string,
): Promise<string[]> => {
  const [native, web] = await Promise.all([
    prisma.deviceToken.findMany({ where: { organizationId, inactiveAt: null }, select: { userId: true } }),
    prisma.webPushSubscription.findMany({ where: { organizationId, inactiveAt: null }, select: { userId: true } }),
  ])
  return [...new Set([...native, ...web].map(endpoint => endpoint.userId))]
}
