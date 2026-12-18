import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentInSelectedTeamWhere, writeAuditEntryInTransaction, teamViewerOf } from '@nessie/db'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { lockExecutorMutation, requireManagedExecutor } from './executor-access-mutations.js'
import { setExecutorAgentAccessInTransaction } from './executor-agent-access.js'
import { listLiveExecutorLeaseRefs } from './executor-conversation-lease.js'

/** The explicit Add/Remove button authorizes the change; there is no review continuation. */
export const setExecutorAgentAccess = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { executorId: string; agentId: string; state: 'allowed' | 'denied'; manageDevWork?: boolean },
  applyPolicy: (tx: Prisma.TransactionClient) => Promise<void>,
) => prisma.$transaction(async (tx) => {
  await lockExecutorMutation(tx, input.executorId)
  await requireManagedExecutor(tx, actor, input.executorId)
  const leases = await listLiveExecutorLeaseRefs(tx, input.executorId)
  await applyPolicy(tx)
  const authorizationRevision = await setExecutorAgentAccessInTransaction(tx, actor, input)
  if (input.state === 'allowed' && input.manageDevWork !== undefined) {
    const { executorId, agentId } = input
    const operationKey = 'dev.manage'
    if (input.manageDevWork) {
      const agent = await tx.agent.findFirst({ where: { id: agentId, organizationId: actor.tenant.organizationId,
        ...agentInSelectedTeamWhere(actor.tenant.teamId ?? null, teamViewerOf(actor)) }, select: { id: true } })
      if (!agent) throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Agent is unavailable in this team.')
      const grant = { state: 'allowed' as const, authorizationRevision, updatedByUserId: actor.actor.actorId }
      await tx.executorAgentOperationGrant.upsert({
        where: { executorId_agentId_operationKey: { executorId, agentId, operationKey } },
        create: { executorId, agentId, operationKey, ...grant }, update: grant })
    } else await tx.executorAgentOperationGrant.deleteMany({ where: { executorId, agentId, operationKey } })
  }
  if (input.state === 'denied') await tx.executorAgentOperationGrant.deleteMany({
    where: { executorId: input.executorId, agentId: input.agentId, operationKey: 'dev.manage' },
  })
  await writeAuditEntryInTransaction(tx, {
    action: 'executor.agent_access.updated', actorId: actor.actor.actorId, actorType: 'user',
    organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: input.executorId,
    metadata: { agentId: input.agentId, state: input.state,
      ...(input.manageDevWork === undefined ? {} : { manageDevWork: input.manageDevWork }) },
  })
  const remaining = new Set((await listLiveExecutorLeaseRefs(tx, input.executorId)).map((entry) => entry.id))
  return { authorizationRevision, endedLeases: leases.filter((entry) => !remaining.has(entry.id)) }
})
