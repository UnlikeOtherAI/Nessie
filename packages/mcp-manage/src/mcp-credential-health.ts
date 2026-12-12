import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, parseAgentTriggerMcpDependencies } from '@nessie/db'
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
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${use.triggerId}::uuid FOR UPDATE`
    const row = await tx.agentTrigger.findUnique({
      where: { id: use.triggerId },
      select: { mcpDependencies: true },
    })
    if (row) {
      const existing = parseAgentTriggerMcpDependencies(row.mcpDependencies)
      const idx = existing.findIndex((entry) => entry.instanceId === use.instanceId)
      const next = idx >= 0
        ? existing.map((entry, i) => i === idx ? { ...entry, credentialRef: use.credentialRef } : entry)
        : [...existing, { instanceId: use.instanceId, credentialRef: use.credentialRef, pausedHealthRevision: null }]
      await tx.agentTrigger.update({
        where: { id: use.triggerId },
        data: {
          mcpDependencies: next as unknown as Prisma.InputJsonValue,
          mcpDependencyInstanceIds: [...new Set(next.map((entry) => entry.instanceId))],
        },
      })
    }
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
  const candidateTriggers = await tx.agentTrigger.findMany({
    where: {
      mcpDependencyInstanceIds: { has: use.instanceId },
      enabled: true,
      status: 'active',
    },
  })
  const matchingTriggers = candidateTriggers.filter((trigger) =>
    parseAgentTriggerMcpDependencies(trigger.mcpDependencies).some((entry) =>
      entry.instanceId === use.instanceId && entry.credentialRef === use.credentialRef,
    ))
  for (const trigger of matchingTriggers) {
    const transition = await recordTriggerHealthFailureInTransaction(tx, {
      triggerId: trigger.id, onlyActive: true,
      error: { isReauthorizable: true, reason: CONNECTOR_CREDENTIAL_REJECTED,
        message: 'A connected app rejected its sign-in. Reconnect it, then explicitly resume this routine.' },
    })
    if (transition) {
      const next = parseAgentTriggerMcpDependencies(trigger.mcpDependencies).map((entry) =>
        entry.instanceId === use.instanceId ? { ...entry, pausedHealthRevision: transition.healthRevision } : entry,
      )
      await tx.agentTrigger.update({
        where: { id: trigger.id },
        data: { mcpDependencies: next as unknown as Prisma.InputJsonValue },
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
  const trigger = await prisma.agentTrigger.findUnique({
    where: { id: input.triggerId },
    select: { agentId: true, mcpDependencies: true },
  })
  const dependencies = parseAgentTriggerMcpDependencies(trigger?.mcpDependencies)
  if (!trigger || dependencies.length === 0) return true
  const instances = await prisma.mcpServerInstance.findMany({
    where: { id: { in: dependencies.map((dep) => dep.instanceId) } },
  })
  const instanceById = new Map(instances.map((inst) => [inst.id, inst]))
  for (const dependency of dependencies) {
    const instance = instanceById.get(dependency.instanceId)
    if (!instance) continue
    const ref = await resolveCredentialRef(prisma, instance.id, { userId: input.userId,
      agentId: trigger.agentId, organizationId: input.organizationId, channelId: instance.scopeType === 'channel' ? instance.scopeId : undefined,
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
