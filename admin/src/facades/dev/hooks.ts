import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  DevEnvironmentSchema,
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

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { executorKeys } from '../executors/keys'
import { devKeys } from './keys'

// Dev's reads and writes (docs/plans/2026-12-07-dev-on-t3/overview.md). The
// server decides what a reader may see and what a machine may take; nothing
// here narrows or widens either.

/** A list a person watches: follow it while the tab is in front, never behind. */
const LIVE_RECHECK_MS = 10_000
/** A thread's log while it works: only what is new is read, so this can be quick. */
const LOG_RECHECK_MS = 4_000

const useContextKey = () => String(useTeamContentContext().generation)

export const useDevWork = (view: 'open' | 'done' = 'open') => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.work(context, view),
    queryFn: () => api.get(`/api/v1/executors/dev/work?view=${view}`, DevWorkListSchema),
    refetchInterval: view === 'open' ? LIVE_RECHECK_MS : false,
    refetchIntervalInBackground: false,
  })
}

export const useDevTicket = (taskId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.ticket(context, taskId),
    enabled: Boolean(taskId),
    queryFn: () => api.get(`/api/v1/executors/dev/work/${taskId}`, DevWorkDetailSchema),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
}

/** The newest page of a thread's log; it is read again while the thread works. */
export const useDevSessionLog = (sessionId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.sessionLog(context, sessionId),
    enabled: Boolean(sessionId),
    queryFn: () => api.get(`/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log`, DevSessionLogSchema),
    refetchInterval: query => {
      const state = query.state.data?.session.state
      return state === 'working' || state === 'starting' || state === 'waiting' ? LOG_RECHECK_MS : false
    },
    refetchIntervalInBackground: false,
  })
}

/** One older page, asked for by a press; the page keeps what it has already shown. */
export const useDevSessionLogOlder = (sessionId: string) => {
  const api = useApiClient()
  return useMutation({
    mutationFn: (before: string) => api.get(
      `/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log?before=${encodeURIComponent(before)}`,
      DevSessionLogSchema,
    ),
  })
}

export const useDevMachines = (enabled = true) => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.machines(context),
    enabled,
    queryFn: () => api.get('/api/v1/executors/dev/machines', DevMachinesResponseSchema),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
}

export const useSaveDevMachineSettings = (machineId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (update: DevMachineSettingsUpdate) =>
      api.put(`/api/v1/executors/${machineId}/dev-settings`, update, undefined, DevMachineSettingsSchema),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: devKeys.machines(context) }),
  })
}

/** Pause all work on a machine, or end that pause. */
export const useDevMachinePause = (machineId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  const queryClient = useQueryClient()
  const settle = () => queryClient.invalidateQueries({ queryKey: devKeys.machines(context) })
  const pause = useMutation({
    mutationFn: (body: DevPauseBody) =>
      api.post(`/api/v1/executors/${machineId}/dev-pause`, body, undefined, DevPauseSchema),
    onSuccess: settle,
  })
  const resume = useMutation({
    mutationFn: () => api.delete<void>(`/api/v1/executors/${machineId}/dev-pause`),
    onSuccess: settle,
  })
  return { pause, resume }
}

/** Whether an agent that may use a computer may also pause and resume all work on it. */
export const useSetAgentPausesWork = (machineId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ agentId, pausesWork }: { agentId: string; pausesWork: boolean }) =>
      api.put(`/api/v1/executors/${machineId}/agents`, { agentId, state: 'allowed', manageDevWork: pausesWork }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: executorKeys.access(machineId) }),
  })
}

export const useDevPlacement = (taskId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.placement(context, taskId),
    enabled: Boolean(taskId),
    queryFn: () => api.get(`/api/v1/executors/dev/placement/${taskId}`, DevPlacementViewSchema),
  })
}

export const useSaveDevPlacement = (taskId: string) => {
  const api = useApiClient()
  const context = useContextKey()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (placement: DevPlacement) =>
      api.put(`/api/v1/executors/dev/placement/${taskId}`, placement, undefined, DevPlacementViewSchema),
    onSuccess: view => queryClient.setQueryData(devKeys.placement(context, taskId), view),
  })
}

export const useDevEnvironments = (enabled = true) => {
  const api = useApiClient()
  const context = useContextKey()
  return useQuery({
    queryKey: devKeys.environments(context),
    enabled,
    queryFn: () => api.get('/api/v1/executors/dev/environments', DevEnvironmentsResponseSchema),
  })
}

export const useDevEnvironmentWrites = () => {
  const api = useApiClient()
  const context = useContextKey()
  const queryClient = useQueryClient()
  const settle = () => queryClient.invalidateQueries({ queryKey: devKeys.environments(context) })
  const add = useMutation({
    mutationFn: (body: DevEnvironmentCreate) =>
      api.post('/api/v1/executors/dev/environments', body, undefined, DevEnvironmentSchema),
    onSuccess: settle,
  })
  const bind = useMutation({
    mutationFn: ({ id, ...body }: DevEnvironmentUpdate & { id: string }) =>
      api.patch(`/api/v1/executors/dev/environments/${id}`, body, undefined, DevEnvironmentSchema),
    onSuccess: settle,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/v1/executors/dev/environments/${id}`),
    onSuccess: settle,
  })
  return { add, bind, remove }
}
