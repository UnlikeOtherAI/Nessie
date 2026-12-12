import { useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export type KnowledgeBacklink = {
  pageId: string
  title: string
  spaceId: string
  snippet: string | null
}

export const useKnowledgeBacklinks = (pageId?: string) =>
  useApiQuery<KnowledgeBacklink[]>({
    enabled: Boolean(pageId),
    path: `/api/knowledge-base/pages/${pageId}/backlinks`,
    placeholderData: undefined,
    queryKey: knowledgeKeys.backlinks(pageId),
  })
