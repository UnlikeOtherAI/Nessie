import { usePagedList } from '../pagination/usePagedList'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AgentMemoryDetailSchema,
  AgentMemoryEditResultSchema,
  AgentMemoryListSchema,
  AgentMemorySettingsSchema,
  MemoryConnectionCheckSchema,
  MemoryConnectionStatusSchema,
  type AgentMemoryList,
  type AgentMemoryScope,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { memoryKeys } from './keys'

/**
 * The Memories view and the memory service connection
 * (docs/standards/agent-memories.md). Every read is the signed-in person's
 * own: no memory is cached under another person's or team's key.
 */

const agentPath = (agentId: string) => `/api/v1/agents/${encodeURIComponent(agentId)}`
const memoryPath = (agentId: string, revisionId: string) =>
  `${agentPath(agentId)}/memories/${encodeURIComponent(revisionId)}`

export const useMemoryConnection = () => {
  const client = useApiClient()
  return useQuery({
    queryFn: () => client.get('/api/v1/agents/memory/connection', MemoryConnectionStatusSchema),
    queryKey: memoryKeys.connection,
  })
}

/** Check connection: one read and one write as the person; never cached. */
export const useCheckMemoryConnection = () => {
  const client = useApiClient()
  return useMutation({
    mutationFn: () => client.post('/api/v1/agents/memory/connection/check', {}, undefined, MemoryConnectionCheckSchema),
  })
}

export const useAgentMemorySettings = (agentId: string) => {
  const client = useApiClient()
  return useQuery({
    placeholderData: undefined,
    queryFn: () => client.get(`${agentPath(agentId)}/memory`, AgentMemorySettingsSchema),
    queryKey: memoryKeys.settings(agentId),
  })
}

export const useUpdateAgentMemorySettings = (agentId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (enabled: boolean) =>
      client.put(`${agentPath(agentId)}/memory`, { enabled }, undefined, AgentMemorySettingsSchema),
    onSuccess: (settings) => cache.setQueryData(memoryKeys.settings(agentId), settings),
  })
}

/** One scope's memories, a page at a time; the first page leads with the person's card. */
export const useAgentMemories = (
  agentId: string, scope: AgentMemoryScope, query: string, enabled: boolean,
  store: 'local' | 'remember' | 'learned' = 'remember',
) => {
  return usePagedList<AgentMemoryList['records'][number], AgentMemoryList>({
    backward: 'trail', enabled, path: `${agentPath(agentId)}/memories`, schema: AgentMemoryListSchema,
    queryKey: memoryKeys.list(agentId, scope, query, store), items: (data) => data.records,
    params: { scope, store, query }, paramPrefix: store === 'local' ? 'saved-' : store === 'learned' ? 'procedures-' : 'learned-',
    scope: `${agentId}:${scope}:${query}`, preferenceKey: store === 'local' ? 'agent-saved-preferences' : 'agent-learned-memories',
  })
}

export const useAgentMemory = (agentId: string, revisionId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(revisionId),
    placeholderData: undefined,
    queryFn: () => client.get(memoryPath(agentId, revisionId ?? ''), AgentMemoryDetailSchema),
    queryKey: memoryKeys.detail(agentId, revisionId ?? 'none'),
    retry: false,
  })
}

export const useAgentMemoryActions = (agentId: string) => {
  const client = useApiClient()
  const cache = useQueryClient()
  const refresh = () => cache.invalidateQueries({ queryKey: memoryKeys.agent(agentId) })
  const edit = useMutation({
    mutationFn: (input: { markdown: string; revisionId: string }) => client.post(
      `${memoryPath(agentId, input.revisionId)}/revisions`,
      { markdown: input.markdown, requestId: crypto.randomUUID() },
      undefined,
      AgentMemoryEditResultSchema,
    ),
    onSuccess: refresh,
  })
  const forget = useMutation({
    mutationFn: (revisionId: string) => client.post(`${memoryPath(agentId, revisionId)}/forget`, {}),
    onSuccess: refresh,
  })
  const reliable = useMutation({
    mutationFn: (input: { revisionId: string; reliable: boolean }) => client.put(
      `${memoryPath(agentId, input.revisionId)}/reliable`, { reliable: input.reliable }),
    onSuccess: refresh,
  })
  return { edit, forget, reliable }
}
