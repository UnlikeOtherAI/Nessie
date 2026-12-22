import {
  isTaskDependencyErrorCode, isTaskHierarchyErrorCode, taskDependencyRefusalSentence, taskHierarchyRefusalSentence,
  type TaskDependencyRefusal,
} from '@nessie/schemas'

type WriteFailure = {
  error: string; detail?: string; reason?: string; field?: string; count?: number
  dependsOnTaskId?: string; path?: TaskDependencyRefusal['path']
}

export const TASK_NOT_REACHABLE = 'Task not found, or not one this account can reach.'

/**
 * Turn a service refusal into something an agent can act on.
 *
 * The write-back collaborator already distinguishes "this source is read-only"
 * from "the provider rejected it" from "the provider is unreachable", and those
 * call for different behaviour: stop, change the request, or retry later. A
 * single generic failure would flatten all three.
 */
export const describeWriteFailure = (
  result: WriteFailure,
): {
  error: string; code: string; retryable: boolean
  /** The dependency refused, and the circle it would close, for a program that names several at once. */
  dependsOnTaskId?: string; path?: TaskDependencyRefusal['path']
} => ({
  code: result.error,
  ...(isTaskDependencyErrorCode(result.error) && result.dependsOnTaskId
    ? { dependsOnTaskId: result.dependsOnTaskId, ...(result.path ? { path: result.path } : {}) } : {}),
  ...describeFailure(result),
})

const describeFailure = (result: WriteFailure): { error: string; retryable: boolean } => {
  if (isTaskDependencyErrorCode(result.error)) {
    return {
      error: taskDependencyRefusalSentence({
        error: result.error, dependsOnTaskId: result.dependsOnTaskId, path: result.path,
      }),
      retryable: false,
    }
  }
  // The epic rules (docs/standards/ticket-types-and-epics.md), in the words the PA's tools use.
  if (isTaskHierarchyErrorCode(result.error)) {
    const refusal = { error: result.error, ...(result.count === undefined ? {} : { count: result.count }) }
    return { error: taskHierarchyRefusalSentence(refusal, { moving: result.field === 'columnId' }), retryable: false }
  }
  switch (result.error) {
    case 'SOURCE_READ_ONLY':
      return {
        error:
          result.detail
          ?? 'That board mirrors an external system and is read-only here. '
            + 'Make the change in that system; it syncs back.',
        retryable: false,
      }
    case 'SOURCE_REJECTED':
      return {
        error: result.detail ?? 'The external system refused that change.',
        retryable: false,
      }
    case 'ASSIGNEE_NOT_LINKED':
      return {
        error:
          result.detail
          ?? 'That assignee has no linked account in the external system.',
        retryable: false,
      }
    case 'SOURCE_UNAVAILABLE':
      return {
        error: result.detail ?? 'The external system could not be reached.',
        retryable: true,
      }
    case 'FIELD_UNKNOWN':
      return { error: 'That field is not defined on this project.', retryable: false }
    case 'FIELD_VALUE_INVALID':
      return { error: `Field value refused: ${result.reason ?? 'invalid'}`, retryable: false }
    case 'NOT_FOUND':
      return { error: TASK_NOT_REACHABLE, retryable: false }
    case 'COLUMN_NOT_FOUND':
      return { error: "Column not found on this task's board.", retryable: false }
    case 'LABEL_NOT_ON_BOARD':
      return {
        error: "That label is not on this task's board. Read them with nessie_label_list.",
        retryable: false,
      }
    case 'LABEL_NOT_IN_TASK_SOURCE':
      return {
        error: 'That label belongs to a different external source than this task, so it cannot be set here.',
        retryable: false,
      }
    case 'LABEL_NAME_TAKEN':
      return { error: 'This board already has a label with that name; use it.', retryable: false }
    case 'LABEL_NOT_FOUND':
      return { error: 'Label not found in this project (or not on that board).', retryable: false }
    case 'TYPE_NOT_ON_BOARD':
      return {
        error: "That type is not one of this task's board's types. Read them with nessie_task_type_list.",
        retryable: false,
      }
    case 'TYPE_NAME_TAKEN':
      return { error: 'This board already has a type with that name; use it.', retryable: false }
    case 'TYPE_NOT_FOUND':
      return { error: 'Type not found in this project (or not on that board).', retryable: false }
    case 'TYPE_REPLACEMENT_INVALID':
      return {
        error: 'The replacement must be another type of the same board, or null for no type. Epics that hold '
          + 'tickets can only become another epic type, and tickets in an epic can never become epics.',
        retryable: false,
      }
    case 'BOARD_ARCHIVED':
      return { error: 'That board is archived and read-only.', retryable: false }
    case 'COMMENT_NOT_FOUND':
      return { error: 'Comment not found on this task.', retryable: false }
    case 'COMMENT_NOT_AUTHOR':
      return { error: 'Only its author can change a comment.', retryable: false }
    case 'COMMENT_NOT_WRITABLE':
      return {
        error: 'This comment came from an external system that cannot change it from Nessie.',
        retryable: false,
      }
    case 'CURSOR_INVALID':
      return { error: 'That cursor is not one this list returned.', retryable: false }
    case 'ATTACHMENT_NOT_ON_TASK':
      return { error: 'That attachment is not on this task.', retryable: false }
    case 'ATTACHMENT_NOT_REMOVABLE':
      return {
        error: 'That file is a copy the external source keeps; it cannot be removed here.',
        retryable: false,
      }
    case 'ATTACHMENT_ALREADY_REMOVED':
      return { error: 'That file is already marked as removed.', retryable: false }
    case 'ATTACHMENT_TOO_LARGE':
      return { error: result.detail ?? 'That file is too large to attach.', retryable: false }
    default:
      return { error: `That change was refused: ${result.error}`, retryable: false }
  }
}
