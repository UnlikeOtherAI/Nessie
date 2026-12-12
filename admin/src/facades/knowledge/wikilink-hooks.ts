import { useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

const WIKILINK_SUGGESTION_LIMIT = 6

interface KnowledgeSearchPassage {
  content: string
  startOffset: number
  endOffset: number
  score: number
}

export interface KnowledgeSearchHit {
  page: {
    id: string
    spaceId: string
    title: string
    summary: string | null
  }
  snippet: string
  passages?: KnowledgeSearchPassage[]
  score?: number
}

export const useWikilinkSuggestions = (query: string, enabled: boolean) => {
  const trimmed = query.trim()
  return useApiQuery<KnowledgeSearchHit[]>({
    enabled: enabled && trimmed.length > 0,
    queryFn: (api) =>
      api.post<KnowledgeSearchHit[]>('/api/knowledge-base/search', {
        query: trimmed,
        mode: 'keyword',
        limit: WIKILINK_SUGGESTION_LIMIT,
      }),
    queryKey: knowledgeKeys.wikilinkSuggestions(trimmed),
  })
}
