import { Prisma, type ExecutorT3ExecutionIssuer } from '@prisma/client'
import { matchesCapturedHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { T3ExecutionIssuerDescriptorSchema } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import { requireT3EnvironmentHuman } from './human.js'
import { t3EnvironmentOwnerWhere } from '../environments/directory.js'
import { executionRefused } from './native-execution-crypto.js'

/** Pairing alone and source-read consent never delegate execution-key management. */
export const requireT3ExecutionOwnerActor = (actor: AuthorizedActionContext): void => {
  const context = actor.actionContext
  if (actor.actor.actorType !== 'user' || context.agentId || context.agentCredentialId || context.machinePurpose
    || context.machineSourceId || context.taskId || context.toolId || context.ticketWorkId || context.siteAgentHost
    || context.internalEventDeliveryId || context.clientsServiceRequestId
    || !context.uoaIdentity?.assuranceCredentialId
    || context.effectiveUserId && context.effectiveUserId !== actor.actor.actorId) return executionRefused()
}

export const requireT3ExecutionOwner = async (
  tx: T3CredentialDb, actor: AuthorizedActionContext, executorId: string,
) => {
  requireT3ExecutionOwnerActor(actor)
  const human = await requireT3EnvironmentHuman(tx, actor)
  const executor = await tx.executor.findFirst({ where: {
    id: executorId, ...await t3EnvironmentOwnerWhere(tx, human),
  } })
  if (!executor || !executor.machinePublicKey) return executionRefused()
  return { human, executor }
}

/** Call after authority-family and executor locks. Enrollment never grants a new human identity. */
export const requireT3ExecutionIssuer = async (
  tx: T3CredentialDb, id: string, actor: AuthorizedActionContext, active = true,
): Promise<ExecutorT3ExecutionIssuer> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_execution_issuers WHERE id = ${id} FOR SHARE`)
  const row = await tx.executorT3ExecutionIssuer.findUnique({ where: { id } })
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()
    || !matchesCapturedHumanAuthority(row.humanAuthority, actor)
    || active && (!row.approvedAt || !row.localProofDigest)) return executionRefused()
  const human = await requireT3EnvironmentHuman(tx, actor)
  const executor = await tx.executor.findFirst({ where: { id: row.executorId,
    ...await t3EnvironmentOwnerWhere(tx, human) } })
  if (!executor || executor.authorizationRevision !== row.executorRevision
    || executor.activeConnectionEpoch !== row.connectionEpoch
    || row.organizationId !== human.tenant.organizationId || row.teamId !== human.tenant.teamId
    || row.userId !== human.actor.actorId) return executionRefused()
  T3ExecutionIssuerDescriptorSchema.parse(row.descriptor)
  return row
}
