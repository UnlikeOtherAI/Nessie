import type { TFunction } from 'i18next'
import { ApiClientError } from '@nessie/client-core'
import { TASK_DEPENDENCY_LIMIT, isTaskDependencyErrorCode, type TaskDependencyErrorCode } from '@nessie/schemas'

/**
 * The dependency writer's refusals as the dialog words them, one sentence per
 * code (docs/standards/ticket-numbers-and-dependencies.md). Exhaustive by
 * type, so a new code fails to compile.
 */
export const TASK_DEPENDENCY_ERROR_KEYS: Record<TaskDependencyErrorCode, string> = {
  DEPENDENCY_NOT_FOUND: 'taskDependencies.refusal.notFound',
  DEPENDENCY_SELF: 'taskDependencies.refusal.self',
  DEPENDENCY_CYCLE: 'taskDependencies.refusal.cycle',
  DEPENDENCY_LIMIT: 'taskDependencies.refusal.limit',
}

type CircleStep = { key?: unknown; title?: unknown }

/** The tickets a circle runs through, by key; null when the server left them out. */
const circleOf = (details: unknown): string | null => {
  const path = (details as { path?: unknown } | undefined)?.path
  if (!Array.isArray(path)) return null
  const steps = (path as CircleStep[]).flatMap(({ key, title }) =>
    typeof key === 'string' ? [key] : typeof title === 'string' ? [title] : [])
  return steps.length > 1 && steps.length === path.length ? steps.join(' → ') : null
}

/** A dependency refusal worded for the reader; null for any other error. */
export const taskDependencyRefusal = (error: unknown, t: TFunction<'projects'>): string | null => {
  if (!(error instanceof ApiClientError) || !isTaskDependencyErrorCode(error.code)) return null
  const circle = error.code === 'DEPENDENCY_CYCLE' ? circleOf(error.details) : null
  if (circle) return t('taskDependencies.refusal.cyclePath', { path: circle })
  return t(TASK_DEPENDENCY_ERROR_KEYS[error.code], { limit: TASK_DEPENDENCY_LIMIT })
}
