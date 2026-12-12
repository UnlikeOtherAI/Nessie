import { useEffect, useRef } from 'react'
import { openExternalAuthorizationUrl, usesExternalUrlShell } from '../../lib/open-external-url'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { assertCurrentTeamContent, isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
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
    queryFn: () => apiClient.get('/api/v1/tasks/board-sources/providers'),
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
        `/api/v1/tasks/board-sources/connections/${input.provider}/api-key`,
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
    queryFn: () => apiClient.get('/api/v1/tasks/board-sources/connections'),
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
      apiClient.get(`/api/v1/tasks/board-sources/connections/${connectionId}/containers`),
    enabled: Boolean(connectionId),
  })
}

export const useStartConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const externalGrant = useRef<ReturnType<typeof readTeamContentContext> | null>(null)
  useEffect(() => subscribeToAppForeground(() => {
    if (!externalGrant.current || !isCurrentTeamContent(externalGrant.current)) return
    void queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections })
    void queryClient.invalidateQueries({ queryKey: accountKeys.all })
  }), [queryClient])

  return useMutation({
    mutationFn: async (input: {
      provider: BoardSourceProvider
      reauthorizeConnectionId?: string
      resumeState?: string
      resumeBoardPicker?: boolean
    }) => {
      const context = readTeamContentContext()
      const externalBrowser = usesExternalUrlShell()
      let state = input.resumeState
      if (!state) {
        const tab = new URLSearchParams(window.location.search).get('tab')
        const search = input.resumeBoardPicker ? '?tab=sources&connect=' + input.provider
          : tab && /^[a-z-]+$/.test(tab) ? '?tab=' + tab : ''
        const returnPath = window.location.pathname + search
        const start = await apiClient.post<{ authorizeUrl: string; confirmationState?: string }>(
          `/api/v1/tasks/board-sources/connections/${input.provider}/start`,
          { reauthorizeConnectionId: input.reauthorizeConnectionId, externalBrowser, returnPath },
        )
        assertCurrentTeamContent(context)
        if (externalBrowser || !start.confirmationState) {
          externalGrant.current = context
          const destination = await openExternalAuthorizationUrl(start.authorizeUrl)
          assertCurrentTeamContent(context)
          if (destination === 'browser') window.location.assign(start.authorizeUrl)
          return
        }
        state = start.confirmationState
      }

      // Only this signed-in browser can bind its own proof to the pending grant.
      const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
      const proof = hex(crypto.getRandomValues(new Uint8Array(32)))
      const challenge = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof))))
      assertCurrentTeamContent(context)
      const { callbackOrigin } = await apiClient.post<{ callbackOrigin: string }>('/api/v1/tasks/board-sources/connections/trello/confirm',
        { state, challenge })
      assertCurrentTeamContent(context)
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = new URL('/api/v1/tasks/board-sources/connections/trello/launch', callbackOrigin).href
      for (const [name, value] of Object.entries({ state, proof })) {
        const field = document.createElement('input')
        field.type = 'hidden'
        field.name = name
        field.value = value
        form.append(field)
      }
      document.body.append(form)
      form.submit()
      form.remove()
    },
  })
}

export const useDeleteConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete<{ ok: true }>(`/api/v1/tasks/board-sources/connections/${connectionId}`),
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
        `/api/v1/tasks/projects/${projectId}/sources${boardId ? `?boardId=${boardId}` : ''}`,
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
    queryFn: () => apiClient.get(`/api/v1/tasks/projects/${projectId}/sources/${sourceId}`),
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
    }) => apiClient.post<BoardSourceRecord>(`/api/v1/tasks/projects/${projectId}/sources`, input),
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
        `/api/v1/tasks/projects/${projectId}/sources/${id}`,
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
        `/api/v1/tasks/projects/${projectId}/sources/${id}/mappings`,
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
        `/api/v1/tasks/projects/${input.sourceProjectId ?? projectId}/sources/${input.id}/${input.action}`,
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
      apiClient.delete<{ ok: true }>(`/api/v1/tasks/projects/${input.sourceProjectId}/sources/${input.sourceId}`),
    onSuccess: () => invalidateSources(queryClient, projectId),
  })
}
