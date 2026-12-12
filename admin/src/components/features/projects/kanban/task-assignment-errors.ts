import { ApiClientError } from '@nessie/client-core'
import type { TFunction } from 'i18next'

/** Stable assignment refusals, without exposing provider or server details. */
export const taskAssignmentError = (cause: unknown, t: TFunction<'projects'>): string | null => {
  if (!(cause instanceof ApiClientError)) return null
  return cause.code === 'ASSIGNEE_NOT_LINKED' ? t('taskDialog.assigneeNotLinked') : null
}
