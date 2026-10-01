import type { PrismaClient } from '@prisma/client'
import { canStartOAuthForInstance, resolveCredentialRef } from '@nessie/mcp-manage'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, freshTeamAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** Only this person's failed byte epoch and the routines targeting this exact conversation. */
export const loadRecoverableAppDependencies = async (prisma: PrismaClient, input: {
  instanceId: string; credentialRef: string; credentialEpoch: string; credentialMintId: string
  organizationId: string; userId: string; threadId: string
}) => {
  const { scope } = await freshTeamAuthority()
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== input.userId || scope.organizationId !== input.organizationId) return []
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: {
      instanceId: input.instanceId, credentialRef: input.credentialRef, credentialEpoch: input.credentialEpoch,
      credentialMintId: input.credentialMintId, organizationId: scope.organizationId, teamId: scope.teamId,
      effectiveUserId: input.userId, pausedHealthRevision: { not: null },
      trigger: {
        targetThreadId: input.threadId, status: 'needs_reauthorization', healthReason: 'connector_credential_rejected',
        agent: { organizationId: scope.organizationId, teamId: scope.teamId },
        targetChannel: { members: { some: { userId: input.userId } } },
      },
    },
    select: { id: true, pausedHealthRevision: true, trigger: { select: { id: true, healthRevision: true } } },
  })
  await freshTeamAuthority()
  return dependencies.filter(({ trigger, pausedHealthRevision }) => trigger.healthRevision === pausedHealthRevision)
}

export const getAppConnectionRecoveryState = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  request: {
    mcpInstanceId: string | null; recoveryCredentialRef: string | null; recoveryCredentialEpoch: string | null
    recoveryUseReceiptId: string | null; recoveryResumedAt: Date | null; status: string; threadId: string
  },
) => {
  if (!request.mcpInstanceId || !request.recoveryCredentialRef
    || !request.recoveryUseReceiptId || !request.recoveryCredentialEpoch) return null
  const original = await freshTeamAuthority()
  const { scope } = original
  const organizationId = actor.tenant.organizationId, userId = actor.actor.actorId
  if (actor.actor.actorType !== 'user' || scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.organizationId !== organizationId || scope.teamId !== actor.tenant.teamId
    || scope.principalId !== userId) return null
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id: request.mcpInstanceId, organizationId, teamId: scope.teamId },
  })
  if (!instance || !await canStartOAuthForInstance(prisma, organizationId, userId, instance)) return null
  const failure = await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef_credentialEpoch: {
      instanceId: instance.id, credentialRef: request.recoveryCredentialRef,
      credentialEpoch: request.recoveryCredentialEpoch,
    } },
    select: { credentialMintId: true, failedAt: true, effectiveUserId: true },
  })
  if (!failure?.credentialMintId || failure.effectiveUserId !== userId) return null
  const dependencies = await loadRecoverableAppDependencies(prisma, {
    organizationId, userId, instanceId: instance.id, credentialRef: request.recoveryCredentialRef,
    credentialEpoch: request.recoveryCredentialEpoch, credentialMintId: failure.credentialMintId,
    threadId: request.threadId,
  })
  const currentRef = await resolveCredentialRef(prisma, instance.id, { userId, organizationId })
  const receipt = currentRef ? await captureOriginalMcpCredentialUse({
    instanceId: instance.id, credentialRef: currentRef,
  }) : null
  const selected = receipt ? await assertOriginalMcpCredentialUse(receipt) : null
  const currentFailure = selected ? await prisma.mcpCredentialFailure.findUnique({
    where: { instanceId_credentialRef_credentialEpoch: {
      instanceId: selected.instanceId, credentialRef: selected.credentialRef, credentialEpoch: selected.credentialEpoch,
    } }, select: { id: true },
  }) : failure
  if (receipt) await assertOriginalMcpCredentialUse(receipt)
  await freshTeamAuthority()
  return {
    recovered: Boolean(selected && selected.credentialEpoch !== request.recoveryCredentialEpoch
      && request.status !== 'needs_secret' && !currentFailure && instance.lifecycleState === 'active'),
    recovery: { failedAt: failure.failedAt.toISOString(), pausedRoutineCount: dependencies.length,
      resumedAt: request.recoveryResumedAt?.toISOString() ?? null },
  }
}
