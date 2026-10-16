import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { WorkflowInstallationRecordSchema, WorkflowInstallationSelectorSchema,
  type WorkflowInstallationSelector } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import type {
  AgentTriggerRecord,
  WorkflowInstallationRecord,
  WorkflowRunDetail,
  WorkflowRunRecord,
  WorkflowStepSamplesRecord,
  WorkflowTemplateRecord,
} from '../../lib/api-client'
import { workflowKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { readWorkflowInventory } from './inventory'
import { usePagedList } from '../pagination/usePagedList'

const ACTIVE_RUN_REFETCH_MS = 1500

/** One visible bounded page stays current only while its projected work is active. */
export const useChannelWorkflowInstallations = (channelId: string) =>
  usePagedList<WorkflowInstallationRecord>({
    preferenceKey: 'channel-automations', paramPrefix: 'automations-', scope: channelId,
    path: '/api/workflow-installations', params: { channelId }, queryKey: workflowKeys.installationsForChannel(channelId),
    schema: WorkflowInstallationRecordSchema.array(),
    refetchInterval: query => query.state.status === 'error' ? false
      : query.state.data?.data.some(row => row.latestRun?.status === 'pending' || row.latestRun?.status === 'running')
        ? ACTIVE_RUN_REFETCH_MS : false,
  })

/** The root list and a visible owning column observe one bounded template page. */
export const useWorkflowTemplatesPage = (enabled = true) =>
  usePagedList<WorkflowTemplateRecord>({ preferenceKey: 'workflow-templates', enabled,
    paramPrefix: 'templates-', path: '/api/workflows', queryKey: workflowKeys.templates,
  })

/** One canonical page, observed by its visible column and passive composition readers. */
export const useWorkflowTemplateInstallations = (workflowTemplateId?: string, enabled = true) =>
  usePagedList<WorkflowInstallationRecord>({ preferenceKey: 'workflow-installations',
    enabled: enabled && Boolean(workflowTemplateId), params: { workflowTemplateId },
    paramPrefix: 'installations-', scope: workflowTemplateId,
    path: '/api/workflow-installations', queryKey: workflowKeys.installationLists,
  })

/**
 * Trigger setup needs a complete catalogue. Preserve metadata while following
 * its bounded pages; failure is never represented as a partial option set.
 */
export const useWorkflowTemplates = (enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(workflowKeys.templates, enabled)
  return useQuery<WorkflowTemplateRecord[]>({
    queryKey: workflowKeys.templates,
    queryFn: () => readWorkflowInventory<WorkflowTemplateRecord>(apiClient, '/api/workflows'),
    enabled: layerEnabled,
  })
}

export const useWorkflowTemplate = (
  workflowTemplateId?: string,
  enabled = true,
) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(workflowKeys.template(workflowTemplateId), enabled && Boolean(workflowTemplateId))
  return useQuery<WorkflowTemplateRecord>({
    placeholderData: keepPreviousData,
    queryKey: workflowKeys.template(workflowTemplateId),
    queryFn: () => apiClient.get(`/api/workflows/${workflowTemplateId}`),
    enabled: layerEnabled,
  })
}

/** Resolve an explicit URL selection outside the current page, without enlarging that page. */
export const useWorkflowInstallation = (selection: Partial<WorkflowInstallationSelector>, enabled = true) => {
  const apiClient = useApiClient()
  const layerEnabled = useLayerRead(
    workflowKeys.installation(selection.installationId, selection.workflowTemplateId),
    enabled && Boolean(selection.installationId && selection.workflowTemplateId),
  )
  return useQuery<WorkflowInstallationRecord | null>({
    queryKey: workflowKeys.installation(selection.installationId, selection.workflowTemplateId),
    queryFn: async () => {
      const selector = WorkflowInstallationSelectorSchema.parse(selection)
      const params = new URLSearchParams({ ...selector, limit: '1' })
      const page = await apiClient.getPage<WorkflowInstallationRecord[]>(`/api/workflow-installations?${params}`,
        WorkflowInstallationRecordSchema.array())
      return page.data.find(row => row.id === selector.installationId
        && row.workflowTemplateId === selector.workflowTemplateId) ?? null
    },
    enabled: layerEnabled,
  })
}

export const useCreateWorkflowTemplate = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      bindingSchema?: unknown
      description?: string
      graph: WorkflowTemplateRecord['graph']
      name: string
      requiredEnvironmentTemplateIds?: string[]
      triggers?: unknown
      variableSchema?: unknown
    }) => apiClient.post<WorkflowTemplateRecord>('/api/workflows', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.templates })
    },
  })
}

export const useUpdateWorkflowTemplate = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      workflowTemplateId: string
      bindingSchema?: unknown
      description?: string
      graph: WorkflowTemplateRecord['graph']
      name: string
      requiredEnvironmentTemplateIds?: string[]
      triggers?: unknown
      variableSchema?: unknown
      // The template version the designer hydrated from. Sent as `If-Match`, so
      // an auto-save that lost a race is refused (409
      // WORKFLOW_TEMPLATE_VERSION_CONFLICT) instead of taking the graph over.
      expectedVersion?: number
    }) => {
      const { expectedVersion, workflowTemplateId, ...body } = input
      return apiClient.put<WorkflowTemplateRecord>(
        `/api/workflows/${workflowTemplateId}`,
        body,
        expectedVersion === undefined ? undefined : { 'if-match': String(expectedVersion) },
      )
    },
    onSuccess: (workflow) => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.templates })
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.template(workflow.id),
      })
    },
  })
}

export const useWorkflowInstallations = (enabled = true, channelId?: string) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(workflowKeys.installationsForChannel(channelId), enabled)
  return useQuery<WorkflowInstallationRecord[]>({
    queryKey: workflowKeys.installationsForChannel(channelId),
    queryFn: () => readWorkflowInventory<WorkflowInstallationRecord>(apiClient, '/api/workflow-installations',
      channelId ? { channelId } : {}),
    enabled: layerEnabled,
  })
}

// W29: cross-installation "what failed" feed for the triage surface.
export const useFailedWorkflowRuns = (enabled = true) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(workflowKeys.failedRuns, enabled)
  return useQuery<WorkflowRunRecord[]>({
    queryKey: workflowKeys.failedRuns,
    queryFn: () => apiClient.get('/api/workflow-runs?status=failed'),
    enabled: layerEnabled,
  })
}

export const useUpdateWorkflowInstallation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      installationId: string
      status?: WorkflowInstallationRecord['status']
    }) => {
      const { installationId, ...body } = input
      return apiClient.patch<WorkflowInstallationRecord>(
        `/api/workflow-installations/${installationId}`,
        body,
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
    },
  })
}

export const useInstallWorkflowTemplate = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      workflowTemplateId: string
      active?: boolean
      channelId?: string
      config?: Record<string, unknown>
      resolvedBindings?: Record<string, unknown>
      status?: WorkflowInstallationRecord['status']
    }) => {
      const { workflowTemplateId, ...body } = input
      return apiClient.post<WorkflowInstallationRecord>(
        `/api/workflows/${workflowTemplateId}/install`,
        body,
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
      void queryClient.invalidateQueries({ queryKey: workflowKeys.templates })
    },
  })
}

export const useWorkflowInstallationRuns = (
  installationId?: string,
  enabled = true,
) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(workflowKeys.installationRuns(installationId), enabled && Boolean(installationId))
  return useQuery<WorkflowRunRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: workflowKeys.installationRuns(installationId),
    queryFn: () =>
      apiClient.get(`/api/workflow-installations/${installationId}/runs`),
    enabled: layerEnabled,
  })
}

// §5 stepSamples: the last successful test run's redacted per-step output,
// served by the owner-gated route. 404 (no samples yet) reads as "nothing
// persisted" rather than an error state in the inspector.
export const useWorkflowStepSamples = (
  workflowTemplateId?: string,
  enabled = true,
) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(
    workflowKeys.templateStepSamples(workflowTemplateId), enabled && Boolean(workflowTemplateId),
  )
  return useQuery<WorkflowStepSamplesRecord | null>({
    placeholderData: keepPreviousData,
    queryKey: workflowKeys.templateStepSamples(workflowTemplateId),
    queryFn: async () => {
      try {
        return await apiClient.get<WorkflowStepSamplesRecord>(
          `/api/workflows/${workflowTemplateId}/step-samples`,
        )
      } catch {
        return null
      }
    },
    enabled: layerEnabled,
  })
}

export const useRecordWorkflowStepSamples = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      stepOutputs: Record<string, unknown>
      workflowInstallationId: string
      workflowRunId: string
      workflowTemplateId: string
    }) =>
      apiClient.post<{ result: string }>(
        `/api/workflows/${input.workflowTemplateId}/step-samples`,
        {
          stepOutputs: input.stepOutputs,
          workflowInstallationId: input.workflowInstallationId,
          workflowRunId: input.workflowRunId,
        },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.templateStepSamples(variables.workflowTemplateId),
      })
    },
  })
}

export const useWorkflowInstallationTriggers = (
  installationId?: string,
  enabled = true,
) => {
  const apiClient = useApiClient()

  const layerEnabled = useLayerRead(
    workflowKeys.installationTriggers(installationId), enabled && Boolean(installationId),
  )
  return useQuery<AgentTriggerRecord[]>({
    placeholderData: keepPreviousData,
    queryKey: workflowKeys.installationTriggers(installationId),
    queryFn: () =>
      apiClient.get(`/api/workflow-installations/${installationId}/triggers`),
    enabled: layerEnabled,
  })
}

export const useWorkflowRun = (
  workflowRunId?: string,
  enabled = true,
  pollWhileActive = false,
) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const layerEnabled = useLayerRead(workflowKeys.run(workflowRunId), enabled && Boolean(workflowRunId))
  const query = useQuery<WorkflowRunDetail>({
    placeholderData: keepPreviousData,
    queryKey: workflowKeys.run(workflowRunId),
    queryFn: () => apiClient.get(`/api/workflow-runs/${workflowRunId}`),
    enabled: layerEnabled,
    refetchInterval: pollWhileActive
      ? (query) => {
          const status = query.state.data?.run.status
          return status === 'pending' || status === 'running' ? ACTIVE_RUN_REFETCH_MS : false
        }
      : undefined,
  })
  const runId = query.data?.run.id
  const status = query.data?.run.status
  useEffect(() => {
    // The existing owning run read/poll observed a transition. Re-read list
    // summaries through their current entitlement rather than copying a full run.
    if (runId && status) void queryClient.invalidateQueries({ queryKey: workflowKeys.installationLists })
  }, [queryClient, runId, status])
  return query
}

export const useStartWorkflowRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      installationId: string
      input?: Record<string, unknown>
    }) =>
      apiClient.post<WorkflowRunRecord>(
        `/api/workflow-installations/${input.installationId}/run`,
        { input: input.input },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installationLists })
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.installationRuns(variables.installationId),
      })
    },
  })
}

export const useCancelWorkflowRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { workflowRunId: string; reason?: string }) =>
      apiClient.post<WorkflowRunRecord>(
        `/api/workflow-runs/${input.workflowRunId}/cancel`,
        { reason: input.reason },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.run(variables.workflowRunId),
      })
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
    },
  })
}

export const useRetryWorkflowRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { workflowRunId: string; reason?: string }) =>
      apiClient.post<WorkflowRunRecord>(
        `/api/workflow-runs/${input.workflowRunId}/retry`,
        { reason: input.reason },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.run(variables.workflowRunId),
      })
      void queryClient.invalidateQueries({ queryKey: workflowKeys.installations })
    },
  })
}

type StepActionInput = {
  workflowStepRunId: string
  workflowRunId: string
  reason?: string
}

export const useSkipWorkflowStepRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: StepActionInput) =>
      apiClient.post(
        `/api/workflow-step-runs/${input.workflowStepRunId}/skip`,
        { reason: input.reason },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.run(variables.workflowRunId),
      })
    },
  })
}

export const useBlockWorkflowStepRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: StepActionInput) =>
      apiClient.post(
        `/api/workflow-step-runs/${input.workflowStepRunId}/block`,
        { reason: input.reason },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.run(variables.workflowRunId),
      })
    },
  })
}

export const useUnblockWorkflowStepRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: StepActionInput) =>
      apiClient.post(
        `/api/workflow-step-runs/${input.workflowStepRunId}/unblock`,
        { reason: input.reason },
      ),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({
        queryKey: workflowKeys.run(variables.workflowRunId),
      })
    },
  })
}
