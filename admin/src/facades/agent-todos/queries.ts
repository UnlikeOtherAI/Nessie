import type { AgentTodoListItem, AgentTodoRecord, AgentTodoTemplateRecord } from '@nessie/schemas'
import { useApiQuery } from '../shared/api-hooks'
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
  const includeArchived = options?.includeArchived ?? false
  return useApiQuery<AgentTodoTemplateRecord[]>({
    enabled: (options?.enabled ?? true) && Boolean(agentId),
    path: `/api/v1/agents/${agentId}/todo-templates${includeArchived ? '?includeArchived=true' : ''}`,
    queryKey: agentTodoKeys.templates(agentId, includeArchived),
  })
}

export const useAgentTodos = (agentId?: string, enabled = true) =>
  useApiQuery<AgentTodoRecord[]>({
    enabled: enabled && Boolean(agentId),
    path: `/api/v1/agents/${agentId}/todos`,
    queryKey: agentTodoKeys.instances(agentId),
  })

export const useAgentTodoById = (todoId?: string, agentId?: string) =>
  useApiQuery<AgentTodoRecord>({
    enabled: Boolean(todoId),
    path: agentId ? `/api/v1/agents/${agentId}/todos/${todoId}` : `/api/v1/agents/todos/${todoId}`,
    queryKey: agentId ? agentTodoKeys.instance(agentId, todoId) : agentTodoKeys.card(todoId),
  })

export const useAgentTodoTemplateById = (agentId?: string, templateId?: string) =>
  useApiQuery<AgentTodoTemplateRecord>({
    enabled: Boolean(agentId && templateId),
    path: `/api/v1/agents/${agentId}/todo-templates/${templateId}`,
    queryKey: agentTodoKeys.template(agentId, templateId),
  })
