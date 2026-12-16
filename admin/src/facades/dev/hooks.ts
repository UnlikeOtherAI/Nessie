import {
  BUILD_EVIDENCE_HEADER,
  DevEnvironmentSchema,
  T3ComputersSchema,
  DevEnvironmentsResponseSchema,
  DevMachineSettingsSchema,
  DevMachinesResponseSchema,
  DevPauseSchema,
  DevPlacementViewSchema,
  DevSessionLogSchema,
  DevWorkDetailSchema,
  DevWorkListSchema,
  type DevEnvironmentCreate,
  type DevEnvironmentUpdate,
  type DevMachineSettingsUpdate,
  type DevPauseBody,
  type DevPlacement,
} from '@nessie/schemas'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { executorKeys } from '../executors/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { devKeys } from './keys'

const LIVE_RECHECK_MS = 10_000
const LOG_RECHECK_MS = 4_000
const useContextKey = () => String(useTeamContentContext().generation)

export const useDevWork = (view: 'open' | 'done' = 'open') => {
  const context = useContextKey()
  return useApiQuery({
    queryFn: (api) => api.get(`/api/v1/executors/dev/work?view=${view}`, DevWorkListSchema),
    queryKey: devKeys.work(context, view),
    refetchInterval: view === 'open' ? LIVE_RECHECK_MS : false,
    refetchIntervalInBackground: false,
  })
}

export const useDevTicket = (taskId: string) => {
  const context = useContextKey()
  return useApiQuery({
    enabled: Boolean(taskId),
    queryFn: (api) => api.get(`/api/v1/executors/dev/work/${taskId}`, DevWorkDetailSchema,
      { [BUILD_EVIDENCE_HEADER]: '1' }),
    queryKey: devKeys.ticket(context, taskId),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
}

export const useDevSessionLog = (sessionId: string) => {
  const context = useContextKey()
  return useApiQuery({
    enabled: Boolean(sessionId),
    queryFn: (api) => api.get(`/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log`, DevSessionLogSchema),
    queryKey: devKeys.sessionLog(context, sessionId),
    refetchInterval: (query) => {
      const state = query.state.data?.session.state
      return state === 'working' || state === 'starting' || state === 'waiting' ? LOG_RECHECK_MS : false
    },
    refetchIntervalInBackground: false,
  })
}

export const useDevSessionLogOlder = (sessionId: string) =>
  useApiMutation({
    mutationFn: (api, before: string) =>
      api.get(`/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log?before=${encodeURIComponent(before)}`, DevSessionLogSchema),
  })

export const useT3Computers = (enabled: boolean) => {
  const context = useContextKey()
  const query = useApiQuery({
    queryKey: devKeys.t3Computers(context),
    enabled,
    gcTime: 0,
    retry: false,
    queryFn: (api) => api.get('/api/v1/executors/dev/machines/t3-connect', T3ComputersSchema),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
  return enabled && !query.isError && !query.isPlaceholderData ? query.data ?? [] : []
}

export const useDevMachines = (enabled = true) => {
  const context = useContextKey()
  return useApiQuery({
    enabled,
    queryFn: (api) => api.get('/api/v1/executors/dev/machines', DevMachinesResponseSchema),
    queryKey: devKeys.machines(context),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
}

export const useSaveDevMachineSettings = (machineId: string) => {
  const context = useContextKey()
  return useApiMutation({
    waitForInvalidation: true,
    invalidate: [devKeys.machines(context)],
    mutationFn: (api, update: DevMachineSettingsUpdate) =>
      api.put(`/api/v1/executors/${machineId}/dev-settings`, update, undefined, DevMachineSettingsSchema),
  })
}

export const useDevMachinePause = (machineId: string) => {
  const context = useContextKey()
  const invalidate = [devKeys.machines(context)] as const
  const pause = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, body: DevPauseBody) =>
      api.post(`/api/v1/executors/${machineId}/dev-pause`, body, undefined, DevPauseSchema),
  })
  const resume = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api) => api.delete<void>(`/api/v1/executors/${machineId}/dev-pause`),
  })
  return { pause, resume }
}

export const useSetAgentPausesWork = (machineId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [executorKeys.access(machineId)],
    mutationFn: (api, { agentId, pausesWork }: { agentId: string; pausesWork: boolean }) =>
      api.put(`/api/v1/executors/${machineId}/agents`, { agentId, state: 'allowed', manageDevWork: pausesWork }),
  })

export const useDevPlacement = (taskId: string) => {
  const context = useContextKey()
  return useApiQuery({
    enabled: Boolean(taskId),
    queryFn: (api) => api.get(`/api/v1/executors/dev/placement/${taskId}`, DevPlacementViewSchema),
    queryKey: devKeys.placement(context, taskId),
  })
}

export const useSaveDevPlacement = (taskId: string) => {
  const context = useContextKey()
  return useApiMutation({
    mutationFn: (api, placement: DevPlacement) =>
      api.put(`/api/v1/executors/dev/placement/${taskId}`, placement, undefined, DevPlacementViewSchema),
    onSuccess: (view, _v, { queryClient }) => queryClient.setQueryData(devKeys.placement(context, taskId), view),
  })
}

export const useDevEnvironments = (enabled = true) => {
  const context = useContextKey()
  return useApiQuery({
    enabled,
    queryFn: (api) => api.get('/api/v1/executors/dev/environments', DevEnvironmentsResponseSchema),
    queryKey: devKeys.environments(context),
  })
}

export const useDevEnvironmentWrites = () => {
  const context = useContextKey()
  const invalidate = [devKeys.environments(context)] as const
  const add = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, body: DevEnvironmentCreate) =>
      api.post('/api/v1/executors/dev/environments', body, undefined, DevEnvironmentSchema),
  })
  const bind = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, { id, ...body }: DevEnvironmentUpdate & { id: string }) =>
      api.patch(`/api/v1/executors/dev/environments/${id}`, body, undefined, DevEnvironmentSchema),
  })
  const remove = useApiMutation({
    waitForInvalidation: true,
    invalidate,
    mutationFn: (api, id: string) => api.delete<void>(`/api/v1/executors/dev/environments/${id}`),
  })
  return { add, bind, remove }
}
