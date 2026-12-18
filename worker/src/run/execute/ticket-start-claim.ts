import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import { endTicketWork } from '@nessie/executor-manage'
import { TeamIdSchema } from '@nessie/schemas'
import { ticketStartSnapshot } from '@nessie/team-admin'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { resolveTicketAuthorizerPerson } from '../../control/ticket-authorizer-people.js'
import { consumeTicketWorkOwner, prepareTicketWorkOwner } from '../../control/ticket-work-owner.js'
import { recheckCombinedStart } from '../../control/ticket-start-authority.js'
import { lockTicketWake } from '../../control/ticket-wake-lock.js'
import { TriggerLaunchOriginError } from '../../control/trigger-origin.js'
import type { ExecutionDependencies } from './types.js'

const id = z.string().uuid()
const base = z.object({
  teamId: TeamIdSchema,
  assignmentRevision: z.number(), launchRevision: z.string(), startGeneration: z.number().int(),
})

const approvedStart = z.union([
  base.extend({ userId: id, digest: z.string() }).strict(),
  base.extend({ kind: z.literal('combined'), assignmentEventId: id, columnEventId: id,
    assignmentUserId: id, columnUserId: id }).strict(),
])

// External roster reads must finish before we acquire either product lock.
export async function prepareFirstTicketStart(deps: ExecutionDependencies, workId: string) {
  const candidate = await deps.prisma.agentTicketWork.findUnique({ where: { id: workId },
    select: { projectId: true, taskId: true, triggerId: true, organizationId: true, agentId: true,
      pendingStartApproval: true } })
  if (!candidate?.pendingStartApproval) return null
  const approval = approvedStart.safeParse(candidate.pendingStartApproval)
  const { triggerId, organizationId, agentId, taskId, projectId } = candidate
  if (approval.success && triggerId) {
    try {
      const owner = await prepareTicketWorkOwner(deps.prisma, { workId,
        trigger: { id: triggerId, organizationId, agentId, config: null } }, deps.humanAuthorityAdmission)
      return { projectId, taskId, workId, owner, approval: approval.data }
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
    }
  }
  return { projectId, taskId, workId, owner: null, approval: null }
}

// Private-owner deactivation holds organization membership while retiring
// triggers. Take these locks first in stable order and keep them through claim.
async function lockStartMemberships(tx: Prisma.TransactionClient, organizationId: string,
  projectId: string, ownerId: string, approval: z.infer<typeof approvedStart>) {
  const editors = 'userId' in approval ? [approval.userId] : [approval.assignmentUserId, approval.columnUserId]
  const users = Prisma.join([...new Set([ownerId, ...editors])].sort().map(user => Prisma.sql`${user}::uuid`))
  await tx.$queryRaw`SELECT id FROM organization_members WHERE organization_id = ${organizationId}::uuid
    AND user_id IN (${users}) ORDER BY user_id FOR SHARE`
  await tx.$queryRaw`SELECT id FROM team_members WHERE team_id = ${approval.teamId}::uuid
    AND user_id IN (${users}) ORDER BY user_id FOR SHARE`
  await tx.$queryRaw`SELECT id FROM project_members WHERE project_id = ${projectId}::uuid
    AND user_id IN (${users}) ORDER BY user_id FOR SHARE`
}

// A deferred or folded kickoff consumes approval only after a successful claim.
export async function checkFirstTicketStart(tx: Prisma.TransactionClient,
  candidate: NonNullable<Awaited<ReturnType<typeof prepareFirstTicketStart>>>) {
  const { owner, projectId, taskId, workId, approval } = candidate
  let fenced = false
  if (owner?.ownerOrigin && approval) {
    await lockStartMemberships(tx, owner.organizationId, projectId, owner.ownerOrigin.userId, approval)
    try {
      await lockTriggerLaunchRevision(tx, owner.id, approval.launchRevision)
      fenced = true
    } catch (error) {
      if (!(error instanceof StaleTriggerLaunchError)) throw error
    }
  }
  await lockTicketWake(tx, workId, taskId)
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId } })
  if (!work?.pendingStartApproval) return null
  if (fenced && owner && approval && work.triggerId === owner.id && work.status === 'active'
    && work.projectId === projectId && work.taskId === taskId && owner.ownerOrigin?.teamId === approval.teamId) {
    try {
      await consumeTicketWorkOwner(tx, owner, projectId, workId)
      if ('userId' in approval) {
        const { teamId, userId, digest, launchRevision, assignmentRevision, startGeneration } = approval
        const scope = { teamId, userId, taskId, projectId, organizationId: work.organizationId,
          agentId: work.agentId, triggerId: owner.id }
        const person = await resolveTicketAuthorizerPerson(tx, { ...scope,
          ownerOrigin: owner.ownerOrigin, ownerPeople: owner.ownerPeople })
        const current = person.editor && await ticketStartSnapshot(tx, scope, workId)
        if (current && current.digest === digest && current.launchRevision === launchRevision
          && current.assignmentRevision === assignmentRevision
          && current.startGeneration === startGeneration) return workId
      } else if (await recheckCombinedStart(tx, approval, owner, { id: taskId, projectId }, work.startedByEventId)) {
        return workId
      }
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
    }
  }
  await endTicketWork(tx, { work, status: 'cancelled', reason: 'left_flow', news: 'post' })
  await tx.run.updateMany({ where: { ticketWorkId: workId, status: 'pending' },
    data: { cancelRequestedAt: new Date() } })
  return null
}
