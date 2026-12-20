import type { QueryClient } from '@tanstack/react-query'
import type { ApiClient } from '../../lib/api-client'
import { refreshKnowledgeDirectory, retireArchivedKnowledgePage } from './directory-realtime'
import { knowledgeKeys } from './keys'

type PageReference = { id: string; spaceId: string; status?: string }

/** A committed write stays successful even if its display revalidation is temporarily unavailable. */
export const refreshWrittenKnowledgePage = async (
  cache: QueryClient, api: ApiClient, page: PageReference, contentChanged = false,
): Promise<void> => {
  if (page.status === 'archived') {
    await retireArchivedKnowledgePage(cache, page)
    return
  }
  try {
    await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
  } catch { /* The activity/recovery lane can retry the metadata read. */ }
  if (contentChanged) {
    // Content is owned by this document; never invalidate the space or other documents.
    await Promise.all([
      cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) }),
      cache.invalidateQueries({ queryKey: knowledgeKeys.versions(page.id) }),
    ]).catch(() => undefined)
  }
}

export const refreshWrittenKnowledgeSpace = async (
  cache: QueryClient, api: ApiClient, id: string,
): Promise<void> => {
  try { await refreshKnowledgeDirectory(cache, api, { kind: 'knowledge-space', id }) }
  catch { /* A failed display read cannot undo a committed space write. */ }
}

/** Batch writes preserve server order and share the ordinary per-resource coalescer. */
export const refreshWrittenKnowledgePages = async (
  cache: QueryClient, api: ApiClient, spaceId: string, pageIds: readonly string[],
): Promise<void> => {
  for (const id of new Set(pageIds)) await refreshWrittenKnowledgePage(cache, api, { id, spaceId })
}
