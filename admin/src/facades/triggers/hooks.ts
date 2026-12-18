import type { QueryClient } from '@tanstack/react-query'
import {
  AgentDoneTriggerRecordSchema,
  type AgentDoneTriggerRecord,
  type AgentTriggerMachineAccessEffect,
  type MailAutomationSettings,
  type TriggerConversationChoice,
} from '@nessie/schemas'
import type {
  AgentTriggerActivityRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
} from '../../lib/api-client'
import { accountKeys } from '../accounts/keys'
import { agentKeys } from '../agents/keys'
import { dashboardKeys } from '../dashboards/keys'
import { usePagedList } from '../pagination/usePagedList'
import { runKeys } from '../runs/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { standingPolicyKeys } from '../standing-policies/keys'
import { taskKeys } from '../tasks/keys'
import { workflowKeys } from '../workflows/keys'
import { triggerKeys } from './keys'

export type SavedAgentTrigger = AgentTriggerRecord & { machineAccess?: AgentTriggerMachineAccessEffect }

const isDashboardTriggerList = (query: { queryKey: readonly unknown[] }): boolean =>
  query.queryKey[0] === dashboardKeys.all[0] && query.queryKey[2] === 'triggers'

const invalidateTriggerViews = (client: QueryClient, changedTriggerId?: string) => {
  void client.invalidateQueries({ queryKey: triggerKeys.all })
  void client.invalidateQueries({ queryKey: agentKeys.all })
  void client.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
  void client.invalidateQueries({ queryKey: taskKeys.workAll })
  void client.invalidateQueries({ predicate: isDashboardTriggerList })
  if (changedTriggerId) {
    void client.invalidateQueries({
      queryKey: accountKeys.mailAutomationAll,
      predicate: (query) => {
        const settings = query.state.data as MailAutomationSettings | undefined
        return !settings || Object.values(settings.readerStates ?? {}).some(
          (reader) => reader.triggerId === changedTriggerId,
        )
      },
    })
  }
}

export const useInputEvidence = (triggerId: string, deliveryId: string) =>
  useApiQuery<{ body: string }>({
    path: '/api/v1/workflows/triggers/' + triggerId + '/history/' + deliveryId + '/evidence',
    queryKey: triggerKeys.evidence(triggerId, deliveryId),
    gcTime: 0, retry: false,
  })

export const useTriggers = (enabled = true) =>
  useApiQuery<AgentTriggerRecord[]>({
    enabled,
    path: '/api/v1/workflows/triggers',
    queryKey: triggerKeys.all,
  })

export const useTrigger = (triggerId?: string, enabled = true) =>
  useApiQuery<AgentTriggerRecord>({
    enabled: enabled && Boolean(triggerId),
    keepPrevious: true,
    path: `/api/v1/workflows/triggers/${triggerId}`,
    queryKey: triggerKeys.detail(triggerId),
  })

export const useAgentTriggers = (agentId?: string, enabled = true) =>
  useApiQuery<AgentTriggerRecord[]>({
    enabled: enabled && Boolean(agentId),
    keepPrevious: true,
    path: `/api/v1/workflows/agents/${agentId}/triggers?state=live`,
    queryKey: agentKeys.triggers(agentId),
  })

export const useAgentDoneTriggers = (
  agentId: string | undefined,
  options: { enabled?: boolean; threadId?: string } = {},
) =>
  usePagedList<AgentDoneTriggerRecord>({
    enabled: (options.enabled ?? true) && Boolean(agentId),
    paramPrefix: 'done-',
    params: options.threadId ? { threadId: options.threadId } : {},
    path: `/api/v1/workflows/agents/${agentId}/triggers/done`,
    preferenceKey: 'agent-done-triggers',
    queryKey: triggerKeys.agentDone(agentId),
    schema: AgentDoneTriggerRecordSchema.array(),
    scope: options.threadId ? `${agentId}:${options.threadId}` : agentId,
  })

export const TRIGGER_ACTIVITY_IDLE_POLL_MS = 30_000
export const TRIGGER_ACTIVITY_RUNNING_POLL_MS = 3_000

const hasRunningTriggers = (activity: AgentTriggerActivityRecord[]): boolean =>
  activity.some((entry) => entry.running.length > 0)

export const useAgentTriggerActivity = (agentId?: string, enabled = true) =>
  useApiQuery<AgentTriggerActivityRecord[]>({
    enabled: enabled && Boolean(agentId),
    keepPrevious: true,
    path: `/api/v1/workflows/agents/${agentId}/triggers/activity?state=live`,
    queryKey: agentKeys.triggerActivity(agentId),
    refetchInterval: (query) =>
      hasRunningTriggers(query.state.data ?? []) ? TRIGGER_ACTIVITY_RUNNING_POLL_MS : TRIGGER_ACTIVITY_IDLE_POLL_MS,
  })

export const useTriggerHistory = (triggerId?: string, limit = 10) =>
  useApiQuery<AgentTriggerDeliveryRecord[]>({
    enabled: Boolean(triggerId),
    keepPrevious: true,
    path: `/api/v1/workflows/triggers/${triggerId}/history?limit=${limit}`,
    queryKey: triggerKeys.history(triggerId, limit),
  })

export const useTriggerDeliveries = (triggerId?: string) =>
  usePagedList<AgentTriggerDeliveryRecord>({
    enabled: Boolean(triggerId),
    path: `/api/v1/workflows/triggers/${triggerId}/history`,
    queryKey: triggerKeys.history(triggerId, 0),
    scope: triggerId,
    preferenceKey: 'trigger-deliveries',
  })

export const useCreateAgentTrigger = () =>
  useApiMutation({
    mutationFn: (
      api,
      { agentId, ...body }: {
        agentId: string
        webhookSigningSecret?: string
        type: AgentTriggerRecord['type']
        name?: string
        description?: string
        enabled?: boolean
        config?: Record<string, unknown>
        nextRunAt?: string
        targetChannelId?: string
        targetThreadId?: string
        visibility?: AgentTriggerRecord['visibility']
        /** In an agent's DM with one person: a conversation of its own, or the thread named. */
        conversation?: TriggerConversationChoice
      },
    ) => api.post<AgentTriggerRecord>(`/api/v1/workflows/agents/${agentId}/triggers`, body),
    onSuccess: (_data, variables, { queryClient }) => {
      invalidateTriggerViews(queryClient)
      void queryClient.invalidateQueries({ queryKey: agentKeys.triggers(variables.agentId) })
    },
  })

const useTriggerAction = (action: 'pause' | 'resume') =>
  useApiMutation({
    mutationFn: (api, triggerId: string) => api.post(`/api/v1/workflows/triggers/${triggerId}/${action}`),
    onSuccess: (_saved, triggerId, { queryClient }) => invalidateTriggerViews(queryClient, triggerId),
  })

export const usePauseTrigger = () => useTriggerAction('pause')
export const useResumeTrigger = () => useTriggerAction('resume')

export const useReauthorizeTrigger = () =>
  useApiMutation({
    mutationFn: (api, input: { takeOver?: boolean; triggerId: string }) =>
      api.post(`/api/v1/workflows/triggers/${input.triggerId}/reauthorize`, {
        ...(input.takeOver === undefined ? {} : { takeOver: input.takeOver }),
      }),
    onSuccess: (_saved, input, { queryClient }) => invalidateTriggerViews(queryClient, input.triggerId),
  })

export const useIssueWebhookSecret = () =>
  useApiMutation({
    mutationFn: (api, triggerId: string) => api.post<{ secret: string }>(`/api/v1/workflows/triggers/${triggerId}/webhook-secret`),
    onSuccess: (_issued, triggerId, { queryClient }) => invalidateTriggerViews(queryClient, triggerId),
  })

export const useUpdateTrigger = () =>
  useApiMutation({
    mutationFn: (
      api,
      { triggerId, ...body }: {
        triggerId: string
        webhookSigningSecret?: string
        name?: string | null
        description?: string | null
        enabled?: boolean
        status?: AgentTriggerRecord['status']
        config?: Record<string, unknown>
        nextRunAt?: string | null
        targetChannelId?: string | null
        targetThreadId?: string | null
        visibility?: AgentTriggerRecord['visibility']
      },
    ) => api.put<SavedAgentTrigger>(`/api/v1/workflows/triggers/${triggerId}`, body),
    onSuccess: (saved, _v, { queryClient }) => {
      invalidateTriggerViews(queryClient, saved.id)
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
      if (saved.machineAccess) void queryClient.invalidateQueries({ queryKey: standingPolicyKeys.all })
    },
  })

export const useDeleteTrigger = () =>
  useApiMutation({
    mutationFn: (api, triggerId: string) => api.delete(`/api/v1/workflows/triggers/${triggerId}`),
    onSuccess: (_deleted, triggerId, { queryClient }) => invalidateTriggerViews(queryClient, triggerId),
  })

export const useCreateWorkflowInstallationTrigger = () =>
  useApiMutation({
    mutationFn: (
      api,
      { installationId, ...body }: {
        installationId: string
        type: AgentTriggerRecord['type']
        name?: string
        description?: string
        enabled?: boolean
        config?: Record<string, unknown>
        nextRunAt?: string
      },
    ) => api.post<AgentTriggerRecord>(`/api/v1/workflows/workflow-installations/${installationId}/triggers`, body),
    invalidate: (_d, variables) => [triggerKeys.all, workflowKeys.installationTriggers(variables.installationId)],
  })

export const useFireTrigger = () =>
  useApiMutation({
    mutationFn: (api, input: { payload?: unknown; prompt?: string; triggerId: string }) =>
      api.post(`/api/v1/workflows/triggers/${input.triggerId}/fire`, {
        dedupeKey: crypto.randomUUID(),
        payload: input.payload,
        prompt: input.prompt,
      }),
    onSuccess: (_d, _v, { queryClient }) => {
      invalidateTriggerViews(queryClient)
      void queryClient.invalidateQueries({ queryKey: runKeys.all })
    },
  })
