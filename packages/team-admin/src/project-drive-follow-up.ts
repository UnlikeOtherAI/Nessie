import { Prisma } from '@prisma/client'
import { TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

/**
 * Structural facts for an already authorized project read. These tickets
 * are outside backlog pickup. Never infer a failure or start work here.
 * Restricted run-derived tickets need their own disclosure proof.
 */
export async function readProjectDriveFollowUp(
  db: Pick<Prisma.TransactionClient, 'task' | 'taskEval'>,
  input: { organizationId: string; projectId: string; agentId: string },
) {
  const { organizationId, projectId, agentId } = input
  const own: Prisma.TaskWhereInput = {
    organizationId, projectId, archivedAt: null, runId: null, assigneeAgentId: agentId, assigneeUserId: null,
    project: { is: { deletedAt: null, archivedAt: null, isSecurityProject: false } },
  }
  const [groups, inProgressWithoutWork] = await Promise.all([
    db.taskEval.groupBy({
      by: ['taskId'],
      // Live criteria use the ticket's deployment proof, never the checkbox.
      where: {
        organizationId, checkedAt: null, liveVerification: { equals: Prisma.DbNull },
        task: { is: { ...own, status: 'done' } },
      },
      _count: { _all: true },
    }),
    db.task.count({ where: {
      ...own, status: 'in_progress',
      agentWork: { none: { status: { in: [...TICKET_WORK_LIVE_STATUSES] } } },
    } }),
  ])
  return {
    doneWithUncheckedEvals: groups.length,
    uncheckedEvalsOnDone: groups.reduce((sum, row) => sum + row._count._all, 0),
    inProgressWithoutWork,
  }
}
