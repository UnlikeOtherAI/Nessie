import { MAX_PAGE_LIMIT } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { createPageContinuation } from '../pagination/continuation'

/** Trigger setup needs every option; browsed lists use usePagedList instead. */
export const readWorkflowInventory = async <T>(api: ApiClient, path: string, filters: Record<string, string> = {}) => {
  const rows: T[] = []
  const continuation = createPageContinuation()
  let cursor: string | undefined
  do {
    const params = new URLSearchParams({ ...filters, limit: String(MAX_PAGE_LIMIT) })
    if (cursor) params.set('cursor', cursor)
    const page = await api.getPage<T[]>(`${path}?${params}`)
    cursor = continuation(page.meta)
    rows.push(...page.data)
  } while (cursor)
  return rows
}
