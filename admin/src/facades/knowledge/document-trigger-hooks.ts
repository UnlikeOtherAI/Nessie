import { useMemo } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import type { DocumentReviewRecord, SpaceDocumentTriggersRecord } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'

export type { DocumentReviewRecord, SpaceDocumentTriggersRecord }

export const DOCUMENT_TRIGGER_READ_MAX_PAGES = 100

export const reviewablePageIds = (
  rows: readonly Pick<KnowledgePageRecord, 'id' | 'kind'>[],
): string[] =>
  rows
    .filter((row) => row.kind === 'document' || row.kind === 'file')
    .slice(0, DOCUMENT_TRIGGER_READ_MAX_PAGES)
    .map((row) => row.id)
    .sort()

export const useSpaceDocumentTriggers = (spaceId: string | undefined, pageIds: string) =>
  useApiQuery<SpaceDocumentTriggersRecord>({
    enabled: Boolean(spaceId),
    path: withQueryParams(`/api/v1/knowledge/spaces/${encodeURIComponent(spaceId ?? '')}/document-triggers`, {
      pageIds,
    }),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === (spaceId ?? 'none') ? previousData : undefined,
    queryKey: knowledgeKeys.documentTriggers(spaceId, pageIds),
    staleTime: 30_000,
  })

export const useFolderDocumentReviews = (
  rows: readonly KnowledgePageRecord[],
): ReadonlyMap<string, DocumentReviewRecord> => {
  const pageIds = reviewablePageIds(rows).join(',')
  const query = useSpaceDocumentTriggers(pageIds ? rows[0]?.spaceId : undefined, pageIds)
  return useMemo(
    () => new Map((query.data?.reviews ?? []).map((review) => [review.pageId, review])),
    [query.data],
  )
}

export const useDocumentTriggerAccess = (spaceId: string | undefined): string | null => {
  const { data } = useSpaceDocumentTriggers(spaceId, '')
  return data?.viewerCanCreateTriggers ? data.projectId : null
}

export const findDocumentReview = (
  queryClient: QueryClient,
  spaceId: string | undefined,
  pageId: string,
): DocumentReviewRecord | null => {
  if (!spaceId) return null
  const reads = queryClient.getQueriesData<SpaceDocumentTriggersRecord>({
    queryKey: knowledgeKeys.documentTriggersAll(spaceId),
  })
  for (const [, data] of reads) {
    const review = data?.reviews.find((candidate) => candidate.pageId === pageId)
    if (review) return review
  }
  return null
}
