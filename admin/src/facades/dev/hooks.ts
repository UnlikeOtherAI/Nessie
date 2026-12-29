import { useQueryClient } from '@tanstack/react-query'
import { displayBuildReport } from './builds'
import { devSnapshot } from '../../lib/dev-snapshots'
import {
  BUILD_EVIDENCE_HEADER,
  TICKET_USAGE_DETAIL_HEADER,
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
  type DevSessionLog,
  type DevWorkSession,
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

const displaySession = (row: DevWorkSession) => ({
  ...row, organize: row.organize && { ...row.organize, canOrganize: false },
})

export const useDevWork = (view: 'open' | 'done' = 'open') => {
  const context = useContextKey()
  return useApiQuery({
    queryFn: (api) => api.get(`/api/v1/executors/dev/work?view=${view}`, DevWorkListSchema),
    queryKey: devKeys.work(context, view),
    ...devSnapshot(devKeys.work(context, view), DevWorkListSchema, list => ({
      ...list, other: list.other.map(displaySession),
      items: list.items.map(item => ({ ...item, sessions: item.sessions.map(displaySession) })),
    })),
    refetchInterval: view === 'open' ? LIVE_RECHECK_MS : false,
    refetchIntervalInBackground: false,
  })
}

export const useDevTicket = (taskId: string) => {
  const context = useContextKey()
  return useApiQuery({
    enabled: Boolean(taskId),
    queryFn: (api) => api.get(`/api/v1/executors/dev/work/${taskId}`, DevWorkDetailSchema,
      { [BUILD_EVIDENCE_HEADER]: '1', [TICKET_USAGE_DETAIL_HEADER]: '1' }),
    queryKey: devKeys.ticket(context, taskId),
    ...devSnapshot(devKeys.ticket(context, taskId), DevWorkDetailSchema, ticket => ({
      ...ticket, sessions: ticket.sessions.map(displaySession),
      builds: ticket.builds && displayBuildReport(ticket.builds),
    })),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
}

// The wire limits each page to 200 entries. A restored log owns the pages the reader already opened.
const LoadedLog = DevSessionLogSchema.extend({ entries: DevSessionLogSchema.shape.entries.element.array() })
const mergeLog = (previous: DevSessionLog | undefined, next: DevSessionLog): DevSessionLog => {
  const first = next.entries[0]
  if (!previous || !first || !next.olderCursor || previous.session.id !== next.session.id) return next
  const overlap = previous.entries.findIndex(entry => entry.id === first.id)
  if (overlap < 0) return next
  return {
    ...next, olderCursor: previous.olderCursor,
    entries: [...previous.entries.slice(0, overlap), ...next.entries],
  }
}

export const useDevSessionLog = (sessionId: string) => {
  const client = useQueryClient()
  const key = devKeys.sessionLog(useContextKey(), sessionId)
  return useApiQuery({
    enabled: Boolean(sessionId),
    queryFn: async (api) => {
      const latest = await api.get(`/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log`, DevSessionLogSchema)
      return mergeLog(client.getQueryData<DevSessionLog>(key), latest)
    },
    queryKey: key,
    ...devSnapshot(key, LoadedLog, log => ({
      ...log, session: displaySession(log.session),
    })),
    refetchInterval: (query) => {
      const state = query.state.data?.session.state
      return state === 'working' || state === 'starting' || state === 'waiting' ? LOG_RECHECK_MS : false
    },
    refetchIntervalInBackground: false,
  })
}

export const useDevSessionLogOlder = (sessionId: string) => {
  const key = devKeys.sessionLog(useContextKey(), sessionId)
  return useApiMutation({
    mutationFn: (api, before: string) =>
      api.get(`/api/v1/executors/dev/sessions/${encodeURIComponent(sessionId)}/log?before=${encodeURIComponent(before)}`, DevSessionLogSchema),
    onSuccess: (page, before, { queryClient }) => {
      queryClient.setQueryData<DevSessionLog>(key, current => {
        if (!current || current.olderCursor !== before || page.session.id !== current.session.id) return current
        const entries = new Map([...page.entries, ...current.entries].map(entry => [entry.id, entry]))
        return { ...current, entries: [...entries.values()], olderCursor: page.olderCursor }
      })
    },
  })
}

export const useT3Computers = (enabled: boolean) => {
  const context = useContextKey()
  const query = useApiQuery({
    queryKey: devKeys.t3Computers(context),
    enabled,
    ...devSnapshot(devKeys.t3Computers(context), T3ComputersSchema),
    retry: false,
    queryFn: (api) => api.get('/api/v1/executors/dev/machines/t3-connect', T3ComputersSchema),
    refetchInterval: LIVE_RECHECK_MS,
    refetchIntervalInBackground: false,
  })
  return enabled && !query.isPlaceholderData ? query.data ?? [] : []
}

export const useDevMachines = (enabled = true) => {
  const context = useContextKey()
  return useApiQuery({
    enabled,
    queryFn: (api) => api.get('/api/v1/executors/dev/machines', DevMachinesResponseSchema),
    queryKey: devKeys.machines(context),
    ...devSnapshot(devKeys.machines(context), DevMachinesResponseSchema, data => ({
      ...data, machines: data.machines.map(row => ({ ...row, viewer: { ...row.viewer, canManage: false } })),
    })),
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
    ...devSnapshot(devKeys.placement(context, taskId), DevPlacementViewSchema, data => ({ ...data, canEdit: false })),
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
    ...devSnapshot(devKeys.environments(context), DevEnvironmentsResponseSchema),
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
