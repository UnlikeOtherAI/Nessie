import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  executorGrantedOperationKeys, removePrivateAssignmentInTransaction, requireManagedExecutor,
  setExecutorAgentWholeSuiteGrantInTransaction, setPrivateAssignmentInTransaction,
  type AgentExecutorGrantMutation,
} from './executor-access-mutations.js'
import type { ExecutorAuthorizationRead } from './executor-access.js'

/** The private roster and operation grants commit with the same continuation.
 * Existing mutations retain their authorization checks and connection fences. */
export const setExecutorAgentAccessInTransaction = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, input: AgentExecutorGrantMutation,
  authorizationRead?: ExecutorAuthorizationRead,
): Promise<number> => {
  const executor = await requireManagedExecutor(tx, actor, input.executorId, authorizationRead)
  if (executor.scopeKind !== 'private') return setExecutorAgentWholeSuiteGrantInTransaction(tx, actor, input,
    authorizationRead)
  if (input.state === 'allowed') {
    await setPrivateAssignmentInTransaction(tx, actor, {
      executorId: input.executorId,
      assignment: { principalKind: 'agent', agentId: input.agentId, role: 'use' },
    }, authorizationRead)
    return setExecutorAgentWholeSuiteGrantInTransaction(tx, actor, input, authorizationRead)
  }
  if ((await executorGrantedOperationKeys(tx, input.executorId, input.agentId)).length > 0) {
    await setExecutorAgentWholeSuiteGrantInTransaction(tx, actor, input, authorizationRead)
  }
  return removePrivateAssignmentInTransaction(tx, actor, {
    executorId: input.executorId, principal: { principalKind: 'agent', agentId: input.agentId },
  }, authorizationRead)
}
