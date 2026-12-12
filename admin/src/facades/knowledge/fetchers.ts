import {
  KnowledgePageSummarySchema,
  type KnowledgePageSummary,
  type KnowledgeSpaceResponse,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchKnowledgeSpace = (
  apiClient: ApiClient,
  spaceId: string,
): Promise<KnowledgeSpaceResponse> =>
  apiClient.get(`/api/knowledge-base/spaces/${spaceId}`)

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchKnowledgeSpacePages = (
  apiClient: ApiClient,
  spaceId: string,
): Promise<KnowledgePageSummary[]> =>
  apiClient.get<unknown>(`/api/knowledge-base/spaces/${spaceId}/page-summaries`)
    .then((data) => KnowledgePageSummarySchema.array().parse(data))
