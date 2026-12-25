import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type {
  AgentBrowserRecord,
  AgentBrowserTabsResponse,
  CloudBrowserConnectionRecord,
  CloudBrowserSessionDetail,
  CloudBrowserSessionSummary,
  DirectBrowserResponse,
  DirectBrowserSession,
  MyBrowserLoginRecord,
} from '../../lib/api-client'
import { browserCloudKeys } from './keys'
import { accountKeys } from '../accounts/keys'

export const useCloudBrowserConnections = () =>
  useApiQuery<{ connections: CloudBrowserConnectionRecord[]; billingAdministrationUrl: string }>({
    path: '/api/v1/executors/browser-cloud/connections',
    queryKey: browserCloudKeys.connections,
  })

export const useCloudBrowserAvailability = () =>
  useApiQuery<{
    available: boolean
    reason: 'ready' | 'provider_setup_required' | 'provider_attention' | 'billing_setup_required'
      | 'billing_access_required' | 'billing_unavailable'
    tariff: { pricePerMinute: string; roundingSeconds: number; minimumSeconds: number } | null
  }>({
    path: '/api/v1/executors/browser-cloud/availability',
    queryKey: browserCloudKeys.availability,
  })

export type ConnectCloudBrowserInput = {
  scope: 'platform'
  apiKey: string
  projectId: string
}

const CONNECTION_INVALIDATIONS = [
  browserCloudKeys.connections,
  browserCloudKeys.availability,
  accountKeys.all,
] as const

/** Native credential entry finishes directly on the device. Refresh the same reads as a web save. */
export const useRefreshCloudBrowserConnections = () => {
  const cache = useQueryClient()
  return () => {
    for (const queryKey of CONNECTION_INVALIDATIONS) void cache.invalidateQueries({ queryKey })
  }
}

export const useConnectCloudBrowser = () =>
  useApiMutation<{ id: string }, ConnectCloudBrowserInput>({
    invalidate: CONNECTION_INVALIDATIONS,
    mutationFn: (api, input) => api.post<{ id: string }>('/api/v1/executors/browser-cloud/connections', input),
  })

export const useDisconnectCloudBrowser = () =>
  useApiMutation<void, string>({
    invalidate: CONNECTION_INVALIDATIONS,
    mutationFn: (api, connectionId) => api.delete<void>(`/api/v1/executors/browser-cloud/connections/${connectionId}`),
  })

/** With the panel open: a browser that has just started must appear quickly. */
export const WATCHING_POLL_MS = 5_000
/** With it closed: the rail's dot can afford to be a little behind. */
export const RAIL_POLL_MS = 20_000

export const useThreadBrowserSessions = (
  threadId: string | null,
  options: { enabled?: boolean; refetchInterval?: number } = {},
) =>
  useApiQuery<{ sessions: CloudBrowserSessionSummary[] }>({
    enabled: threadId !== null && (options.enabled ?? true),
    keepPrevious: true,
    path: `/api/v1/executors/threads/${threadId}/browser-sessions?active=1`,
    queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
    refetchInterval: options.refetchInterval ?? WATCHING_POLL_MS,
  })

export const useCloudBrowserSession = (sessionId: string | null) =>
  useApiQuery<CloudBrowserSessionDetail>({
    enabled: sessionId !== null,
    keepPrevious: true,
    path: `/api/v1/executors/browser-sessions/${sessionId}`,
    queryKey: browserCloudKeys.session(sessionId ?? undefined),
    refetchInterval: 15_000,
    staleTime: 0,
  })

export const useCloudBrowserScreenshot = (sessionId: string | null, enabled: boolean) =>
  useApiQuery<{ imageDataUrl: string | null }>({
    enabled: sessionId !== null && enabled,
    keepPrevious: true,
    path: `/api/v1/executors/browser-sessions/${sessionId}/screenshot`,
    queryKey: browserCloudKeys.screenshot(sessionId ?? undefined),
    refetchInterval: 2_000,
    staleTime: 0,
  })

export type HumanBrowserKey =
  'Alt' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'Backspace' | 'Delete'
  | 'End' | 'Enter' | 'Escape' | 'Home' | 'PageDown' | 'PageUp' | 'Space' | 'Tab'

export type HumanBrowserInput =
  | { type: 'navigate'; url: string }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'reload' }
  | { type: 'switch_tab'; targetId: string }
  | { type: 'click'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'key'; key: HumanBrowserKey }
  | { type: 'text'; text: string }

export const useAgentBrowser = (agentId: string | null) =>
  useApiQuery<{ browser: AgentBrowserRecord | null }>({
    enabled: agentId !== null,
    keepPrevious: true,
    path: `/api/v1/executors/agents/${agentId}/browser`,
    queryKey: browserCloudKeys.agentBrowser(agentId ?? undefined),
  })

export const useAgentBrowserTabs = (threadId: string | null, agentId: string | null) =>
  useApiQuery<AgentBrowserTabsResponse>({
    enabled: threadId !== null && agentId !== null,
    keepPrevious: true,
    path: `/api/v1/executors/threads/${threadId}/agents/${agentId}/browser/tabs`,
    queryKey: browserCloudKeys.agentBrowserTabs(threadId ?? undefined, agentId ?? undefined),
    refetchOnMount: 'always',
  })

export const useResumeAgentBrowser = (threadId: string | null, agentId: string | null) =>
  useApiMutation<{ sessionId: string; restoredTabs: number }, void>({
    invalidate: [browserCloudKeys.threadSessions(threadId ?? undefined)],
    mutationFn: (api) => api.post(`/api/v1/executors/threads/${threadId}/agents/${agentId}/browser/resume`, {}),
    onError: () => undefined,
  })

export const useDirectBrowser = (threadId: string | null, session: DirectBrowserSession | null) =>
  useApiQuery<DirectBrowserResponse>({
    enabled: threadId !== null && session !== null,
    keepPrevious: true,
    path: `/api/v1/executors/threads/${threadId}/browser/direct?session=${session}`,
    queryKey: browserCloudKeys.directBrowser(threadId ?? undefined, session ?? undefined),
    refetchOnMount: 'always',
  })

export const useResumeDirectBrowser = (threadId: string | null) =>
  useApiMutation<{ sessionId: string; restoredTabs: number }, DirectBrowserSession>({
    invalidate: [browserCloudKeys.threadSessions(threadId ?? undefined)],
    mutationFn: (api, session) => api.post(`/api/v1/executors/threads/${threadId}/browser/direct/resume`, { session }),
    onError: () => undefined,
  })

export const useResetDirectBrowser = (threadId: string | null) =>
  useApiMutation<void, 'personal' | 'team'>({
    invalidate: [browserCloudKeys.directBrowserRoot(threadId ?? undefined), browserCloudKeys.myLogins],
    mutationFn: (api, session) => api.post<void>(`/api/v1/executors/threads/${threadId}/browser/direct/reset`, { session }),
  })

export const useEndResumedSession = (threadId: string | null, agentId: string | null) =>
  useApiMutation<void, string>({
    invalidate: [
      browserCloudKeys.threadSessions(threadId ?? undefined),
      agentId === null
        ? browserCloudKeys.directBrowserRoot(threadId ?? undefined)
        : browserCloudKeys.agentBrowserTabs(threadId ?? undefined, agentId),
    ],
    mutationFn: (api, sessionId) => api.delete<void>(`/api/v1/executors/browser-sessions/${sessionId}`),
  })

export const useKeepBrowserAlive = (sessionId: string | null) =>
  useApiMutation<{ expiresAt: string }, void>({
    mutationFn: (api) => api.post<{ expiresAt: string }>(`/api/v1/executors/browser-sessions/${sessionId}/continue`, {}),
    onSuccess: (answer, _vars, { queryClient }) => {
      queryClient.setQueryData<CloudBrowserSessionDetail>(
        browserCloudKeys.session(sessionId ?? undefined),
        (current) => (current ? { ...current, expiresAt: answer.expiresAt } : current),
      )
    },
  })

export const useSetAgentBrowserViewport = (threadId: string | null, agentId: string | null) =>
  useApiMutation<{ viewport: { width: number; height: number } }, { width: number; height: number }>({
    invalidate: [browserCloudKeys.threadSessions(threadId ?? undefined), browserCloudKeys.sessions],
    mutationFn: (api, viewport) => api.post(`/api/v1/executors/threads/${threadId}/agents/${agentId}/browser/viewport`, viewport),
  })

export const useSetCloudBrowserSessionViewport = (sessionId: string | null) =>
  useApiMutation<{ viewport: { width: number; height: number } }, { width: number; height: number }>({
    invalidate: [browserCloudKeys.session(sessionId ?? undefined)],
    mutationFn: (api, viewport) => api.post(`/api/v1/executors/browser-sessions/${sessionId}/viewport`, viewport),
  })

export const useSendBrowserHome = () =>
  useApiMutation<{ url: string }, string>({
    mutationFn: (api, sessionId) => api.post<{ url: string }>(`/api/v1/executors/browser-sessions/${sessionId}/home`, {}),
  })

export const useResetAgentBrowser = (agentId: string | null) =>
  useApiMutation<void, void>({
    invalidate: [browserCloudKeys.agentBrowser(agentId ?? undefined), browserCloudKeys.myLogins],
    mutationFn: (api) => api.post<void>(`/api/v1/executors/agents/${agentId}/browser/reset`, {}),
  })

export const useMyBrowserLogins = () =>
  useApiQuery<{ logins: MyBrowserLoginRecord[] }>({
    path: '/api/v1/executors/browser-cloud/my-logins',
    queryKey: browserCloudKeys.myLogins,
  })

export type BrowserControl = {
  controlling: boolean
  error: unknown
  handBack: (onSuccess?: () => void) => void
  pending: boolean
  take: (options?: { sharedWithTeamConfirmed?: boolean }) => void
  teamShareConfirmed: boolean
}

export const useBrowserControl = (sessionId: string | null): BrowserControl => {
  const queryClient = useQueryClient()
  const [controlling, setControlling] = useState(false)
  const claimedSessionId = useRef<string | null>(null)
  const [teamShareConfirmedFor, setTeamShareConfirmedFor] = useState<string | null>(null)
  useEffect(() => {
    if (claimedSessionId.current === sessionId) return
    claimedSessionId.current = null
    setControlling(false)
  }, [sessionId])

  const claimedAt = useRef(0)
  const session = useCloudBrowserSession(controlling ? sessionId : null)
  const serverHolder = session.data?.controlledByUserId ?? null
  const serverStillControls = session.data?.viewerMode === 'controller'
  const serverAnsweredAt = session.dataUpdatedAt
  useEffect(() => {
    if (!controlling || (serverHolder !== null && serverStillControls)) return
    if (serverAnsweredAt <= claimedAt.current) return
    claimedSessionId.current = null
    setControlling(false)
  }, [controlling, serverAnsweredAt, serverHolder, serverStillControls])

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: browserCloudKeys.session(sessionId ?? undefined) })
  }

  const teamShareConfirmed = sessionId !== null && teamShareConfirmedFor === sessionId
  const take = useApiMutation<{ controlling: boolean }, boolean>({
    mutationFn: (api, sharedWithTeamConfirmed) =>
      api.post(
        `/api/v1/executors/browser-sessions/${sessionId}/control`,
        sharedWithTeamConfirmed ? { sharedWithTeamConfirmed: true } : {},
      ),
    onSuccess: () => {
      claimedSessionId.current = sessionId
      claimedAt.current = Date.now()
      setControlling(true)
      invalidate()
    },
  })

  const handBack = useApiMutation<void, void>({
    mutationFn: (api) => api.delete<void>(`/api/v1/executors/browser-sessions/${sessionId}/control`),
    onSuccess: () => {
      claimedSessionId.current = null
      setControlling(false)
      invalidate()
    },
  })

  return {
    controlling,
    error: take.error,
    handBack: (onSuccess) => handBack.mutate(undefined, { onSuccess }),
    pending: take.isPending || handBack.isPending,
    take: (options) => {
      const confirmed = options?.sharedWithTeamConfirmed === true || teamShareConfirmed
      if (confirmed) setTeamShareConfirmedFor(sessionId)
      take.mutate(confirmed)
    },
    teamShareConfirmed,
  }
}
