import { withQueryParams } from '../../lib/url'
import { useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageKind } from './hooks'
import { knowledgeKeys } from './keys'

export type RecentKnowledgePage = {
  id: string
  spaceId: string
  spaceName: string
  title: string
  kind: KnowledgePageKind
  status: 'draft' | 'published' | 'archived'
  updatedAt: string
}

export const useProjectRecentPages = (projectId?: string, limit = 5) =>
  useApiQuery<RecentKnowledgePage[]>({
    enabled: Boolean(projectId),
    keepPrevious: true,
    path: withQueryParams('/api/knowledge-base/recent-pages', { projectId: projectId ?? '', limit }),
    queryKey: knowledgeKeys.recentPages(projectId, limit),
  })
