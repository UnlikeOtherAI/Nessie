import { useTranslation } from 'react-i18next'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  BoardSourceProviderMethods,
  CredentialForm,
  BoardSourceConnectionRecord,
  BoardSourceDetailRecord,
  BoardSourceFieldMapping,
  BoardSourceProvider,
  BoardSourceRecord,
  BoardSourceStateMapping,
  BoardSourceWriteMode,
} from '@nessie/schemas'
import { projectKeys } from '../projects/keys'
import { taskKeys } from '../tasks/keys'
import { boardSourceKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type {
  BoardSourceProviderMethods,
  CredentialForm,
  BoardSourceConnectionRecord,
  BoardSourceDetailRecord,
  BoardSourceFieldMapping,
  BoardSourceProvider,
  BoardSourceRecord,
  BoardSourceStateMapping,
  BoardSourceWriteMode,
}

export type ContainerDescriptor = {
  key: string
  container: Record<string, unknown>
  label: string
  hint?: string
}

export const PROVIDER_LABEL: Record<BoardSourceProvider, string> = {
  jira: 'Jira',
  linear: 'Linear',
  trello: 'Trello',
  github: 'GitHub',
}

/**
 * Every provider that can be connected here, and how. A provider whose OAuth
 * app this deployment never registered still appears when it offers a pasted
 * key — with `methods: ['api_key']` and the form to render.
 */
export const useBoardSourceProviders = () => {
  const apiClient = useApiClient()
  return useQuery<BoardSourceProviderMethods[]>({
    queryKey: boardSourceKeys.providers,
    queryFn: () => apiClient.get('/api/board-sources/providers'),
    staleTime: 5 * 60 * 1000,
  })
}

/**
 * Connect by pasting a credential. The values are the form's own field keys;
 * nothing is kept on this side once the request is made.
 */
export const useConnectWithApiKey = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      provider: BoardSourceProvider
      values: Record<string, string>
    }) =>
      apiClient.post<{ connectionId: string }>(
        `/api/board-sources/connections/${input.provider}/api-key`,
        { values: input.values },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useBoardSourceConnections = () => {
  const apiClient = useApiClient()
  return useQuery<BoardSourceConnectionRecord[]>({
    queryKey: boardSourceKeys.connections,
    queryFn: () => apiClient.get('/api/board-sources/connections'),
  })
}

export const useConnectionContainers = (connectionId?: string) => {
  const apiClient = useApiClient()
  return useQuery<ContainerDescriptor[]>({
    // Both connections are the viewer's own accounts, and the picker clears its
    // choice when the connection changes, so replaying the previous list is a
    // smoother wait rather than another account's data on screen.
    placeholderData: keepPreviousData,
    queryKey: boardSourceKeys.containers(connectionId),
    queryFn: () =>
      apiClient.get(`/api/board-sources/connections/${connectionId}/containers`),
    enabled: Boolean(connectionId),
  })
}

export const useStartConnection = () => {
  const apiClient = useApiClient()
  const { t } = useTranslation('settingsConnections')
  const queryClient = useQueryClient()
  type Input = { provider: BoardSourceProvider; reauthorizeConnectionId?: string }
  const mutation = useMutation({
    mutationFn: async ({ input, popup }: { input: Input; popup: Window | null }) => {
      const initiatingTeam = readTeamContentContext()
      if (!popup) throw new Error(t('projectTools.connectError'))
      try {
        const { authorizeUrl, confirmationState, callbackOrigin: origin } = await apiClient.post<{
          authorizeUrl: string; callbackOrigin: string; confirmationState?: string
        }>(`/api/board-sources/connections/${input.provider}/start`, {
          reauthorizeConnectionId: input.reauthorizeConnectionId,
        })
        await new Promise<void>((resolve, reject) => {
          const finish = (ok: boolean) => {
            window.removeEventListener('message', receive)
            window.clearInterval(closed)
            window.clearTimeout(timeout)
            if (ok) resolve()
            else reject(new Error(t('projectTools.connectError')))
          }
          const receive = (event: MessageEvent) => {
            if (event.source !== popup || event.origin !== origin) return
            if (!isCurrentTeamContent(initiatingTeam)) return finish(false)
            const data = event.data
            if (data?.source === 'nessie-board-source') return finish(data.ok === true)
            if (data?.source !== 'nessie-board-confirm' || !confirmationState
              || typeof data.challenge !== 'string' || !/^[a-f0-9]{64}$/.test(data.challenge)) return
            const challenge = data.challenge
            const acknowledge = (ok: boolean) =>
              popup.postMessage({ source: 'nessie-board-confirmed', challenge, ok }, origin)
            void apiClient.post('/api/board-sources/connections/trello/confirm',
              { state: confirmationState, challenge }).then(() => acknowledge(true), () => acknowledge(false))
          }
          const closed = window.setInterval(() => { if (popup.closed) finish(false) }, 500)
          const timeout = window.setTimeout(() => finish(false), 10 * 60_000)
          window.addEventListener('message', receive)
          popup.location.replace(authorizeUrl)
        })
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections }),
          queryClient.invalidateQueries({ queryKey: accountKeys.all }),
        ])
      } finally {
        popup.close()
      }
    },
  })
  return {
    isPending: mutation.isPending,
    mutate: (input: Input, options?: { onError?: (error: Error) => void }) => {
      // WebKit grants popup activation to the click handler, before React Query schedules its mutation.
      const popup = window.open('', '_blank', 'width=620,height=760')
      mutation.mutate({ input, popup }, options)
    },
  }
}

export const useDeleteConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete<{ ok: true }>(`/api/board-sources/connections/${connectionId}`),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections }),
      queryClient.invalidateQueries({ queryKey: accountKeys.all }),
    ]),
  })
}

export const useProjectSources = (projectId?: string, boardId?: string) => {
  const apiClient = useApiClient()
  return useQuery<BoardSourceRecord[]>({
    // Settings keeps the project list in place while it refreshes. A board
    // switch must not paint the previous board's source health in its header.
    ...(boardId ? {} : { placeholderData: keepPreviousData }),
    queryKey: projectKeys.sources(projectId ?? '', boardId),
    queryFn: () =>
      apiClient.get(
        `/api/projects/${projectId}/sources${boardId ? `?boardId=${boardId}` : ''}`,
      ),
    enabled: Boolean(projectId),
    // A sync is claimed by a sweep up to half a minute after the press and then
    // runs for as long as the provider takes, so "Sync now" has nothing to
    // report unless this asks again. Only while one is actually in flight —
    // an idle board makes no extra request, which is what the connected-mail
    // e2e (and the battery) require.
    refetchInterval: (query) =>
      (query.state.data ?? []).some(isSourceSyncing) ? 5000 : false,
  })
}

/**
 * A run claimed but not finished. Exported because the strip renders it and the
 * refetch decides on it, and two spellings of "is it syncing" would drift into
 * a spinner that never stops.
 */
export const isSourceSyncing = (source: BoardSourceRecord): boolean =>
  source.lastSyncStartedAt !== null &&
  (source.lastSyncCompletedAt === null ||
    Date.parse(source.lastSyncStartedAt) > Date.parse(source.lastSyncCompletedAt))

export const useProjectSource = (projectId?: string, sourceId?: string) => {
  const apiClient = useApiClient()
  return useQuery<BoardSourceDetailRecord>({
    placeholderData: keepPreviousData,
    queryKey: projectKeys.source(projectId ?? '', sourceId),
    queryFn: () => apiClient.get(`/api/projects/${projectId}/sources/${sourceId}`),
    enabled: Boolean(projectId && sourceId),
  })
}

const invalidateSources = (
  queryClient: ReturnType<typeof useQueryClient>,
  projectId: string,
) => {
  void queryClient.invalidateQueries({ queryKey: projectKeys.sources(projectId) })
  void queryClient.invalidateQueries({ queryKey: projectKeys.boards(projectId) })
  void queryClient.invalidateQueries({ queryKey: taskKeys.all })
}

export const useCreateProjectSource = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      boardId?: string
      connectionId: string
      container: Record<string, unknown>
      name?: string
    }) => apiClient.post<BoardSourceRecord>(`/api/projects/${projectId}/sources`, input),
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}

export const useUpdateProjectSource = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      id: string
      name?: string
      writeMode?: BoardSourceWriteMode
      syncWindowDays?: number
      connectionId?: string
    }) => {
      const { id, ...body } = input
      return apiClient.patch<BoardSourceRecord>(
        `/api/projects/${projectId}/sources/${id}`,
        body,
      )
    },
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}

export const usePutSourceMappings = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      id: string
      stateMapping: BoardSourceStateMapping[]
      fieldMappings: BoardSourceFieldMapping[]
      identityLinks: {
        externalUserId: string
        externalDisplayName?: string | null
        userId?: string | null
        agentId?: string | null
      }[]
    }) => {
      const { id, ...body } = input
      return apiClient.put<BoardSourceRecord>(
        `/api/projects/${projectId}/sources/${id}/mappings`,
        body,
      )
    },
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}

/** The explicit health actions: sync now, pause, resume, retry. */
export const useSourceAction = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; action: 'sync' | 'pause' | 'resume' | 'retry'; sourceProjectId?: string }) =>
      apiClient.post<{ ok: true }>(
        `/api/projects/${input.sourceProjectId ?? projectId}/sources/${input.id}/${input.action}`,
        {},
      ),
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}

export const useDeleteProjectSource = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { sourceId: string; sourceProjectId: string }) =>
      apiClient.delete<{ ok: true }>(`/api/projects/${input.sourceProjectId}/sources/${input.sourceId}`),
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}
