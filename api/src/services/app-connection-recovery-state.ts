import type { Prisma, PrismaClient } from '@prisma/client'
import { loadAgentDirectRoom, triggerReportsIntoThreadWhere } from '@nessie/team-admin/agent-source-conversation'
import { channelInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { canStartOAuthForInstance, mcpRoleFromRoles, resolveCredentialRef } from '@nessie/mcp-manage'
import { extractTriggerLaunchOrigin, isJsonRecord, consumeActorHumanAuthority, resolveLiveEntitlementDecision,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * The routines a reconnect card in this thread restarts
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1). In this
 * person's DM with an agent: every routine of theirs with that agent in that
 * room, whichever conversation it reports to, so a move cannot strand it.
 * Elsewhere: the routines that report into this thread.
 */
const recoveryPlaceWhere = async (prisma: PrismaClient, input: { threadId: string; userId: string }):
  Promise<Prisma.AgentTriggerWhereInput> => {
  const thread = await prisma.thread.findUnique({ where: { id: input.threadId }, select: { channelId: true } })
  const room = thread ? await loadAgentDirectRoom(prisma, thread.channelId) : null
  if (room && room.personUserId === input.userId) return { targetChannelId: room.channelId, agentId: room.agentId }
  return { OR: [triggerReportsIntoThreadWhere(input.threadId),
    { targetThreadId: null, runs: { some: { threadId: input.threadId } } }] }
}

/** The exact routines this person may recover; unrelated failures and operator pauses are excluded. */
export const loadRecoverableAppDependencies = async (prisma: PrismaClient, input: {
  instanceId: string; credentialRef: string; organizationId: string; userId: string; threadId: string; teamId: string
}) => {
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: { instanceId: input.instanceId, credentialRef: input.credentialRef, pausedHealthRevision: { not: null },
      trigger: { AND: [await recoveryPlaceWhere(prisma, input)],
        status: 'needs_reauthorization', healthReason: 'connector_credential_rejected',
        agent: { organizationId: input.organizationId },
        targetChannel: { organizationId: input.organizationId, ...channelInTeamWhere(input.teamId, input.userId),
          members: { some: { userId: input.userId } } } } },
    include: { trigger: true },
  })
  return dependencies.filter(({ trigger, pausedHealthRevision }) =>
    trigger.healthRevision === pausedHealthRevision
    && extractTriggerLaunchOrigin(isJsonRecord(trigger.config) ? trigger.config : null)?.userId === input.userId)
}

export const getAppConnectionRecoveryState = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  request: { mcpInstanceId: string | null; recoveryCredentialRef: string | null;
    recoveryResumedAt: Date | null; status: string; threadId: string },
  entitlementDeps?: ResolveLiveEntitlementsDeps,
) => {
  if (!request.mcpInstanceId || !request.recoveryCredentialRef) return null
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return null
  // Sweeps read a saved actor context, so its role snapshot is never authority.
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  const live = organization?.externalOrgId ? await consumeActorHumanAuthority(prisma, actor)
    : await resolveLiveEntitlementDecision(prisma, {
    organizationId, userId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, entitlementDeps)
  if (live.status !== 'allowed') return null
  if (live.entitlements.kind === 'uoa' && !live.entitlements.teamIds.includes(teamId)) return null
  const liveRole = live.entitlements.kind === 'uoa' ? mcpRoleFromRoles([live.entitlements.organizationRole]) : undefined
  const thread = await prisma.thread.findFirst({ where: { id: request.threadId,
    channel: { organizationId, deletedAt: null, ...channelInTeamWhere(teamId, userId) } }, select: { id: true } })
  if (!thread) return null
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id: request.mcpInstanceId, organizationId },
  })
  if (!instance || !await canStartOAuthForInstance(prisma,
    organizationId, userId, instance, teamId, liveRole, actor)) return null
  const currentRef = await resolveCredentialRef(prisma, instance.id, { userId, organizationId, teamId,
    expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId } })
  const failure = await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef: { instanceId: instance.id, credentialRef: request.recoveryCredentialRef } },
  })
  if (!failure) return null
  const currentFailure = currentRef ? await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef: { instanceId: instance.id, credentialRef: currentRef } },
  }) : failure
  const dependencies = await loadRecoverableAppDependencies(prisma, {
    organizationId, userId, teamId, instanceId: instance.id,
    credentialRef: request.recoveryCredentialRef, threadId: request.threadId,
  })
  return {
    recovered: Boolean(currentRef && currentRef !== request.recoveryCredentialRef
      && request.status !== 'needs_secret' && !currentFailure && instance.lifecycleState === 'active'),
    recovery: { failedAt: failure.failedAt.toISOString(), pausedRoutineCount: dependencies.length,
      resumedAt: request.recoveryResumedAt?.toISOString() ?? null },
  }
}
