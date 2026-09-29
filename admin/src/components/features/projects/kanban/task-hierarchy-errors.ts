import type { TFunction } from 'i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  isTaskHierarchyErrorCode,
  type TaskHierarchyErrorCode,
  type TaskHierarchyErrorField,
} from '@nessie/schemas'

/**
 * The epic rules' refusals as the dialog words them
 * (docs/standards/ticket-types-and-epics.md): each code has a sentence in the
 * reader's language, put beside the field the server names, never the code
 * itself. The table is exhaustive by type, so a new code fails to compile.
 */
export const TASK_HIERARCHY_ERROR_KEYS: Record<TaskHierarchyErrorCode, string> = {
  PARENT_NOT_FOUND: 'taskHierarchy.parentNotFound',
  PARENT_NOT_EPIC: 'taskHierarchy.parentNotEpic',
  EPIC_CANNOT_HAVE_PARENT: 'taskHierarchy.epicCannotHaveParent',
  PARENT_OTHER_BOARD: 'taskHierarchy.parentOtherBoard',
  PARENT_CLOSED: 'taskHierarchy.parentClosed',
  EPIC_HAS_CHILDREN: 'taskHierarchy.epicHasChildren',
  EPIC_NOT_IN_ITERATION: 'taskHierarchy.epicNotInIteration',
}

export type TaskHierarchyRefusal = { field: TaskHierarchyErrorField | null; message: string }

const FIELDS: readonly string[] = ['parentTaskId', 'typeId', 'iterationId', 'columnId']

/** A hierarchy refusal worded for the reader, with the field it is about; null for any other error. */
export const taskHierarchyRefusal = (
  error: unknown,
  t: TFunction<'projects'>,
): TaskHierarchyRefusal | null => {
  if (!(error instanceof ApiClientError) || !isTaskHierarchyErrorCode(error.code)) return null
  const details = (error.details ?? {}) as { count?: unknown; field?: unknown }
  const count = typeof details.count === 'number' ? details.count : 0
  const field = typeof details.field === 'string' && FIELDS.includes(details.field)
    ? details.field as TaskHierarchyErrorField
    : null
  const key = error.code === 'EPIC_HAS_CHILDREN' && field === 'columnId'
    ? 'taskHierarchy.epicHasChildrenMoving'
    : TASK_HIERARCHY_ERROR_KEYS[error.code]
  return { field, message: t(key, { count }) }
}
