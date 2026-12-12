import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type {
  BoardSourceConnectionRecord,
  BoardSourceDetailRecord,
  BoardSourceFieldMapping,
  BoardSourceProvider,
  BoardSourceProviderMethods,
  BoardSourceRecord,
  BoardSourceStateMapping,
  BoardSourceWriteMode,
  CredentialForm,
} from '@nessie/schemas'
import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { openExternalAuthorizationUrl, usesExternalUrlShell } from '../../lib/open-external-url'
import { assertCurrentTeamContent, isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { withQueryParams } from '../../lib/url'
import { accountKeys } from '../accounts/keys'
import { projectKeys } from '../projects/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { boardSourceKeys } from './keys'

export type {
  BoardSourceConnectionRecord,
  BoardSourceDetailRecord,
  BoardSourceFieldMapping,
  BoardSourceProvider,
  BoardSourceProviderMethods,
  BoardSourceRecord,
  BoardSourceStateMapping,
  BoardSourceWriteMode,
  CredentialForm,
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

const CONNECTION_INVALIDATE = [boardSourceKeys.connections, accountKeys.all] as const
const sourceInvalidation = (projectId: string) =>
  [projectKeys.sources(projectId), projectKeys.boards(projectId), taskKeys.all] as const

export const useBoardSourceProviders = () =>
  useApiQuery<BoardSourceProviderMethods[]>({
    path: '/api/v1/tasks/board-sources/providers',
    queryKey: boardSourceKeys.providers,
    staleTime: 5 * 60 * 1000,
  })

export const useConnectWithApiKey = () =>
  useApiMutation({
    invalidate: CONNECTION_INVALIDATE,
    mutationFn: (api, input: { provider: BoardSourceProvider; values: Record<string, string> }) =>
      api.post<{ connectionId: string }>(`/api/v1/tasks/board-sources/connections/${input.provider}/api-key`, {
        values: input.values,
      }),
  })

export const useBoardSourceConnections = () =>
  useApiQuery<BoardSourceConnectionRecord[]>({
    path: '/api/v1/tasks/board-sources/connections',
    queryKey: boardSourceKeys.connections,
  })

export const useConnectionContainers = (connectionId?: string) =>
  useApiQuery<ContainerDescriptor[]>({
    enabled: Boolean(connectionId),
    keepPrevious: true,
    path: `/api/v1/tasks/board-sources/connections/${connectionId}/containers`,
    queryKey: boardSourceKeys.containers(connectionId),
  })

export const useStartConnection = () => {
  const queryClient = useQueryClient()
  const externalGrant = useRef<ReturnType<typeof readTeamContentContext> | null>(null)
  useEffect(() => subscribeToAppForeground(() => {
    if (!externalGrant.current || !isCurrentTeamContent(externalGrant.current)) return
    void queryClient.invalidateQueries({ queryKey: boardSourceKeys.connections })
    void queryClient.invalidateQueries({ queryKey: accountKeys.all })
  }), [queryClient])

  return useApiMutation({
    mutationFn: async (
      api,
      input: {
        provider: BoardSourceProvider
        reauthorizeConnectionId?: string
        resumeState?: string
        resumeBoardPicker?: boolean
      },
    ) => {
      const context = readTeamContentContext()
      const externalBrowser = usesExternalUrlShell()
      let state = input.resumeState
      if (!state) {
        const tab = new URLSearchParams(window.location.search).get('tab')
        const search = input.resumeBoardPicker ? `?tab=sources&connect=${input.provider}`
          : tab && /^[a-z-]+$/.test(tab) ? `?tab=${tab}` : ''
        const returnPath = window.location.pathname + search
        const start = await api.post<{ authorizeUrl: string; confirmationState?: string }>(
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
      const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      const proof = hex(crypto.getRandomValues(new Uint8Array(32)))
      const challenge = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof))))
      assertCurrentTeamContent(context)
      const { callbackOrigin } = await api.post<{ callbackOrigin: string }>(
        '/api/v1/tasks/board-sources/connections/trello/confirm',
        { state, challenge },
      )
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

export const useDeleteConnection = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: CONNECTION_INVALIDATE,
    mutationFn: (api, connectionId: string) =>
      api.delete<{ ok: true }>(`/api/v1/tasks/board-sources/connections/${connectionId}`),
  })

export const isSourceSyncing = (source: BoardSourceRecord): boolean =>
  source.lastSyncStartedAt !== null
  && (source.lastSyncCompletedAt === null
    || Date.parse(source.lastSyncStartedAt) > Date.parse(source.lastSyncCompletedAt))

export const useProjectSources = (projectId?: string, boardId?: string) =>
  useApiQuery<BoardSourceRecord[]>({
    enabled: Boolean(projectId),
    keepPrevious: !boardId,
    path: withQueryParams(`/api/v1/tasks/projects/${projectId}/sources`, { boardId }),
    queryKey: projectKeys.sources(projectId ?? '', boardId),
    refetchInterval: (query) => ((query.state.data ?? []).some(isSourceSyncing) ? 5000 : false),
  })

export const useProjectSource = (projectId?: string, sourceId?: string) =>
  useApiQuery<BoardSourceDetailRecord>({
    enabled: Boolean(projectId && sourceId),
    keepPrevious: true,
    path: `/api/v1/tasks/projects/${projectId}/sources/${sourceId}`,
    queryKey: projectKeys.source(projectId ?? '', sourceId),
  })

export const useCreateProjectSource = (projectId: string) =>
  useApiMutation({
    invalidate: sourceInvalidation(projectId),
    mutationFn: (
      api,
      input: { boardId?: string; connectionId: string; container: Record<string, unknown>; name?: string },
    ) => api.post<BoardSourceRecord>(`/api/v1/tasks/projects/${projectId}/sources`, input),
  })

export const useUpdateProjectSource = (projectId: string) =>
  useApiMutation({
    invalidate: sourceInvalidation(projectId),
    mutationFn: (
      api,
      { id, ...body }: {
        id: string
        name?: string
        writeMode?: BoardSourceWriteMode
        syncWindowDays?: number
        connectionId?: string
      },
    ) => api.patch<BoardSourceRecord>(`/api/v1/tasks/projects/${projectId}/sources/${id}`, body),
  })

export const usePutSourceMappings = (projectId: string) =>
  useApiMutation({
    invalidate: sourceInvalidation(projectId),
    mutationFn: (
      api,
      { id, ...body }: {
        id: string
        stateMapping: BoardSourceStateMapping[]
        fieldMappings: BoardSourceFieldMapping[]
        identityLinks: {
          externalUserId: string
          externalDisplayName?: string | null
          userId?: string | null
          agentId?: string | null
        }[]
      },
    ) => api.put<BoardSourceRecord>(`/api/v1/tasks/projects/${projectId}/sources/${id}/mappings`, body),
  })

/** The explicit health actions: sync now, pause, resume, retry. */
export const useSourceAction = (projectId: string) =>
  useApiMutation({
    invalidate: sourceInvalidation(projectId),
    mutationFn: (api, input: { id: string; action: 'sync' | 'pause' | 'resume' | 'retry'; sourceProjectId?: string }) =>
      api.post<{ ok: true }>(`/api/v1/tasks/projects/${input.sourceProjectId ?? projectId}/sources/${input.id}/${input.action}`, {}),
  })

export const useDeleteProjectSource = (projectId: string) =>
  useApiMutation({
    invalidate: sourceInvalidation(projectId),
    mutationFn: (api, input: { sourceId: string; sourceProjectId: string }) =>
      api.delete<{ ok: true }>(`/api/v1/tasks/projects/${input.sourceProjectId}/sources/${input.sourceId}`),
  })
