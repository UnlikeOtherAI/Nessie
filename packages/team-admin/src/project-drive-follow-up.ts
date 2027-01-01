import { Prisma } from '@prisma/client'
import { PROJECT_DRIVE_REVIEW_QUESTION_LIMIT, TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

/**
 * Structural facts for an already authorized project read. These tickets
 * are outside backlog pickup. Never infer a failure or start work here.
 * Restricted run-derived tickets need their own disclosure proof.
 */
export async function readProjectDriveFollowUp(
  db: Pick<Prisma.TransactionClient, 'task' | 'taskEval' | 'agentTicketWork'>,
  input: { organizationId: string; projectId: string; agentId: string },
) {
  const { organizationId, projectId, agentId } = input
  const own: Prisma.TaskWhereInput = {
    organizationId, projectId, archivedAt: null, runId: null, assigneeAgentId: agentId, assigneeUserId: null,
    project: { is: { deletedAt: null, archivedAt: null, isSecurityProject: false } },
  }
  const [groups, inProgressWithoutWork, questions] = await Promise.all([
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
    // Review does not consume a pickup slot or appear in the In progress stall scan.
    // Return pointers only. The current ticket and comment remain authoritative.
    db.agentTicketWork.findMany({
      where: {
        organizationId, projectId, agentId, status: 'active', endedAt: null, awaitingAnswerAt: { not: null },
        task: { is: { ...own, status: 'review' } },
      },
      select: { taskId: true },
      orderBy: [{ awaitingAnswerAt: 'asc' }, { taskId: 'asc' }],
      take: PROJECT_DRIVE_REVIEW_QUESTION_LIMIT,
    }),
  ])
  return {
    reviewQuestionTaskIds: questions.map(row => row.taskId),
    doneWithUncheckedEvals: groups.length,
    uncheckedEvalsOnDone: groups.reduce((sum, row) => sum + row._count._all, 0),
    inProgressWithoutWork,
  }
}
