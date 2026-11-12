import type { Prisma } from '@prisma/client'
import {
  IMESSAGE_SEND_OPERATION, personalAssistantFor, removePrivateAssignmentInTransaction,
  setExecutorAgentOperationGrantInTransaction, setPrivateAssignmentInTransaction,
  type IMessageAssistantAccessSetter,
} from '@nessie/executor-manage'

import { applyExecutorAccessChangeEffects } from './executor-access-change-effects.js'

/** The owner's own system-managed Personal Assistant: their own one first, else the organisation's. */
const assistantOf = (tx: Prisma.TransactionClient, organizationId: string, ownerUserId: string) =>
  tx.agent.findFirst({
    where: { organizationId, ...personalAssistantFor(ownerUserId) },
    orderBy: [{ ownerUserId: { sort: 'desc', nulls: 'last' } }, { createdAt: 'asc' }],
    select: { id: true },
  })

/**
 * iMessage switched on, or its mode or address changed while on: the owner's
 * own Personal Assistant gets `imessage.send` on this Mac — the private
 * assignment a grant on a private computer needs, the grant and its tool —
 * through the computer's own writers and the rule in `imessage-assistant.ts`,
 * with no Agents-tab step (docs/standards/imessage.md). Switched off: the grant
 * and the tool go, and an assignment that held nothing else goes with them. No
 * other agent is touched, and none can be given the operation.
 */
export const setIMessageAssistantAccessInTransaction: IMessageAssistantAccessSetter = async (tx, actor, input) => {
  const assistant = await assistantOf(tx, actor.tenant.organizationId, input.ownerUserId)
  if (!assistant) return
  const grant = { executorId: input.executorId, agentId: assistant.id, operationKey: IMESSAGE_SEND_OPERATION } as const
  if (input.state === 'denied' && !await tx.executorAgentOperationGrant.count({
    where: { ...grant, state: 'allowed' } })) return
  if (input.state === 'allowed') {
    await setPrivateAssignmentInTransaction(tx, actor, { executorId: input.executorId,
      assignment: { principalKind: 'agent', agentId: assistant.id, role: 'use' } })
  }
  await applyExecutorAccessChangeEffects(tx, {
    actorContext: actor, executorId: input.executorId, ledgerSigningConfigured: false,
    change: { kind: 'agent_operation_grant', agentId: assistant.id, operationKey: IMESSAGE_SEND_OPERATION,
      state: input.state },
  })
  await setExecutorAgentOperationGrantInTransaction(tx, actor, { ...grant, state: input.state })
  if (input.state === 'denied' && !await tx.executorAgentOperationGrant.count({
    where: { executorId: input.executorId, agentId: assistant.id, state: 'allowed' } })) {
    await removePrivateAssignmentInTransaction(tx, actor, { executorId: input.executorId,
      principal: { principalKind: 'agent', agentId: assistant.id } })
  }
}
