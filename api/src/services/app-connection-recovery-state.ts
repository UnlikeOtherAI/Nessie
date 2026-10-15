import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { canStartOAuthForInstance, mcpRoleFromRoles, resolveCredentialRef } from '@nessie/mcp-manage'
import { extractTriggerLaunchOrigin, isJsonRecord } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** The exact routines this person may recover; unrelated failures and operator pauses are excluded. */
export const loadRecoverableAppDependencies = async (prisma: PrismaClient, input: {
  instanceId: string; credentialRef: string; organizationId: string; userId: string; threadId: string
}) => {
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: { instanceId: input.instanceId, credentialRef: input.credentialRef, pausedHealthRevision: { not: null },
      trigger: { OR: [{ targetThreadId: input.threadId },
        { targetThreadId: null, runs: { some: { threadId: input.threadId } } }],
        status: 'needs_reauthorization', healthReason: 'connector_credential_rejected',
        agent: { organizationId: input.organizationId },
        targetChannel: { members: { some: { userId: input.userId } } } } },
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
) => {
  if (!request.mcpInstanceId || !request.recoveryCredentialRef) return null
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id: request.mcpInstanceId, organizationId },
  })
  if (!instance || !await canStartOAuthForInstance(prisma, organizationId, userId, instance,
    selectedTeamIdOf(actor.tenant), mcpRoleFromRoles(actor.actor.roles))) return null
  const currentRef = await resolveCredentialRef(prisma, instance.id, { userId, organizationId })
  const failure = await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef: { instanceId: instance.id, credentialRef: request.recoveryCredentialRef } },
  })
  if (!failure) return null
  const currentFailure = currentRef ? await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef: { instanceId: instance.id, credentialRef: currentRef } },
  }) : failure
  const dependencies = await loadRecoverableAppDependencies(prisma, {
    organizationId, userId, instanceId: instance.id,
    credentialRef: request.recoveryCredentialRef, threadId: request.threadId,
  })
  return {
    recovered: Boolean(currentRef && currentRef !== request.recoveryCredentialRef
      && request.status !== 'needs_secret' && !currentFailure && instance.lifecycleState === 'active'),
    recovery: { failedAt: failure.failedAt.toISOString(), pausedRoutineCount: dependencies.length,
      resumedAt: request.recoveryResumedAt?.toISOString() ?? null },
  }
}
