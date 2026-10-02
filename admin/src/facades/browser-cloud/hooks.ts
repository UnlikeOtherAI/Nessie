import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'

import type {
  AgentBrowserRecord,
  AgentBrowserTabsResponse,
  CloudBrowserConnectionRecord,
  CloudBrowserScope,
  CloudBrowserSessionDetail,
  CloudBrowserSessionSummary,
  DirectBrowserResponse,
  DirectBrowserSession,
  MyBrowserLoginRecord,
} from '../../lib/api-client'
import { browserCloudKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useCloudBrowserConnections = () => {
  const apiClient = useApiClient()
  return useQuery<{ connections: CloudBrowserConnectionRecord[] }>({
    queryKey: browserCloudKeys.connections,
    queryFn: () => apiClient.get('/api/browser-cloud/connections'),
  })
}

export type ConnectCloudBrowserInput = {
  scope: CloudBrowserScope
  /** Required at team scope. */
  teamId?: string
  apiKey: string
  /** Optional: Browserbase resolves the project from the key. */
  projectId?: string
}

export const useConnectCloudBrowser = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ConnectCloudBrowserInput) =>
      apiClient.post<{ id: string }>('/api/browser-cloud/connections', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useDisconnectCloudBrowser = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete<void>(`/api/browser-cloud/connections/${connectionId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

/** With the panel open: a browser that has just started must appear quickly. */
export const WATCHING_POLL_MS = 5_000
/** With it closed: the rail's dot can afford to be a little behind. */
export const RAIL_POLL_MS = 20_000

/**
 * Live sessions in a thread. Polled rather than pushed in phase 1: a session's
 * lifetime is minutes, so a short poll costs less than a new realtime event
 * family. The caller picks the rate from what it is doing with the answer.
 */
export const useThreadBrowserSessions = (
  threadId: string | null,
  options: { enabled?: boolean; refetchInterval?: number } = {},
) => {
  const apiClient = useApiClient()
  return useQuery<{ sessions: CloudBrowserSessionSummary[] }>({
    queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
    queryFn: () =>
      apiClient.get(`/api/threads/${threadId}/browser-sessions?active=1`),
    enabled: threadId !== null && (options.enabled ?? true),
    refetchInterval: options.refetchInterval ?? WATCHING_POLL_MS,
    placeholderData: keepPreviousData,
  })
}

/**
 * The live view URL is minted per read, so this refetches on an interval
 * rather than caching: a stale URL points at a session that may be gone.
 */
export const useCloudBrowserSession = (sessionId: string | null) => {
  const apiClient = useApiClient()
  return useQuery<CloudBrowserSessionDetail>({
    queryKey: browserCloudKeys.session(sessionId ?? undefined),
    queryFn: () => apiClient.get(`/api/browser-sessions/${sessionId}`),
    enabled: sessionId !== null,
    refetchInterval: 15_000,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
}

/** A no-store screenshot, fetched through the authenticated Nessie API. */
export const useCloudBrowserScreenshot = (sessionId: string | null, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<{ imageDataUrl: string | null }>({
    queryKey: browserCloudKeys.screenshot(sessionId ?? undefined),
    queryFn: () => apiClient.get(`/api/browser-sessions/${sessionId}/screenshot`),
    enabled: sessionId !== null && enabled,
    refetchInterval: 2_000,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
}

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

export const useAgentBrowser = (agentId: string | null) => {
  const apiClient = useApiClient()
  return useQuery<{ browser: AgentBrowserRecord | null }>({
    queryKey: browserCloudKeys.agentBrowser(agentId ?? undefined),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/browser`),
    enabled: agentId !== null,
    // Switching agents keeps the previous browser record painted rather than
    // blanking the panel between answers.
    placeholderData: keepPreviousData,
  })
}

/**
 * Where the agent's browser left off. Mounted only by the panel's idle face,
 * and always refetched on mount rather than served from the five-minute
 * cache: the face appears exactly when a session has just ended, which is
 * when these rows have just changed. Keyed by thread as well as agent because
 * the route authorizes through the thread.
 */
export const useAgentBrowserTabs = (threadId: string | null, agentId: string | null) => {
  const apiClient = useApiClient()
  return useQuery<AgentBrowserTabsResponse>({
    queryKey: browserCloudKeys.agentBrowserTabs(threadId ?? undefined, agentId ?? undefined),
    queryFn: () => apiClient.get(`/api/threads/${threadId}/agents/${agentId}/browser/tabs`),
    enabled: threadId !== null && agentId !== null,
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  })
}

/**
 * Bring the browser back the way it was left. The thread's session list is
 * what the panel watches, so invalidating it is what swaps the idle face for
 * the live one. The face renders the failure itself, so `onError` is set to
 * keep the shell's generic toast from saying it a second time.
 */
export const useResumeAgentBrowser = (threadId: string | null, agentId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiClient.post<{ sessionId: string; restoredTabs: number }>(
        `/api/threads/${threadId}/agents/${agentId}/browser/resume`,
        {},
      ),
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
      })
    },
  })
}

/**
 * A person's own browser face in their conversation with themselves: their
 * tabs in the chosen session, its start page, and whether they may reset it.
 * Refetched on mount for the same reason as an agent's tabs.
 */
export const useDirectBrowser = (threadId: string | null, session: DirectBrowserSession | null) => {
  const apiClient = useApiClient()
  return useQuery<DirectBrowserResponse>({
    queryKey: browserCloudKeys.directBrowser(threadId ?? undefined, session ?? undefined),
    queryFn: () => apiClient.get(`/api/threads/${threadId}/browser/direct?session=${session}`),
    enabled: threadId !== null && session !== null,
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  })
}

/** Open the person's own browser on the chosen session, the way they left it. */
export const useResumeDirectBrowser = (threadId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (session: DirectBrowserSession) =>
      apiClient.post<{ sessionId: string; restoredTabs: number }>(
        `/api/threads/${threadId}/browser/direct/resume`,
        { session },
      ),
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
      })
    },
  })
}

/** Sign the chosen session out of everything; the only way to remove a sign-in. */
export const useResetDirectBrowser = (threadId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (session: 'personal' | 'team') =>
      apiClient.post<void>(`/api/threads/${threadId}/browser/direct/reset`, { session }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.directBrowserRoot(threadId ?? undefined) })
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.myLogins })
    },
  })
}

/**
 * "Done" on a resumed session: the browser saves where it is and stops. Both
 * the session list and the stored tabs change, so both are refetched — an
 * agent's, or with no agent the person's own.
 */
export const useEndResumedSession = (threadId: string | null, agentId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) => apiClient.delete<void>(`/api/browser-sessions/${sessionId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
      })
      void queryClient.invalidateQueries({
        queryKey: agentId === null
          ? browserCloudKeys.directBrowserRoot(threadId ?? undefined)
          : browserCloudKeys.agentBrowserTabs(threadId ?? undefined, agentId),
      })
    },
  })
}

/**
 * "I am still here."
 *
 * The only thing that extends a resumed session's idle window now that the
 * column's poll does not. The answer carries the server's own new expiry —
 * the extension is capped at the hard TTL, so the countdown has to agree with
 * the reaper rather than with the client's arithmetic — and it is written
 * straight into the cached session so the countdown resets without waiting
 * for the next poll.
 */
export const useKeepBrowserAlive = (sessionId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      apiClient.post<{ expiresAt: string }>(`/api/browser-sessions/${sessionId}/continue`, {}),
    onSuccess: (answer) => {
      queryClient.setQueryData<CloudBrowserSessionDetail>(
        browserCloudKeys.session(sessionId ?? undefined),
        (current) => (current ? { ...current, expiresAt: answer.expiresAt } : current),
      )
    },
  })
}

/**
 * Resize the agent's browser.
 *
 * Stored on the browser and the current controlled session. The canvas applies
 * that session value on its current guarded CDP target.
 */
export const useSetAgentBrowserViewport = (threadId: string | null, agentId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (viewport: { width: number; height: number }) =>
      apiClient.post<{ viewport: { width: number; height: number } }>(
        `/api/threads/${threadId}/agents/${agentId}/browser/viewport`,
        viewport,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: browserCloudKeys.threadSessions(threadId ?? undefined),
      })
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.sessions })
    },
  })
}

/** Size only the active one-time private session. Canvas applies it on its current CDP target. */
export const useSetCloudBrowserSessionViewport = (sessionId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (viewport: { width: number; height: number }) =>
      apiClient.post<{ viewport: { width: number; height: number } }>(
        `/api/browser-sessions/${sessionId}/viewport`,
        viewport,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.session(sessionId ?? undefined) })
    },
  })
}

/**
 * Send the browser to the home page the cascade resolves for this person in
 * this conversation. The address is the server's answer, never the client's:
 * an administrator sets it at a level, and a client that resolved it itself
 * would be a second implementation of the cascade.
 */
export const useSendBrowserHome = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiClient.post<{ url: string }>(`/api/browser-sessions/${sessionId}/home`, {}),
  })
}

export const useResetAgentBrowser = (agentId: string | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiClient.post<void>(`/api/agents/${agentId}/browser/reset`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: browserCloudKeys.agentBrowser(agentId ?? undefined),
      })
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.myLogins })
    },
  })
}

/** Every sign-in this person performed, so revoking never means hunting. */
export const useMyBrowserLogins = () => {
  const apiClient = useApiClient()
  return useQuery<{ logins: MyBrowserLoginRecord[] }>({
    queryKey: browserCloudKeys.myLogins,
    queryFn: () => apiClient.get('/api/browser-cloud/my-logins'),
  })
}

/**
 * The claim, as its holder sees it. Named because the browser panel owns the
 * claim and hands it to whichever face is on screen: the viewer must not call
 * the hook itself, or going full screen and back would unmount the claim and
 * hand the keyboard back to the agent mid-sentence.
 */
export type BrowserControl = {
  controlling: boolean
  error: unknown
  handBack: () => void
  pending: boolean
  /**
   * Take the controls. `sharedWithTeamConfirmed` is the person's answer to
   * "a sign-in here is shared with the whole team", which the server needs
   * before it saves a sign-in into the team session.
   */
  take: (options?: { sharedWithTeamConfirmed?: boolean }) => void
  /** This session's person already answered "shared with the whole team". */
  teamShareConfirmed: boolean
}

export const useBrowserControl = (sessionId: string | null): BrowserControl => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const [controlling, setControlling] = useState(false)

  // A claim belongs to one session, and the flag has to end with it.
  //
  // The panel owns this hook so that going in and out of full screen does not
  // hand the keyboard back (that remount used to destroy the hook, which is
  // what reset this). The hook now outlives the session instead: when the
  // agent opens a new browser after somebody finished with the last one, the
  // cleanup below releases the old claim — but `controlling` would survive,
  // and the heartbeat would then silently claim the *new* session every thirty
  // seconds. The person never pressed anything, the agent's every verb comes
  // back "somebody is at the controls", and it looks hung.
  const claimedSessionId = useRef<string | null>(null)
  // The confirmation is about one session, like the claim, and ends with it.
  const [teamShareConfirmedFor, setTeamShareConfirmedFor] = useState<string | null>(null)
  useEffect(() => {
    if (claimedSessionId.current === sessionId) return
    claimedSessionId.current = null
    setControlling(false)
  }, [sessionId])

  // ...and it ends when the *server* says it has, even though the session has
  // not changed. Pressing Done releases the claim and deliberately leaves the
  // session up for the agent to adopt — so the session id stays the same, the
  // reset above never fires, and the renewal below would go on re-claiming
  // every thirty seconds: the person's browser tab quietly taking the keyboard
  // back off the agent it had just handed it to, forever. The same
  // reconciliation covers a claim that simply expired.
  //
  // Only against a read taken *after* the last claim, or the optimistic flag
  // set by `take` would be undone by a poll that predates it.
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
    void queryClient.invalidateQueries({
      queryKey: browserCloudKeys.session(sessionId ?? undefined),
    })
  }

  const teamShareConfirmed = sessionId !== null && teamShareConfirmedFor === sessionId
  const take = useMutation({
    mutationFn: (sharedWithTeamConfirmed: boolean) =>
      apiClient.post<{ controlling: boolean }>(
        `/api/browser-sessions/${sessionId}/control`,
        sharedWithTeamConfirmed ? { sharedWithTeamConfirmed: true } : {},
      ),
    onSuccess: () => {
      claimedSessionId.current = sessionId
      claimedAt.current = Date.now()
      setControlling(true)
      invalidate()
    },
  })

  const handBack = useMutation({
    mutationFn: () => apiClient.delete<void>(`/api/browser-sessions/${sessionId}/control`),
    onSuccess: () => {
      claimedSessionId.current = null
      setControlling(false)
      invalidate()
    },
  })

  return {
    controlling,
    error: take.error,
    handBack: () => handBack.mutate(),
    pending: take.isPending || handBack.isPending,
    take: (options) => {
      const confirmed = options?.sharedWithTeamConfirmed === true || teamShareConfirmed
      if (confirmed) setTeamShareConfirmedFor(sessionId)
      take.mutate(confirmed)
    },
    teamShareConfirmed,
  }
}

/** Starts the one-time private browser named by a waiting login card. */
export const useActivatePersonalBrowserAccessGrant = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ grantId, viewport }: {
      grantId: string
      viewport: { width: number; height: number }
    }) => apiClient.post<{ expiresAt: string; sessionId: string }>(
      `/api/browser-personal-access-grants/${grantId}/activate`, { viewport }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.sessions })
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.session(result.sessionId) })
    },
  })
}

/** Cancels a waiting private-login grant and closes its browser if it started. */
export const useRevokePersonalBrowserAccessGrant = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (grantId: string) => apiClient.delete<void>(
      `/api/browser-personal-access-grants/${grantId}`,
    ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.sessions })
      void queryClient.invalidateQueries({ queryKey: browserCloudKeys.threadSessionsRoot })
    },
  })
}
