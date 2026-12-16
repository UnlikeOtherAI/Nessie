import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import { endTicketWork } from '@nessie/executor-manage'
import { lockTicketForWork, ticketStartSnapshot } from '@nessie/team-admin'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { resolveTicketAuthorizerPerson } from '../../control/ticket-authorizer-people.js'
import { consumeTicketWorkOwner, prepareTicketWorkOwner } from '../../control/ticket-work-owner.js'
import { TriggerLaunchOriginError } from '../../control/trigger-origin.js'
import type { ExecutionDependencies } from './types.js'

const approvedStart = z.object({
  teamId: z.string().uuid(), userId: z.string().uuid(), digest: z.string(),
  assignmentRevision: z.number(), launchRevision: z.string(), startGeneration: z.number().int(),
})

// External roster reads must finish before we acquire either product lock.
export async function prepareFirstTicketStart(deps: ExecutionDependencies, workId: string) {
  const candidate = await deps.prisma.agentTicketWork.findUnique({ where: { id: workId },
    select: { taskId: true, triggerId: true, organizationId: true, agentId: true, pendingStartApproval: true } })
  if (!candidate?.pendingStartApproval) return null
  const approval = approvedStart.safeParse(candidate.pendingStartApproval)
  const { triggerId, organizationId, agentId, taskId } = candidate
  if (approval.success && triggerId) {
    try {
      const owner = await prepareTicketWorkOwner(deps.prisma, { workId,
        trigger: { id: triggerId, organizationId, agentId, config: null } }, deps.humanAuthorityAdmission)
      return { taskId, workId, owner, approval: approval.data }
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
    }
  }
  return { taskId, workId, owner: null, approval: null }
}

// Lock in the same order as settlement. Keep both locks until claim commits.
// A deferred or folded kickoff consumes approval only after a successful claim.
export async function checkFirstTicketStart(tx: Prisma.TransactionClient,
  candidate: NonNullable<Awaited<ReturnType<typeof prepareFirstTicketStart>>>) {
  const { owner, taskId, workId, approval } = candidate
  let fenced = false
  if (owner && approval) {
    try {
      await lockTriggerLaunchRevision(tx, owner.id, approval.launchRevision)
      fenced = true
    } catch (error) {
      if (!(error instanceof StaleTriggerLaunchError)) throw error
    }
  }
  await lockTicketForWork(tx, taskId)
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId } })
  if (!work?.pendingStartApproval) return null
  if (fenced && owner && approval && work.triggerId === owner.id && work.status === 'active'
    && work.taskId === taskId && owner.ownerOrigin?.teamId === approval.teamId) {
    const { teamId, userId, digest, launchRevision, assignmentRevision, startGeneration } = approval
    const scope = { teamId, userId, taskId, projectId: work.projectId, organizationId: work.organizationId,
      agentId: work.agentId, triggerId: owner.id }
    try {
      // Hold the local membership rows behind both authority checks until
      // claim commits. Upstream roster changes still require a fresh UOA read.
      const authorizerId = owner.ownerOrigin.userId
      await tx.$queryRaw`SELECT id FROM organization_members WHERE organization_id = ${work.organizationId}::uuid
        AND user_id IN (${userId}::uuid, ${authorizerId}::uuid) ORDER BY user_id FOR SHARE`
      await tx.$queryRaw`SELECT id FROM team_members WHERE team_id = ${teamId}::uuid
        AND user_id IN (${userId}::uuid, ${authorizerId}::uuid) ORDER BY user_id FOR SHARE`
      await tx.$queryRaw`SELECT id FROM project_members WHERE project_id = ${work.projectId}::uuid
        AND user_id IN (${userId}::uuid, ${authorizerId}::uuid) ORDER BY user_id FOR SHARE`
      await consumeTicketWorkOwner(tx, owner, work.projectId, workId)
      const person = await resolveTicketAuthorizerPerson(tx, { ...scope,
        ownerOrigin: owner.ownerOrigin, ownerPeople: owner.ownerPeople })
      const current = person.editor && await ticketStartSnapshot(tx, scope, workId)
      if (current && current.digest === digest && current.launchRevision === launchRevision
        && current.assignmentRevision === assignmentRevision
        && current.startGeneration === startGeneration) return workId
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
    }
  }
  await endTicketWork(tx, { work, status: 'cancelled', reason: 'left_flow' })
  await tx.run.updateMany({ where: { ticketWorkId: workId, status: 'pending' },
    data: { cancelRequestedAt: new Date() } })
  return null
}
