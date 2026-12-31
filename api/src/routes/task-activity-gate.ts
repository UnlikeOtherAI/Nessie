import type { FastifyReply, FastifyRequest } from 'fastify'

import {
  isTaskDependencyErrorCode,
  isTaskHierarchyErrorCode,
  TASK_DEPENDENCY_ERROR_CODES,
  TASK_HIERARCHY_ERROR_CODES,
  taskDependencyRefusalSentence,
  taskHierarchyRefusalSentence,
  type AuthorizedActionContext,
  type TaskDependencyErrorCode,
  type TaskDependencyRefusal,
} from '@nessie/schemas'
import type { TaskActor } from '@nessie/team-admin'

import { sendApiError } from '../lib/api.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { taskActorFromContext } from '../services/task-labels.js'
import { getTask } from '../services/tasks.js'
import type { RouteDeps } from './types.js'

/**
 * The read gate every comment and attachment route shares: a signed-in
 * person, and a task they can read — the same `getTask` the task routes gate
 * on, so a run-derived ticket the viewer may not read is a 404 here too. The
 * shared function the route then calls re-asks the project question itself,
 * because an MCP tool or a worker builtin reaches it without this gate.
 */
export const createTaskActivityGate = (deps: RouteDeps) => async (
  request: FastifyRequest,
  reply: FastifyReply,
  taskId: string,
): Promise<{ actorContext: AuthorizedActionContext; actor: TaskActor } | null> => {
  const actorContext = deps.requireActorContext(request, reply)
  if (!actorContext) return null
  if (!deps.requireUserActor(actorContext, reply)) return null
  const task = /^[0-9a-f-]{36}$/i.test(taskId)
    ? await getTask(
        deps.prisma,
        taskId,
        actorContext.tenant.organizationId,
        await deps.taskVisibilityFor(actorContext, taskId),
        actorContext.actor.actorId,
        actorContext.actionContext.uoaIdentity,
        deps.personDisplays,
      )
    : null
  if (!task) {
    sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
    return null
  }
  return { actorContext, actor: taskActorFromContext(actorContext, taskEventOriginFor(request), task) }
}

const DEPENDENCY_STATUS: Record<TaskDependencyErrorCode, number> = {
  DEPENDENCY_NOT_FOUND: 404, DEPENDENCY_SELF: 400, DEPENDENCY_CYCLE: 409, DEPENDENCY_LIMIT: 400,
}

const MESSAGES: Record<string, [number, string]> = {
  NOT_FOUND: [404, 'Task not found'],
  LIVE_VERIFICATION_REQUIRED: [409, 'Done is available after the live check passes.'],
  COMMENT_NOT_FOUND: [404, 'Comment not found'],
  COMMENT_NOT_AUTHOR: [403, 'Only the author can change this comment'],
  COMMENT_NOT_WRITABLE: [409, 'This comment cannot be changed from Nessie'],
  GROUP_CHANGED: [409, 'The board changed while ordering tickets. Read it again before retrying.'],
  CURSOR_INVALID: [400, 'Invalid comment cursor'],
  ATTACHMENT_NOT_ON_TASK: [404, 'Attachment not found on this task'],
  ATTACHMENT_NOT_REMOVABLE: [403, 'That file is a copy the external source keeps; it cannot be removed here.'],
  ATTACHMENT_ALREADY_REMOVED: [409, 'That file is already marked as removed.'],
  LABEL_NOT_ON_BOARD: [400, 'That label is not on this ticket\'s board.'],
  LABEL_NOT_IN_TASK_SOURCE: [400, 'That label belongs to a different source than this ticket'],
  TYPE_NOT_ON_BOARD: [400, 'That type is not one of this ticket\'s board\'s types.'],
  // The epic rules (docs/standards/ticket-types-and-epics.md); `field` names the
  // body key, so the dialog puts the sentence beside it.
  ...Object.fromEntries(TASK_HIERARCHY_ERROR_CODES.map((code): [string, [number, string]] => [
    code,
    [code === 'EPIC_HAS_CHILDREN' ? 409 : 400, taskHierarchyRefusalSentence({ error: code })],
  ])),
  // What a ticket may wait for (docs/standards/ticket-numbers-and-dependencies.md).
  ...Object.fromEntries(TASK_DEPENDENCY_ERROR_CODES.map((code): [string, [number, string]] => [
    code, [DEPENDENCY_STATUS[code], taskDependencyRefusalSentence({ error: code })],
  ])),
  SOURCE_READ_ONLY: [409, 'That source is read only.'],
  SOURCE_REJECTED: [409, 'The provider refused that change.'],
  ASSIGNEE_NOT_LINKED: [409, 'That assignee is not linked to a provider account.'],
  SOURCE_UNAVAILABLE: [502, 'The provider could not be reached.'],
}

/**
 * Map a shared function's typed refusal to its status. A source refusal keeps
 * the collaborator's own words, which name the remedy. Returns false for a
 * code it does not know, so the caller can answer it.
 */
export const sendTaskActivityError = (
  reply: FastifyReply,
  result: {
    error: string; detail?: string; labelId?: string; typeId?: string; field?: string; count?: number
    dependsOnTaskId?: string; path?: TaskDependencyRefusal['path']
  },
): boolean => {
  const known = MESSAGES[result.error]
  if (!known) return false
  // Which ticket of a batch was refused, and the circle it would close.
  if (isTaskDependencyErrorCode(result.error)) {
    const { dependsOnTaskId, path } = result
    sendApiError(reply, known[0], result.error,
      taskDependencyRefusalSentence({ error: result.error, dependsOnTaskId, path }), 'dependsOnTaskIds',
      { ...(dependsOnTaskId ? { dependsOnTaskId } : {}), ...(path ? { path } : {}) })
    return true
  }
  const field = result.field ?? (result.error.startsWith('LABEL_')
    ? 'labelIds'
    : result.error.startsWith('TYPE_') ? 'typeId' : undefined)
  // A hierarchy refusal names its field in `details` too: the client reads
  // details, and words the refusal beside that field in its own language.
  const details = result.labelId
    ? { labelId: result.labelId }
    : result.typeId
      ? { typeId: result.typeId }
      : isTaskHierarchyErrorCode(result.error)
        ? { field, ...(result.count === undefined ? {} : { count: result.count }) }
        : undefined
  const message = result.error === 'EPIC_HAS_CHILDREN' && result.count !== undefined
    ? taskHierarchyRefusalSentence({ error: 'EPIC_HAS_CHILDREN', count: result.count }, { moving: field === 'columnId' })
    : known[1]
  sendApiError(reply, known[0], result.error, result.detail ?? message, field, details)
  return true
}
