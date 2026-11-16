import { agentSkillsTabKeys } from './keys'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { AgentSkillsTabSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { paginationKeys } from '../../lib/query-keys'
import { usePageSizePreference } from '../pagination/usePageSizePreference'
import { validPageSize } from '../pagination/page-size-preference'

export const useAgentSkillsTab = (agentId: string) => {
  const api = useApiClient(), cache = useQueryClient(), [params] = useSearchParams()
  const [preferred] = usePageSizePreference('agent-skills', { defaultSize: 20, maxPageSize: 20 })
  const limit = validPageSize(params.get('skillslimit'), 20) ?? preferred
  const query = params.get('skillQuery') || undefined, categoryId = params.get('skillCategory') || undefined
  const scope = `${agentId}:${query ?? ''}:${categoryId ?? ''}`
  const cursor = params.get('skillsscope') === scope ? params.get('skillscursor') ?? undefined : undefined
  return useQuery({ queryKey: agentSkillsTabKeys.ready(agentId), staleTime: Infinity,
    queryFn: async () => {
      // Global gap recovery refreshes the resource keys, not this completed receipt.
      if (cache.getQueryData(agentSkillsTabKeys.ready(agentId))) return true
      const search = new URLSearchParams({ limit: String(limit), ...(query ? { query } : {}),
        ...(categoryId ? { categoryId } : {}), ...(cursor ? { cursor } : {}) })
      const data = await api.get(`/api/agents/${agentId}/page/skills?${search}`, AgentSkillsTabSchema)
      cache.setQueryData(agentKeys.skills(agentId), data.policy)
      if (data.categories) cache.setQueryData(agentKeys.skillCategories(agentId),
        data.categories.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)))
      if (data.catalogue) cache.setQueryData(paginationKeys.page(agentKeys.skillCatalogue(agentId),
        JSON.stringify({ query, categoryId }),
        cursor, 'forward', limit), data.catalogue)
      return true
    } })
}
