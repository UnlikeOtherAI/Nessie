import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import type { AgentRecord } from '../../lib/api-client'
import { agentKeys } from './keys'
import { cacheTaskIdentityReferences } from '../tasks/identity-reference-cache'

/** Change one entitled row; never turn a detail read into another list's authority. */
export const cacheAgentRecord = (client: QueryClient, agentId: string, agent: AgentRecord | null): void => {
  cacheTaskIdentityReferences(client, 'agent', agentId, agent?.name ?? null)
  for (const scope of ['visible', 'all'] as const) {
    const key = scope === 'all' ? agentKeys.allScopes : agentKeys.all
    client.setQueryData<AgentRecord[]>(key, (current) => {
      if (!current) return current
      const next = agent && (scope === 'all' || !agent.systemManaged) ? agent : null
      if (!next) return current.filter((row) => row.id !== agentId)
      return current.some((row) => row.id === agentId)
        ? current.map((row) => row.id === agentId ? next : row)
        : [...current, next]
    })
  }
  // The menu is derived by useSavedProductRead from these canonical lists.
  // Detail queries also carry the content generation; only existing readers
  // are updated and the caller fences late results before reaching this code.
  const detail: QueryFilters = {
    queryKey: agentKeys.all,
    predicate: (query) => query.queryKey[1] === agentId && query.queryKey[2] === 'detail',
  }
  if (agent) client.setQueriesData<AgentRecord>(detail, () => agent)
  else void client.resetQueries(detail)
  // Server-side list filters and keyset order must be recomputed. These are
  // bounded pages, not the full catalogues used by the menu and pickers.
  void client.invalidateQueries({
    queryKey: agentKeys.all,
    predicate: (query) => typeof query.queryKey[1] === 'string' && query.queryKey[1].startsWith('{'),
  })
}
