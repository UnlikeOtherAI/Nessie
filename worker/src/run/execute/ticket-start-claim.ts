import { endTicketWork } from '@nessie/executor-manage'
import { lockTicketForWork, ticketStartSnapshot } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'

const approvedStart = z.object({
  teamId: z.string().uuid(), userId: z.string().uuid(), digest: z.string(),
  assignmentRevision: z.number(), launchRevision: z.string(),
})

// The approval belongs to the work generation, including a deferred or folded
// kickoff. Consume it only on a successful claim, never on a lost claim race.
export async function checkFirstTicketStart(tx: Prisma.TransactionClient, workId: string) {
  const candidate = await tx.agentTicketWork.findUnique({ where: { id: workId },
    select: { taskId: true, pendingStartApproval: true } })
  if (!candidate?.pendingStartApproval) return null
  await lockTicketForWork(tx, candidate.taskId)
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId } })
  if (!work?.pendingStartApproval) return null
  const approval = approvedStart.safeParse(work.pendingStartApproval)
  if (approval.success && work.triggerId && work.status === 'active') {
    const { teamId, userId, digest, launchRevision, assignmentRevision } = approval.data
    const current = await ticketStartSnapshot(tx, { teamId, userId, taskId: work.taskId,
      projectId: work.projectId, organizationId: work.organizationId, agentId: work.agentId,
      triggerId: work.triggerId }, workId)
    if (current && current.digest === digest && current.launchRevision === launchRevision
      && current.assignmentRevision === assignmentRevision) return workId
  }
  await endTicketWork(tx, { work, status: 'cancelled', reason: 'left_flow' })
  await tx.run.updateMany({ where: { ticketWorkId: workId, status: 'pending' },
    data: { cancelRequestedAt: new Date() } })
  return null
}
