import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  consumePreparedLiveTeamPeople,
  prepareLiveTeamPeopleWithNames,
  PreparedLiveTeamPeopleError,
} from './prepared-live-team-people.js'
import type { ProjectTaskAssignmentAttention } from './project-task-assignment.js'

type AttentionTransaction = Parameters<ProjectTaskAssignmentAttention>[0]
type AssignmentInput = Parameters<ProjectTaskAssignmentAttention>[1]

export type ProjectTaskAssignmentAudience = Readonly<{
  organizationId: string
  teamId: string
  consume: (tx: AttentionTransaction) => Promise<ReadonlySet<string>>
}>

const retireSupersededTaskAttention = async (
  tx: Pick<AttentionTransaction, 'userAlert'>,
  input: AssignmentInput,
): Promise<void> => {
  await tx.userAlert.updateMany({
    where: {
      kind: 'task_assigned', organizationId: input.organizationId, readAt: null, taskId: input.taskId,
      OR: [{ eventKey: { not: input.eventKey } }, { eventKey: null }],
    },
    data: { readAt: new Date() },
  })
}

/** Capture the target team's human roster before a task write takes its lock. */
export const prepareProjectTaskAssignmentAttention = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  assigneeUserId: string | null | undefined,
): Promise<ProjectTaskAssignmentAttention> => {
  const userId = actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null
  const teamId = selectedTeamIdOf(actorContext.tenant)
  let audience: ProjectTaskAssignmentAudience | null = null
  if (assigneeUserId && assigneeUserId !== userId) {
    if (!userId || !teamId) throw new PreparedLiveTeamPeopleError('identity_changed')
    const uoaIdentity = actorContext.actionContext.uoaIdentity
    const receipt = await prepareLiveTeamPeopleWithNames(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId,
      uoaIdentity,
    })
    audience = Object.freeze({
      organizationId: actorContext.tenant.organizationId,
      teamId,
      consume: async (tx: AttentionTransaction) => new Set(
        (await consumePreparedLiveTeamPeople(tx, receipt, {
          organizationId: actorContext.tenant.organizationId,
          teamId,
          userId,
          uoaIdentity,
        })).map(({ userId: personId }) => personId),
      ),
    })
  }
  return createProjectTaskAssignmentAttention(audience)
}

/** The attention side effect shared by clicked and assistant ticket assignment. */
export const createProjectTaskAssignmentAttention = (
  audience: ProjectTaskAssignmentAudience | null,
): ProjectTaskAssignmentAttention => async (tx, input) => {
  await retireSupersededTaskAttention(tx, input)
  if (!input.assigneeUserId || !input.projectId || input.assigneeUserId === input.actorUserId) return
  if (!audience || audience.organizationId !== input.organizationId
    || audience.teamId !== input.teamId) {
    throw new PreparedLiveTeamPeopleError('binding_changed')
  }
  const liveTeamUserIds = await audience.consume(tx)
  if (!liveTeamUserIds.has(input.assigneeUserId)) return

  // A live team member may receive attention for a public project in that
  // same team. Protected projects still require a product-owned grant.
  const project = await tx.project.findFirst({
    where: {
      id: input.projectId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      deletedAt: null,
    },
    select: { visibility: true },
  })
  if (!project) return
  if (project.visibility !== 'public') {
    const projectMember = await tx.projectMember.findFirst({
      where: { projectId: input.projectId, userId: input.assigneeUserId },
      select: { id: true },
    })
    if (!projectMember) return
  }
  const alert = await tx.userAlert.upsert({
    where: { userId_eventKey: { eventKey: input.eventKey, userId: input.assigneeUserId } },
    create: {
      actorUserId: input.actorUserId,
      eventKey: input.eventKey,
      kind: 'task_assigned',
      organizationId: input.organizationId,
      projectId: input.projectId,
      taskId: input.taskId,
      userId: input.assigneeUserId,
    },
    update: {},
    select: { id: true },
  })
  await enqueueQueueJob(tx, {
    idempotencyKey: `attention:${alert.id}`,
    payload: { alertId: alert.id },
    topic: 'attention.dispatch',
  })
}
