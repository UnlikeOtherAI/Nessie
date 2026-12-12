import { useQuery } from '@tanstack/react-query'
import type { AgentTodoListItem, AgentTodoRecord, AgentTodoTemplateRecord } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentTodoKeys } from './keys'
import { usePagedList } from '../pagination/usePagedList'

export const useAgentTodoItems = (agentId?: string, enabled = true) => usePagedList<AgentTodoListItem>({
    preferenceKey: 'agent-todos',
  enabled: enabled && Boolean(agentId),
  path: `/api/v1/agents/${agentId}/todo-items`,
  queryKey: agentTodoKeys.items(agentId),
})

export const useAgentTodoTemplates = (
  agentId?: string,
  options?: { enabled?: boolean; includeArchived?: boolean },
) => {
  const apiClient = useApiClient()
  const includeArchived = options?.includeArchived ?? false

  return useQuery<AgentTodoTemplateRecord[]>({
    placeholderData: undefined,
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
    placeholderData: undefined,
    queryKey: agentTodoKeys.instances(agentId),
    queryFn: () => apiClient.get(`/api/v1/agents/${agentId}/todos`),
    enabled: enabled && Boolean(agentId),
  })
}

export const useAgentTodoById = (todoId?: string, agentId?: string) => {
  const apiClient = useApiClient()
  return useQuery<AgentTodoRecord>({
    placeholderData: undefined,
    queryKey: agentId ? agentTodoKeys.instance(agentId, todoId) : agentTodoKeys.card(todoId),
    queryFn: () => apiClient.get(agentId
      ? `/api/v1/agents/${agentId}/todos/${todoId}`
      : `/api/v1/agents/todos/${todoId}`),
    enabled: Boolean(todoId),
  })
}

export const useAgentTodoTemplateById = (agentId?: string, templateId?: string) => {
  const apiClient = useApiClient()
  return useQuery<AgentTodoTemplateRecord>({
    placeholderData: undefined,
    queryKey: agentTodoKeys.template(agentId, templateId),
    queryFn: () => apiClient.get(`/api/v1/agents/${agentId}/todo-templates/${templateId}`),
    enabled: Boolean(agentId && templateId),
  })
}
