import { useInfiniteQuery } from '@tanstack/react-query'
import { KnowledgeSpaceResponseSchema, SAVED_REPLY_LABEL, type ApiResponse } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { KnowledgePageRecord, KnowledgeSpaceRecord, SavePageInput } from '../knowledge/hooks'
import { knowledgeKeys } from '../knowledge/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { savedReplyKeys } from './keys'

export { SAVED_REPLY_LABEL }

export const useTeamReplySpaces = (teamId: string, enabled = true) =>
  useApiQuery<KnowledgeSpaceRecord[]>({
    enabled: enabled && Boolean(teamId),
    queryFn: async (api) => {
      const spaces: KnowledgeSpaceRecord[] = []
      let cursor: string | null = null
      do {
        const page: ApiResponse<KnowledgeSpaceRecord[]> = await api.getPage(
          withQueryParams('/api/knowledge-base/spaces', { limit: 200, cursor }),
          KnowledgeSpaceResponseSchema.array(),
        )
        spaces.push(...page.data.filter((space) => space.teamId === teamId))
        cursor = page.meta?.nextCursor ?? null
      } while (cursor)
      return spaces
    },
    queryKey: savedReplyKeys.spaces(teamId),
  })

type SavedReplyHit = { page: KnowledgePageRecord; snippet: string }
type SavedReplySearchPage = { hits: SavedReplyHit[]; nextCursor: string | null }

export const useSavedReplies = (spaceId: string, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery<SavedReplySearchPage>({
    enabled: Boolean(spaceId),
    getNextPageParam: (page) => page.nextCursor,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const response = await api.postPage<SavedReplyHit[]>('/api/knowledge-base/search', {
        cursor: pageParam ?? undefined,
        labels: [SAVED_REPLY_LABEL],
        limit: 50,
        mode: 'keyword',
        query: query.trim() || undefined,
        spaceId,
      })
      return {
        hits: response.data.filter(({ page }) => page.kind === 'document'),
        nextCursor: response.meta?.nextCursor ?? null,
      }
    },
    queryKey: savedReplyKeys.search(spaceId, query),
  })
}

export const useCreateSavedReply = () =>
  useApiMutation<KnowledgePageRecord, { space: KnowledgeSpaceRecord; page: SavePageInput }>({
    invalidate: (page) => [savedReplyKeys.all, knowledgeKeys.pages(page.spaceId)],
    mutationFn: async (api, input) => {
      if (!input.space.canWrite || !input.space.teamId) {
        throw new Error('A writable team Knowledge space is required')
      }
      return api.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${input.space.id}/pages`, {
        ...input.page,
        labels: [...new Set([...(input.page.labels ?? []), SAVED_REPLY_LABEL])],
      })
    },
  })
