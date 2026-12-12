import { usePagedList } from '../pagination/usePagedList'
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
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { memoryKeys } from './keys'

const agentPath = (agentId: string) => `/api/v1/agents/${encodeURIComponent(agentId)}`
const memoryPath = (agentId: string, revisionId: string) =>
  `${agentPath(agentId)}/memories/${encodeURIComponent(revisionId)}`

export const useMemoryConnection = () =>
  useApiQuery({
    path: '/api/v1/agents/memory/connection',
    queryKey: memoryKeys.connection,
    schema: MemoryConnectionStatusSchema,
  })

export const useCheckMemoryConnection = () =>
  useApiMutation({
    mutationFn: (api) => api.post('/api/v1/agents/memory/connection/check', {}, undefined, MemoryConnectionCheckSchema),
  })

export const useAgentMemorySettings = (agentId: string) =>
  useApiQuery({
    path: `${agentPath(agentId)}/memory`,
    queryKey: memoryKeys.settings(agentId),
    schema: AgentMemorySettingsSchema,
  })

export const useUpdateAgentMemorySettings = (agentId: string) =>
  useApiMutation({
    mutationFn: (api, enabled: boolean) =>
      api.put(`${agentPath(agentId)}/memory`, { enabled }, undefined, AgentMemorySettingsSchema),
    onSuccess: (settings, _vars, { queryClient }) => {
      queryClient.setQueryData(memoryKeys.settings(agentId), settings)
    },
  })

export const useAgentMemories = (
  agentId: string, scope: AgentMemoryScope, query: string, enabled: boolean,
  store: 'local' | 'remember' | 'learned' = 'remember',
) => usePagedList<AgentMemoryList['records'][number], AgentMemoryList>({
  backward: 'trail', enabled, path: `${agentPath(agentId)}/memories`, schema: AgentMemoryListSchema,
  queryKey: memoryKeys.list(agentId, scope, query, store), items: (data) => data.records,
  params: { scope, store, query }, paramPrefix: store === 'local' ? 'saved-' : store === 'learned' ? 'procedures-' : 'learned-',
  scope: `${agentId}:${scope}:${query}`, preferenceKey: store === 'local' ? 'agent-saved-preferences' : 'agent-learned-memories',
})

export const useAgentMemory = (agentId: string, revisionId: string | null) =>
  useApiQuery({
    enabled: Boolean(revisionId),
    path: memoryPath(agentId, revisionId ?? ''),
    queryKey: memoryKeys.detail(agentId, revisionId ?? 'none'),
    retry: false,
    schema: AgentMemoryDetailSchema,
  })

export const useAgentMemoryActions = (agentId: string) => {
  const invalidate = [memoryKeys.agent(agentId)] as const
  const edit = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, input: { markdown: string; revisionId: string }) => api.post(
      `${memoryPath(agentId, input.revisionId)}/revisions`,
      { markdown: input.markdown, requestId: crypto.randomUUID() },
      undefined,
      AgentMemoryEditResultSchema,
    ),
  })
  const forget = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, revisionId: string) => api.post(`${memoryPath(agentId, revisionId)}/forget`, {}),
  })
  const reliable = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, input: { revisionId: string; reliable: boolean }) =>
      api.put(`${memoryPath(agentId, input.revisionId)}/reliable`, { reliable: input.reliable }),
  })
  return { edit, forget, reliable }
}
