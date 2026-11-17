import { useShellAttentionCarrier } from '../realtime/shell-attention-carrier'
import { createAuthSessionApi } from '@nessie/client-core'
import { isAdminRole } from '@nessie/schemas'
import { getBaseUrl } from '../../lib/api-client'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useCallback, useEffect } from 'react'
import type { MeResponse, SessionSummary, UserPreferences } from '@nessie/schemas'
import type { AuthProviderDescriptor } from '../../lib/api-client'
import { resolveNavigationStyle, type NavigationStyle } from '../../lib/navigation-style'
import { uploadMyUoaAvatar } from '../../lib/uploads'
import { authKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSessionQueryClient } from '../../providers/session-query-client'

const bumpMyAvatarRevision = (queryClient: QueryClient): void => {
  queryClient.setQueryData<number>(
    authKeys.myAvatarRevision,
    (current) => (current ?? 0) + 1,
  )
}

export type { SessionSummary } from '@nessie/schemas'

/** Render/query management gate. The API rechecks the live membership on each call. */
export const isOrganizationAdminSession = (me: MeResponse | null): boolean =>
  me?.user.roleIds.some(isAdminRole) ?? false

export const useIsOrganizationAdmin = (): boolean =>
  isOrganizationAdminSession(useAuthSession().me)

/** A menu that only needs providers once opened passes `enabled: open`. */
export const useAuthProviders = ({ enabled = true }: { enabled?: boolean } = {}) => {

  return useQuery<AuthProviderDescriptor[]>({
    queryKey: authKeys.providers,
    queryFn: () => createAuthSessionApi(getBaseUrl()).fetchProviders(),
    enabled,
    staleTime: 60_000,
  })
}

/**
 * The signed-in session, re-read on a cadence the query cache owns.
 *
 * Focus mode and the starred list are preferences a person changes on another
 * device, so the session has to notice. The visible-tab fallback is once a
 * minute until shell attention carries the admitted MeResponse projection.
 * This used to be a `setInterval` plus a
 * `focus`/`visibilitychange` pair inside `FocusModeProvider`, with a hand-rolled
 * request-version counter to stop a late response overwriting a local change.
 * React Query already owns all three: one query deduped across every caller,
 * paused while the tab is hidden (`refetchIntervalInBackground` is false by
 * default), refetched on focus, and cancellable by the preference mutation
 * below. The provider bails on a structurally identical response, so an
 * unchanged poll re-renders none of the ~115 `useAuthSession()` readers.
 */
export const useSessionMe = () => {
  const carrier = useShellAttentionCarrier()
  const apiClient = useApiClient()
  const { applyMeResponse, me } = useAuthSession()
  const sessionClient = useSessionQueryClient()

  const query = useQuery<MeResponse>({
    queryKey: authKeys.me,
    queryFn: () => apiClient.get<MeResponse>('/api/auth/me'),
    enabled: Boolean(me),
    // The session provider has already read `/me` to get here, so seeding the
    // entry with it — fresh for one interval — keeps this from firing a second
    // identical request on the mount that follows sign-in. It also bounds the
    // focus refetch: a burst of tab switches inside the window costs nothing.
    initialData: me ?? undefined,
    refetchInterval: carrier ? false : 60_000,
    refetchOnWindowFocus: !carrier,
    staleTime: 60_000,
  }, sessionClient)

  const { data } = query
  useEffect(() => {
    if (data) void applyMeResponse(data)
  }, [applyMeResponse, data])

  return query
}

export const useUpdatePreferences = () => {
  const apiClient = useApiClient()
  const queryClient = useSessionQueryClient()
  const { applyMeResponse } = useAuthSession()

  return useMutation<MeResponse, Error, UserPreferences>({
    mutationFn: (preferences) =>
      apiClient.patch<MeResponse>('/api/auth/me/preferences', preferences),
    // One write at a time, in the order they were asked for. Each answer is the
    // whole account and seeds `/me` when it lands, so two writes in flight can
    // land in the wrong order and leave the screen on the earlier choice while
    // the account holds the later one — a dropdown changed twice within a round
    // trip. A queued write is still pending, so a control still shows it, and
    // one that fails does not hold up the next (`scope`, TanStack Query).
    scope: { id: 'user-preferences' },
    // A `/me` read that started before this write must not land after it and
    // republish the preference the person just changed. Cancelling it is what
    // the provider's bespoke request-version counter used to do by hand.
    onMutate: () => queryClient.cancelQueries({ queryKey: authKeys.me }),
    onSuccess: async (me) => {
      // The echo is newer than anything the poll holds, so it seeds the entry
      // rather than waiting to be overwritten by the next interval.
      queryClient.setQueryData(authKeys.me, me)
      await applyMeResponse(me)
    },
  })
}

/**
 * The reader's navigation style, read only: what lays a screen out by it
 * (the Channels menu, an agent DM's page and its entry) asks this. Absent reads
 * as Classic. The Documents Finder reads the account's raw choice, which can be
 * absent, itself (`useFinderDefaultView`). `useNavigationStyleSetting` is the
 * one that writes.
 */
export const useNavigationStyle = (): NavigationStyle =>
  resolveNavigationStyle(useAuthSession().me?.user.preferences)

/**
 * The navigation style as a control sees it: what was chosen, and the way to
 * choose again. Two controls write it, Appearance's dropdown and the Finder's
 * view strip.
 *
 * `chosen` is what the person last saved, or what they have just asked for
 * while that write is in flight, so the control that changed it answers at
 * once and rolls back by itself when the write fails: the pending request's
 * value only stands while it is pending. It is undefined for someone who has
 * never chosen, which the Finder reads as "keep the view this device last
 * used"; `style` is the same answer with Classic filled in.
 *
 * `setStyle` writes only a change from `chosen`, so a caller that mirrors
 * another control into the preference can call it on every press, and so a
 * first choice of Classic is recorded rather than left looking like none.
 */
export const useNavigationStyleSetting = () => {
  const { me } = useAuthSession()
  const { isError, isPending, isSuccess, mutate, variables } = useUpdatePreferences()
  const saved = me?.user.preferences?.navigationStyle
  const chosen: NavigationStyle | undefined = isPending ? variables?.navigationStyle ?? saved : saved

  const setStyle = useCallback((next: NavigationStyle) => {
    if (next !== chosen) mutate({ navigationStyle: next })
  }, [chosen, mutate])

  return {
    chosen,
    saveFailed: isError,
    saved: isSuccess,
    saving: isPending,
    setStyle,
    style: resolveNavigationStyle({ navigationStyle: chosen }),
  }
}

export type AgentSetupMode = NonNullable<UserPreferences['agentSetupMode']>

/**
 * Which agent setup the person last used, and the way to change it: Simple
 * asks a few questions, Advanced shows every option. Absent reads as Simple.
 *
 * Shaped like {@link useNavigationStyleSetting}: `mode` answers at once while
 * the write is in flight and rolls back by itself when it fails, and `setMode`
 * writes only a change, so a tab strip can call it on every press.
 */
export const useAgentSetupModeSetting = () => {
  const { me } = useAuthSession()
  const { isPending, mutate, variables } = useUpdatePreferences()
  const saved = me?.user.preferences?.agentSetupMode
  const chosen: AgentSetupMode | undefined = isPending ? variables?.agentSetupMode ?? saved : saved

  const setMode = useCallback((next: AgentSetupMode) => {
    if (next !== (chosen ?? 'simple')) mutate({ agentSetupMode: next })
  }, [chosen, mutate])

  return { mode: chosen ?? 'simple', setMode }
}

// The signed-in user's active sessions (one per device/login), with the current
// one flagged so the UI can label it and avoid surprising self-logout.
export const useSessions = () => {
  const apiClient = useApiClient()

  return useQuery<SessionSummary[]>({
    queryKey: authKeys.sessions,
    queryFn: () => apiClient.get('/api/auth/sessions'),
  })
}

export const useRevokeSession = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (sessionId: string) =>
      apiClient.delete<{ revoked: number }>(`/api/auth/sessions/${sessionId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: authKeys.sessions })
    },
  })
}

export const useChangePassword = () => {
  const apiClient = useApiClient()

  return useMutation<{ ok: boolean }, Error, { currentPassword: string; newPassword: string }>({
    mutationFn: (input) => apiClient.post('/api/auth/password', input),
  })
}

// Set (attachment id) or clear (null) the signed-in user's local avatar. Only
// reachable in deployments with no UOA — a UOA session's profile photo belongs
// to UOA and the API refuses this route with PROFILE_MANAGED_BY_SSO.
export const useUpdateMyAvatar = () => {
  const apiClient = useApiClient()
  const { applyMeResponse } = useAuthSession()

  return useMutation<MeResponse, Error, string | null>({
    mutationFn: (avatarAttachmentId) =>
      apiClient.patch<MeResponse>('/api/auth/me/avatar', { avatarAttachmentId }),
    onSuccess: (me) => applyMeResponse(me),
  })
}

/**
 * The UOA-hosted profile photo lives behind one fixed relay URL, so a fresh
 * upload would keep showing the old image everywhere it is rendered. This is
 * the shared cache-buster the profile panel and the account button read, bumped
 * by a successful change — the same pattern as the team avatar. Deliberately
 * client-only: nothing fetches it, so it never refetches or resets on its own.
 */
export const useMyAvatarRevision = (): number => {
  const { data } = useQuery({
    queryKey: authKeys.myAvatarRevision,
    queryFn: () => 0,
    initialData: 0,
    gcTime: Infinity,
    staleTime: Infinity,
  })
  return data
}

/** Replace the signed-in person's photo at UnlikeOtherAI, which owns it. */
export const useUploadMyUoaAvatar = () => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()

  return useMutation<void, Error, File>({
    mutationFn: (file) => uploadMyUoaAvatar(file, token),
    onSuccess: () => bumpMyAvatarRevision(queryClient),
  })
}

/** Clear it; UOA falls back to its provider proxy or generated image. */
export const useRemoveMyUoaAvatar = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<{ ok: boolean }, Error, void>({
    mutationFn: () => apiClient.delete<{ ok: boolean }>('/api/auth/me/avatar/uoa'),
    onSuccess: () => bumpMyAvatarRevision(queryClient),
  })
}

export const isSuperAdminSession = (me: MeResponse | null): boolean => me?.user.superAdmin ?? false
export const useIsSuperAdmin = (): boolean => isSuperAdminSession(useAuthSession().me)
