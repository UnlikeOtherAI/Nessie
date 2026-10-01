import type { Prisma } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { currentTeamAuthority, prepareOriginalNotificationIntents } from '@nessie/runtime'

/** Assignment and its notification intent commit in the same original author unit. */
export const createProjectTaskAssignmentAttention = async (
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
  },
): Promise<void> => {
  const original = currentTeamAuthority()
  if (!original || original.scope.organizationId !== input.organizationId || original.scope.principalKind !== 'user'
    || original.scope.principalId !== input.actorUserId) throw new TeamScopeError()
  if (!input.assigneeUserId || !input.projectId || input.assigneeUserId === input.actorUserId) return
  await prepareOriginalNotificationIntents(tx, { kind: 'task_assigned', taskId: input.taskId,
    eventKey: input.eventKey, recipientUserIds: [input.assigneeUserId],
  })
  // Superseded private attention is retired only by this original recipient's
  // materialization transaction; the author never updates another person's alerts.
}
