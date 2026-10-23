import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import { taskKeys } from './keys'

export const taskIdentityReadFilters: QueryFilters[] = [
  { queryKey: taskKeys.all }, { queryKey: taskKeys.presentedAll },
]

type RecordValue = Record<string, unknown>
const record = (value: unknown): value is RecordValue => value !== null && typeof value === 'object'

/** Repair live display projections only; saved cards never acquire profile fields. */
export const cacheTaskIdentityReferences = (
  cache: QueryClient, kind: 'user' | 'agent', id: string, name: string | null,
): void => {
  const task = (value: unknown): unknown => {
    if (!record(value) || typeof value.id !== 'string') return value
    const assigned = 'assigneeName' in value && (kind === 'user'
      ? value.assigneeUserId === id : value.assigneeAgentId === id && !value.assigneeDelegated)
    const owned = kind === 'user' && 'ownerName' in value && value.ownerUserId === id
    if (!assigned && !owned) return value
    return { ...value, ...(assigned ? { assigneeName: name } : {}), ...(owned ? { ownerName: name } : {}) }
  }
  const patch = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(task)
    if (!record(value)) return value
    if (Array.isArray(value.tasks)) return { ...value, tasks: value.tasks.map(task) }
    if (Array.isArray(value.pages)) return { ...value, pages: value.pages.map(page =>
      record(page) && Array.isArray(page.data) ? { ...page, data: page.data.map(task) } : page) }
    return task(value)
  }
  for (const filter of taskIdentityReadFilters) cache.setQueriesData<unknown>(filter, patch)
}
