import { MAX_PAGE_LIMIT } from '@nessie/schemas'
import type {
  AgentTriggerRecord,
  WorkflowInstallationRecord,
  WorkflowRunDetail,
  WorkflowRunRecord,
  WorkflowStepSamplesRecord,
  WorkflowTemplateRecord,
} from '../../lib/api-client'
import { withQueryParams } from '../../lib/url'
import { useAdmittedQuery, useApiMutation, useApiQuery } from '../shared/api-hooks'
import { workflowKeys } from './keys'

export const useWorkflowTemplates = (enabled = true) =>
  useApiQuery<WorkflowTemplateRecord[]>({
    enabled,
    path: `/api/v1/workflows?limit=${MAX_PAGE_LIMIT}`,
    queryKey: workflowKeys.templates,
  })

export const useWorkflowTemplate = (workflowTemplateId?: string, enabled = true) =>
  useAdmittedQuery<WorkflowTemplateRecord>({
    enabled: enabled && Boolean(workflowTemplateId),
    path: `/api/v1/workflows/${workflowTemplateId}`,
    queryKey: generation => workflowKeys.template(workflowTemplateId, generation),
  })

export const useCreateWorkflowTemplate = () =>
  useApiMutation({
    invalidate: [workflowKeys.templates],
    mutationFn: (
      api,
      input: {
        bindingSchema?: unknown
        description?: string
        graph: WorkflowTemplateRecord['graph']
        name: string
        requiredEnvironmentTemplateIds?: string[]
        triggers?: unknown
        variableSchema?: unknown
      },
    ) => api.post<WorkflowTemplateRecord>('/api/v1/workflows', input),
  })

export const useUpdateWorkflowTemplate = () =>
  useApiMutation({
    mutationFn: (
      api,
      { expectedVersion, workflowTemplateId, ...body }: {
        workflowTemplateId: string
        bindingSchema?: unknown
        description?: string
        graph: WorkflowTemplateRecord['graph']
        name: string
        requiredEnvironmentTemplateIds?: string[]
        triggers?: unknown
        variableSchema?: unknown
        expectedVersion?: number
      },
    ) =>
      api.put<WorkflowTemplateRecord>(
        `/api/v1/workflows/${workflowTemplateId}`,
        body,
        expectedVersion === undefined ? undefined : { 'if-match': String(expectedVersion) },
      ),
    invalidate: (workflow) => [workflowKeys.templates, workflowKeys.template(workflow.id)],
  })

export const useDeleteWorkflowTemplate = () =>
  useApiMutation({
    mutationFn: (api, workflowTemplateId: string) =>
      api.delete<void>(`/api/v1/workflows/${workflowTemplateId}`),
    invalidate: (_data, workflowTemplateId) => [
      workflowKeys.templates,
      workflowKeys.template(workflowTemplateId),
    ],
  })

export const useWorkflowInstallations = (enabled = true, channelId?: string) =>
  useAdmittedQuery<WorkflowInstallationRecord[]>({
    enabled,
    path: withQueryParams('/api/v1/workflows/workflow-installations', { channelId, limit: MAX_PAGE_LIMIT }),
    queryKey: generation => workflowKeys.installationsForChannel(channelId, generation),
  })

export const useWorkflowInstallation = (id: string | undefined, enabled: boolean) =>
  useApiQuery({
    enabled: Boolean(id) && enabled,
    queryFn: async (api) => {
      if (!id) return null
      const rows = await api.get<WorkflowInstallationRecord[]>(
        `/api/v1/workflows/workflow-installations?installationId=${encodeURIComponent(id)}`,
      )
      return rows.find((row) => row.id === id) ?? null
    },
    queryKey: workflowKeys.installation(id),
  })

export const useFailedWorkflowRunCount = (enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => {
      const page = await api.getPage<WorkflowRunRecord[]>('/api/v1/workflows/workflow-runs?status=failed&countOnly=true')
      return page.meta?.total ?? page.data.length
    },
    queryKey: workflowKeys.failedRunCount,
  })

export const useUpdateWorkflowInstallation = () =>
  useApiMutation({
    invalidate: [workflowKeys.installations],
    mutationFn: (api, { installationId, ...body }: { installationId: string; status?: WorkflowInstallationRecord['status'] }) =>
      api.patch<WorkflowInstallationRecord>(`/api/v1/workflows/workflow-installations/${installationId}`, body),
  })

export const useInstallWorkflowTemplate = () =>
  useApiMutation({
    invalidate: [workflowKeys.installations, workflowKeys.templates],
    mutationFn: (
      api,
      { workflowTemplateId, ...body }: {
        workflowTemplateId: string
        active?: boolean
        channelId?: string
        config?: Record<string, unknown>
        resolvedBindings?: Record<string, unknown>
        status?: WorkflowInstallationRecord['status']
      },
    ) => api.post<WorkflowInstallationRecord>(`/api/v1/workflows/${workflowTemplateId}/install`, body),
  })

export const useWorkflowInstallationRuns = (installationId?: string, enabled = true) =>
  useApiQuery<WorkflowRunRecord[]>({
    enabled: enabled && Boolean(installationId),
    keepPrevious: true,
    path: `/api/v1/workflows/workflow-installations/${installationId}/runs`,
    queryKey: workflowKeys.installationRuns(installationId),
  })

export const useWorkflowStepSamples = (workflowTemplateId?: string, enabled = true) =>
  useAdmittedQuery<WorkflowStepSamplesRecord | null>({
    enabled: enabled && Boolean(workflowTemplateId),
    queryFn: async (api) => {
      try {
        return await api.get<WorkflowStepSamplesRecord | null>(`/api/v1/workflows/${workflowTemplateId}/step-samples`)
      } catch {
        return null
      }
    },
    queryKey: generation => workflowKeys.templateStepSamples(workflowTemplateId, generation),
  })

export const useRecordWorkflowStepSamples = () =>
  useApiMutation({
    mutationFn: (
      api,
      { workflowTemplateId, ...body }: {
        stepOutputs: Record<string, unknown>
        workflowInstallationId: string
        workflowRunId: string
        workflowTemplateId: string
      },
    ) => api.post<{ result: string }>(`/api/v1/workflows/${workflowTemplateId}/step-samples`, body),
    invalidate: (_d, variables) => [workflowKeys.templateStepSamples(variables.workflowTemplateId)],
  })

export const useWorkflowInstallationTriggers = (installationId?: string, enabled = true) =>
  useApiQuery<AgentTriggerRecord[]>({
    enabled: enabled && Boolean(installationId),
    keepPrevious: true,
    path: `/api/v1/workflows/workflow-installations/${installationId}/triggers`,
    queryKey: workflowKeys.installationTriggers(installationId),
  })

export const useWorkflowRun = (workflowRunId?: string, enabled = true, pollWhileActive = false) =>
  useAdmittedQuery<WorkflowRunDetail>({
    enabled: enabled && Boolean(workflowRunId),
    path: `/api/v1/workflows/workflow-runs/${workflowRunId}`,
    queryKey: generation => workflowKeys.run(workflowRunId, generation),
    refetchInterval: pollWhileActive
      ? (query) => {
          const status = query.state.data?.run.status
          return status === 'pending' || status === 'running' ? 1500 : false
        }
      : undefined,
  })

export const useStartWorkflowRun = () =>
  useApiMutation({
    mutationFn: (api, input: { installationId: string; input?: Record<string, unknown>; useSavedGraph?: boolean }) =>
      api.post<WorkflowRunRecord>(
        `/api/v1/workflows/workflow-installations/${input.installationId}/run`,
        { input: input.input, useSavedGraph: input.useSavedGraph },
      ),
    invalidate: (_d, variables) => [workflowKeys.installationRuns(variables.installationId)],
  })

const useWorkflowRunAction = (action: 'cancel' | 'retry') =>
  useApiMutation({
    mutationFn: (api, input: { workflowRunId: string; reason?: string }) =>
      api.post<WorkflowRunRecord>(`/api/v1/workflows/workflow-runs/${input.workflowRunId}/${action}`, { reason: input.reason }),
    invalidate: (_d, variables) => [workflowKeys.run(variables.workflowRunId), workflowKeys.installations],
  })

export const useCancelWorkflowRun = () => useWorkflowRunAction('cancel')
export const useRetryWorkflowRun = () => useWorkflowRunAction('retry')

type StepActionInput = {
  workflowStepRunId: string
  workflowRunId: string
  reason?: string
}

const useWorkflowStepAction = (action: 'skip' | 'block' | 'unblock') =>
  useApiMutation({
    mutationFn: (api, input: StepActionInput) =>
      api.post(`/api/v1/workflows/workflow-step-runs/${input.workflowStepRunId}/${action}`, { reason: input.reason }),
    invalidate: (_d, variables) => [workflowKeys.run(variables.workflowRunId)],
  })

export const useSkipWorkflowStepRun = () => useWorkflowStepAction('skip')
export const useBlockWorkflowStepRun = () => useWorkflowStepAction('block')
export const useUnblockWorkflowStepRun = () => useWorkflowStepAction('unblock')
