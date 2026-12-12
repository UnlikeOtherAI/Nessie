import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { AgentTodoRecord, AgentTodoTemplateRecord } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentTodoKeys } from './keys'

export const useAgentTodoTemplates = (
  agentId?: string,
  options?: { enabled?: boolean; includeArchived?: boolean },
) => {
  const apiClient = useApiClient()
  const includeArchived = options?.includeArchived ?? false

  return useQuery<AgentTodoTemplateRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: agentTodoKeys.templates(agentId, includeArchived),
    queryFn: () => apiClient.get(
      `/api/v1/agents/${agentId}/todo-templates${includeArchived ? '?includeArchived=true' : ''}`,
    ),
    enabled: (options?.enabled ?? true) && Boolean(agentId),
  })
}

export const useAgentTodos = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<AgentTodoRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: agentTodoKeys.instances(agentId),
    queryFn: () => apiClient.get(`/api/v1/agents/${agentId}/todos`),
    enabled: enabled && Boolean(agentId),
  })
}

export const useAgentTodoById = (todoId?: string) => {
  const apiClient = useApiClient()
  return useQuery<AgentTodoRecord>({
    placeholderData: keepPreviousData,
    queryKey: agentTodoKeys.card(todoId),
    queryFn: () => apiClient.get(`/api/v1/agents/todos/${todoId}`),
    enabled: Boolean(todoId),
  })
}
