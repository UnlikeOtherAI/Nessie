import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { usePagedList } from '../pagination/usePagedList'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { AgentTriggerMachineAccessEffect } from '@nessie/schemas'
import type {
  AgentTriggerActivityRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
} from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { runKeys } from '../runs/keys'
import { standingPolicyKeys } from '../standing-policies/keys'
import { taskKeys } from '../tasks/keys'
import { workflowKeys } from '../workflows/keys'
import { triggerKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * A saved trigger, and — for a ticket trigger holding standing machine access
 * — what the save did to that access (`PUT /api/triggers/:triggerId`).
 */
export type SavedAgentTrigger = AgentTriggerRecord & { machineAccess?: AgentTriggerMachineAccessEffect }

export const useTriggers = (enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(triggerKeys.all, enabled)
  return useQuery<AgentTriggerRecord[]>({
    queryKey: triggerKeys.all,
    queryFn: () => apiClient.get('/api/triggers'),
    enabled: layerEnabled,
  })
}

/**
 * One trigger by id, for its page when the viewer cannot read the organisation-management
 * list: a ticket trigger's author reaches its Machine access section this way.
 */
export const useTrigger = (triggerId?: string, enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(triggerKeys.detail(triggerId), enabled && Boolean(triggerId))
  return useQuery<AgentTriggerRecord>({
    queryKey: triggerKeys.detail(triggerId),
    queryFn: () => apiClient.get(`/api/triggers/${triggerId}`),
    enabled: layerEnabled,
    placeholderData: keepPreviousData,
  })
}

export const useAgentTriggers = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(agentKeys.triggers(agentId), enabled && Boolean(agentId))
  return useQuery<AgentTriggerRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.triggers(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/triggers`),
    enabled: layerEnabled,
  })
}

/**
 * How often the live read repeats. Idle triggers change on a human timescale,
 * so the list is quiet until something is actually executing; once it is, the
 * spinner has to stop by itself when the run ends, which is what the fast
 * cadence buys. There is no run-status realtime event to subscribe to today —
 * `runScopes` publishes on cancel only — so this polls, deliberately and only
 * while the tab is open and something is running.
 */
export const TRIGGER_ACTIVITY_IDLE_POLL_MS = 30_000
export const TRIGGER_ACTIVITY_RUNNING_POLL_MS = 3_000

const hasRunningTriggers = (activity: AgentTriggerActivityRecord[]): boolean =>
  activity.some((entry) => entry.running.length > 0)

export const useAgentTriggerActivity = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(agentKeys.triggerActivity(agentId), enabled && Boolean(agentId))
  return useQuery<AgentTriggerActivityRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.triggerActivity(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/triggers/activity`),
    enabled: layerEnabled,
    refetchInterval: (query) =>
      hasRunningTriggers(query.state.data ?? [])
        ? TRIGGER_ACTIVITY_RUNNING_POLL_MS
        : TRIGGER_ACTIVITY_IDLE_POLL_MS,
  })
}

export const useTriggerHistory = (triggerId?: string, limit = 10) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(triggerKeys.history(triggerId, limit), Boolean(triggerId))
  return useQuery<AgentTriggerDeliveryRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: triggerKeys.history(triggerId, limit),
    queryFn: () => apiClient.get(`/api/triggers/${triggerId}/history?limit=${limit}`),
    enabled: layerEnabled,
  })
}

/** The complete history belongs to the trigger page; small agent previews keep their bounded read. */
export const useTriggerDeliveries = (triggerId?: string) => usePagedList<AgentTriggerDeliveryRecord>({
  enabled: Boolean(triggerId), path: `/api/triggers/${triggerId}/history`,
  queryKey: triggerKeys.history(triggerId, 0), scope: triggerId, preferenceKey: 'trigger-deliveries',
})

export const useCreateAgentTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      agentId: string
      type: AgentTriggerRecord['type']
      name?: string
      description?: string
      enabled?: boolean
      config?: Record<string, unknown>
      nextRunAt?: string
      targetChannelId?: string
      targetThreadId?: string
    }) =>
      apiClient.post<AgentTriggerRecord>(`/api/agents/${input.agentId}/triggers`, {
        type: input.type,
        name: input.name,
        description: input.description,
        enabled: input.enabled,
        config: input.config,
        nextRunAt: input.nextRunAt,
        targetChannelId: input.targetChannelId,
        targetThreadId: input.targetThreadId,
      }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
      void queryClient.invalidateQueries({
        queryKey: agentKeys.triggers(variables.agentId),
      })
    },
  })
}

export const usePauseTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (triggerId: string) => apiClient.post(`/api/triggers/${triggerId}/pause`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
    },
  })
}

export const useResumeTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (triggerId: string) => apiClient.post(`/api/triggers/${triggerId}/resume`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
    },
  })
}

/**
 * Put a schedule back to work after its captured identity stopped verifying.
 *
 * `takeOver` is the owner's explicit "run this as me instead"; without it the
 * server refuses to re-point a schedule at a different team, because that
 * would move its billing attribution as a side effect of a repair click.
 */
export const useReauthorizeTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { takeOver?: boolean; triggerId: string }) =>
      apiClient.post(`/api/triggers/${input.triggerId}/reauthorize`, {
        ...(input.takeOver === undefined ? {} : { takeOver: input.takeOver }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
    },
  })
}

export const useUpdateTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      triggerId: string
      name?: string | null
      description?: string | null
      enabled?: boolean
      status?: AgentTriggerRecord['status']
      config?: Record<string, unknown>
      nextRunAt?: string | null
      targetChannelId?: string | null
      targetThreadId?: string | null
    }) => {
      const { triggerId, ...body } = input
      return apiClient.put<SavedAgentTrigger>(`/api/triggers/${triggerId}`, body)
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
      // A save that paused or lowered machine access moves the section that shows it.
      if (saved.machineAccess) void queryClient.invalidateQueries({ queryKey: standingPolicyKeys.all })
    },
  })
}

export const useDeleteTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (triggerId: string) => apiClient.delete(`/api/triggers/${triggerId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
    },
  })
}

export const useCreateWorkflowInstallationTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      installationId: string
      type: AgentTriggerRecord['type']
      name?: string
      description?: string
      enabled?: boolean
      config?: Record<string, unknown>
      nextRunAt?: string
    }) =>
      apiClient.post<AgentTriggerRecord>(
        `/api/workflow-installations/${input.installationId}/triggers`,
        {
          type: input.type,
          name: input.name,
          description: input.description,
          enabled: input.enabled,
          config: input.config,
          nextRunAt: input.nextRunAt,
        },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.installationTriggers(variables.installationId),
      })
    },
  })
}

export const useFireTrigger = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { payload?: unknown; prompt?: string; triggerId: string }) =>
      apiClient.post(`/api/triggers/${input.triggerId}/fire`, {
        dedupeKey: crypto.randomUUID(),
        payload: input.payload,
        prompt: input.prompt,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: triggerKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.boardWorkAll })
      void queryClient.invalidateQueries({ queryKey: runKeys.all })
    },
  })
}
