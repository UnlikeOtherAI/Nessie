import type { Prisma } from '@prisma/client'
import { TeamScopeError, requireAdmittedTeamScope } from '@nessie/db'
import { prepareOriginalNotificationIntents, readCurrentTeamDirectory } from '@nessie/runtime'

/** Assignment metadata is prepared atomically; only the recipient writes private attention. */
export const createTaskAssignmentAttention = async (
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
  },
): Promise<void> => {
  const original = requireAdmittedTeamScope()
  if (original.organizationId !== input.organizationId) {
    throw new TeamScopeError('The original assignment Team is required.')
  }
  const recipientUserIds = input.assigneeUserId && input.projectId
    && input.assigneeUserId !== input.actorUserId ? [input.assigneeUserId] : []
  await prepareOriginalNotificationIntents(tx, { kind: 'task_assigned', taskId: input.taskId,
    eventKey: input.eventKey, recipientUserIds })
}

/** Current-Team directory IDs are candidates; the sealed recipient decides page entitlement. */
export const createKnowledgePublicationAttention = async (
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string | null
    organizationId: string
    pageId: string
    projectId: string
    spaceId: string
    versionId: string
  },
): Promise<void> => {
  const original = requireAdmittedTeamScope()
  if (original.organizationId !== input.organizationId) {
    throw new TeamScopeError('The original publication Team is required.')
  }
  const members = await readCurrentTeamDirectory()
  await prepareOriginalNotificationIntents(tx, { kind: 'knowledge_published', pageId: input.pageId,
    versionId: input.versionId, recipientUserIds: members.map((member) => member.userId)
      .filter((userId) => userId !== input.actorUserId) })
}
