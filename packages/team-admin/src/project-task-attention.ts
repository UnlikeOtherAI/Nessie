import type { Prisma } from '@prisma/client'
import { enqueueQueueJob, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { readTeamPeople } from './team-people.js'

type AttentionTransaction = Pick<
  Prisma.TransactionClient,
  'projectMember' | 'userAlert' | '$executeRaw'
>

const retireSupersededTaskAttention = async (
  tx: AttentionTransaction,
  input: { eventKey: string; organizationId: string; taskId: string },
): Promise<void> => {
  await tx.userAlert.updateMany({
    where: {
      kind: 'task_assigned', organizationId: input.organizationId, readAt: null, taskId: input.taskId,
      OR: [{ eventKey: { not: input.eventKey } }, { eventKey: null }],
    },
    data: { readAt: new Date() },
  })
}

/** The attention side effect shared by clicked and assistant ticket assignment. */
export const createProjectTaskAssignmentAttention = async (
  tx: AttentionTransaction,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
  },
): Promise<void> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== input.organizationId || original.scope.principalKind !== 'user'
    || original.scope.principalId !== input.actorUserId) throw new TeamScopeError()
  await retireSupersededTaskAttention(tx, input)
  if (!input.assigneeUserId || !input.projectId || input.assigneeUserId === input.actorUserId) return
  const [people, projectMember] = await Promise.all([
    readTeamPeople(input.organizationId),
    tx.projectMember.findFirst({
      where: { projectId: input.projectId, userId: input.assigneeUserId },
      select: { id: true },
    }),
  ])
  if (!people.has(input.assigneeUserId) || !projectMember) return
  await freshTeamAuthority()
  const alert = await tx.userAlert.upsert({
    where: { organizationId_teamId_userId_eventKey: {
      organizationId: original.scope.organizationId, teamId: original.scope.teamId,
      eventKey: input.eventKey, userId: input.assigneeUserId,
    } },
    create: { actorUserId: input.actorUserId, eventKey: input.eventKey, kind: 'task_assigned', organizationId: input.organizationId, teamId: original.scope.teamId,
      projectId: input.projectId, taskId: input.taskId, userId: input.assigneeUserId },
    update: {}, select: { id: true },
  })
  await enqueueQueueJob(tx, { idempotencyKey: `attention:${alert.id}`, payload: { alertId: alert.id }, topic: 'attention.dispatch' })
}
