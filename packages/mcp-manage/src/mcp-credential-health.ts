import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { McpAuthError } from '@nessie/mcp-client'
import { recordTriggerHealthFailureInTransaction } from '@nessie/team-admin'
import { resolveCredentialRef } from './mcp-credentials.js'

export const CONNECTOR_CREDENTIAL_REJECTED = 'connector_credential_rejected'

/** A 403 may deny one operation; provider prose and tool-content errors are not revocation proof. */
export const isRejectedMcpCredential = (error: unknown): boolean =>
  error instanceof McpAuthError && error.statusCode === 401

export type CredentialUse = { instanceId: string; credentialRef: string }
const lockCredential = (tx: Prisma.TransactionClient, use: CredentialUse) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-health:${use.instanceId}:${use.credentialRef}`}, 0))`

/** Register an actual call, not every capability in a model's catalogue. */
export const recordTriggerMcpDependency = async (
  prisma: PrismaClient,
  use: CredentialUse & { triggerId: string | null },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await lockCredential(tx, use)
  if (use.triggerId) {
    await tx.agentTriggerMcpDependency.upsert({
      where: { triggerId_instanceId: { triggerId: use.triggerId, instanceId: use.instanceId } },
      create: { triggerId: use.triggerId, instanceId: use.instanceId, credentialRef: use.credentialRef },
      update: { credentialRef: use.credentialRef },
    })
  }
  const failure = await tx.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: {
      scopeKind: OPERATION_RECEIPT_SCOPE.MCP_CREDENTIAL_FAILURE,
      scopeId: use.instanceId,
      operationKey: use.credentialRef,
    } },
  })
  return !failure
})

/** Stop only active routines using exactly the rejected credential. One transition owns its alert. */
export const recordMcpCredentialFailure = async (
  prisma: PrismaClient,
  use: CredentialUse,
) => prisma.$transaction(async (tx) => {
  await lockCredential(tx, use)
  const key = {
    scopeKind: OPERATION_RECEIPT_SCOPE.MCP_CREDENTIAL_FAILURE,
    scopeId: use.instanceId,
    operationKey: use.credentialRef,
  }
  const failureRow = await tx.operationReceipt.upsert({
    where: { scopeKind_scopeId_operationKey: key }, create: key, update: {},
  })
  const failure = { instanceId: use.instanceId, credentialRef: use.credentialRef, failedAt: failureRow.createdAt }
  const dependencies = await tx.agentTriggerMcpDependency.findMany({
    where: { ...use, trigger: { enabled: true, status: 'active' } },
    include: { trigger: true },
  })
  for (const dependency of dependencies) {
    const transition = await recordTriggerHealthFailureInTransaction(tx, {
      triggerId: dependency.triggerId, onlyActive: true,
      error: { isReauthorizable: true, reason: CONNECTOR_CREDENTIAL_REJECTED,
        message: 'A connected app rejected its sign-in. Reconnect it, then explicitly resume this routine.' },
    })
    if (transition) {
      await tx.agentTriggerMcpDependency.update({
        where: { triggerId_instanceId: { triggerId: dependency.triggerId, instanceId: use.instanceId } },
        data: { pausedHealthRevision: transition.healthRevision },
      })
    }
  }
  return failure
})

/** Recovery cannot restart work while any of its other selected credentials is still rejected. */
export const areTriggerMcpCredentialsRecovered = async (
  prisma: PrismaClient,
  input: { triggerId: string; userId: string; organizationId: string },
): Promise<boolean> => {
  const dependencies = await prisma.agentTriggerMcpDependency.findMany({
    where: { triggerId: input.triggerId }, include: { instance: true, trigger: { select: { agentId: true } } },
  })
  for (const dependency of dependencies) {
    const instance = dependency.instance
    const ref = await resolveCredentialRef(prisma, instance.id, { userId: input.userId,
      agentId: dependency.trigger.agentId, organizationId: input.organizationId, channelId: instance.scopeType === 'channel' ? instance.scopeId : undefined,
      teamId: instance.scopeType === 'team' ? instance.scopeId : undefined,
      projectId: instance.scopeType === 'project' ? instance.scopeId : undefined })
    if (!ref || dependency.pausedHealthRevision !== null && ref === dependency.credentialRef) return false
    if (await prisma.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.MCP_CREDENTIAL_FAILURE,
        scopeId: instance.id,
        operationKey: ref,
      } },
    })) return false
  }
  return true
}
