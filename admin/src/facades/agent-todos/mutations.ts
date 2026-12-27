import type {
  AgentTodoRecord,
  AgentTodoStepStatus,
  AgentTodoTemplateRecord,
  AgentTodoTemplateStepInput,
  AgentTodoTemplateStatus,
} from '@nessie/schemas'
import { useApiMutation } from '../shared/api-hooks'
import { agentTodoKeys } from './keys'

const templateKeys = (agentId: string) => [
  agentTodoKeys.items(agentId),
  agentTodoKeys.template(agentId),
  agentTodoKeys.templates(agentId, false),
  agentTodoKeys.templates(agentId, true),
] as const

const todoKeys = (agentId: string, todoId: string) => [
  agentTodoKeys.instances(agentId),
  agentTodoKeys.items(agentId),
  agentTodoKeys.card(todoId),
] as const

export const useCreateAgentTodoTemplate = () =>
  useApiMutation<AgentTodoTemplateRecord, {
    agentId: string
    description?: string | null
    name: string
    status?: Exclude<AgentTodoTemplateStatus, 'archived'>
    steps: AgentTodoTemplateStepInput[]
    visibility?: 'private' | 'team'
  }>({
    invalidate: (_data, input) => templateKeys(input.agentId),
    mutationFn: (api, { agentId, ...body }) => api.post(`/api/v1/agents/${agentId}/todo-templates`, body),
  })

export const useUpdateAgentTodoTemplate = () =>
  useApiMutation<AgentTodoTemplateRecord, {
    agentId: string
    description?: string | null
    name?: string
    steps?: AgentTodoTemplateStepInput[]
    templateId: string
    version: number
  }>({
    invalidate: (_data, input) => templateKeys(input.agentId),
    mutationFn: (api, { agentId, templateId, ...body }) =>
      api.put(`/api/v1/agents/${agentId}/todo-templates/${templateId}`, body),
    onError: (_error, input, { queryClient }) => {
      for (const queryKey of templateKeys(input.agentId)) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })

export const useArchiveAgentTodoTemplate = () =>
  useApiMutation<AgentTodoTemplateRecord, { agentId: string; templateId: string }>({
    invalidate: (_data, input) => templateKeys(input.agentId),
    mutationFn: (api, { agentId, templateId }) =>
      api.post(`/api/v1/agents/${agentId}/todo-templates/${templateId}/archive`, {}),
  })

export const useCreateAgentTodo = () =>
  useApiMutation<AgentTodoRecord, { agentId: string; visibility?: 'private' | 'team' } & (
    | { templateId: string; title?: never; steps?: never }
    | { title: string; steps: AgentTodoTemplateStepInput[]; templateId?: never }
  )>({
    invalidate: (data, input) => todoKeys(input.agentId, data.id),
    mutationFn: (api, { agentId, ...body }) => api.post(`/api/v1/agents/${agentId}/todos`, body),
  })

export const useUpdateAgentTodoStep = () =>
  useApiMutation<AgentTodoRecord, {
    agentId: string
    note?: string | null
    status: AgentTodoStepStatus
    stepKey: string
    todoId: string
  }>({
    invalidate: (_data, input) => todoKeys(input.agentId, input.todoId),
    mutationFn: (api, { agentId, stepKey, todoId, ...body }) =>
      api.post(`/api/v1/agents/${agentId}/todos/${todoId}/steps/${stepKey}`, body),
  })

export const useCancelAgentTodo = () =>
  useApiMutation<AgentTodoRecord, { agentId: string; todoId: string }>({
    waitForInvalidation: true,
    invalidate: (_data, input) => todoKeys(input.agentId, input.todoId),
    mutationFn: (api, { agentId, todoId }) => api.post(`/api/v1/agents/${agentId}/todos/${todoId}/cancel`, {}),
  })

export const useRunAgentTodo = () =>
  useApiMutation<unknown, { agentId: string; channelId: string; todoId: string }>({
    waitForInvalidation: true,
    invalidate: (_data, input) => todoKeys(input.agentId, input.todoId),
    mutationFn: (api, { agentId, channelId, todoId }) =>
      api.post(`/api/v1/agents/${agentId}/todos/${todoId}/run`, { channelId }),
  })
