import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentAccessKeys } from './keys'

/**
 * Pairing an agent with your account, and managing what that produced.
 *
 * The credential these mint acts as you. That is the whole point — an agent
 * reaches exactly what you reach — and it is also why this surface exists: a
 * foothold in your account should be something you can see and take back, not
 * something that only lives in a config file on some machine.
 */

export type AgentAccessScope =
  | 'boards_read'
  | 'boards_write'
  | 'documents_read'
  | 'documents_write'
  | 'clients_read'
  | 'clients_write'
  | 'clients_send'
  | 'website_tools'
  | 'coding_sessions_read'
  | 'coding_sessions_execute'
  | 'agents_read'
  | 'agents_write'
  | 'calendar_read'
  | 'calendar_write'

export type PendingAgentAuthorization = {
  clientName: string
  /** When the credential this would mint stops working, ISO. */
  credentialExpiresAt: string
  /** It has no fixed date: it lasts until revoked or 90 days unused. */
  lastsWhileUsed?: boolean
  requestedScopes: AgentAccessScope[]
}

/**
 * A program asking to sign in through OAuth — ChatGPT, Claude, Claude Code —
 * as the consent screen shows it.
 */
export type PendingAgentOAuthAuthorization = PendingAgentAuthorization & {
  /** Present while an approval this person started is adding its further teams. */
  progress?: AgentAuthorizationProgress
  /**
   * Where the browser goes after the decision. The program's name is whatever
   * it calls itself; this host is the one thing it could not simply claim.
   */
  redirectHost: string
}

/** A further team chosen on the approval screen, by the id the team picker knows it by. */
export type AuthorizationPendingTeam = { label: string; teamRef: string }

export type AgentAuthorizationProgress = {
  /** The approving team, by either id the team picker may know it by. */
  homeTeamRefs: string[]
  /** Teams already added, the approving team first. */
  recorded: { id: string; name: string }[]
  remaining: AuthorizationPendingTeam[]
}

/** One step of an approval: the browser leaves only once `redirectTo` is set. */
export type AgentAuthorizationStep = {
  approved: boolean
  redirectTo: string | null
  remaining: AuthorizationPendingTeam[]
}

/** The teams a connection reaches, the approving one first. */
export type AgentConnectionTeam = { id: string; name: string }

/** One paired agent as an owner sees it, whoever paired it. */
export type OrgAgentAccessCredentialRecord = {
  createdAt: string
  expiresAt: string
  id: string
  label: string
  lastUsedAt: string | null
  revokedAt: string | null
  scopes: AgentAccessScope[]
  teams: AgentConnectionTeam[]
  /** Name and id only — see the route: `User.email` is not a live mirror. */
  user: { displayName: string; id: string }
}

export type AgentAccessCredentialRecord = {
  createdAt: string
  expiresAt: string
  id: string
  label: string
  lastUsedAt: string | null
  revokedAt: string | null
  scopes: AgentAccessScope[]
  teams: AgentConnectionTeam[]
  tokenPrefix: string
}

/**
 * The request behind a pairing code.
 *
 * Only enabled once there is a code to look up: a bare visit to the page is
 * somebody managing their credentials, not approving anything.
 */
export const usePendingAgentAuthorization = (code: string) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: code.trim().length > 0,
    queryFn: () =>
      apiClient.get<PendingAgentAuthorization>(
        `/api/mcp/agent-access/pending?code=${encodeURIComponent(code.trim())}`,
      ),
    queryKey: agentAccessKeys.pending(code.trim()),
    // A rejected pairing code is a definitive answer, not a blip: retrying it
    // three times only makes the person wait several seconds to be told they
    // mistyped. The credential list beside it keeps the default policy.
    retry: false,
    // A code lasts ten minutes and is single use, so a cached "still pending"
    // is worth nothing once it has been decided.
    staleTime: 0,
  })
}

/**
 * The sign-in request behind a consent link (`?authorize=`). Enabled only with
 * an id, and never retried or cached, for the same reasons as a pairing code.
 */
export const usePendingAgentOAuthAuthorization = (requestId: string) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: requestId.length > 0,
    queryFn: () =>
      apiClient.get<PendingAgentOAuthAuthorization>(
        `/api/mcp/agent-access/authorization?request=${encodeURIComponent(requestId)}`,
      ),
    queryKey: agentAccessKeys.authorization(requestId),
    retry: false,
    staleTime: 0,
  })
}

/**
 * Decide a program's sign-in. The answer carries `redirectTo` — the program's
 * own address with the code or the refusal on it — which is where the
 * person's browser goes next, either way.
 */
export const useDecideAgentOAuthAuthorization = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      additionalTeams?: AuthorizationPendingTeam[]
      approve: boolean
      requestId: string
      scopes: AgentAccessScope[]
    }) => apiClient.post<AgentAuthorizationStep>(
      '/api/mcp/agent-access/authorization/decide',
      input,
    ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.credentials })
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.authorizationAll })
    },
  })
}

/**
 * The approval this person left part-way, if any. Adding a further team
 * switches into it, which remounts the admin; this is how the consent screen
 * comes back, without the browser keeping anything.
 */
export const useAgentAuthorizationInProgress = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled,
    queryFn: () =>
      apiClient.get<{ requestId: string | null }>('/api/mcp/agent-access/authorization/in-progress'),
    queryKey: agentAccessKeys.authorizationInProgress,
    retry: false,
    staleTime: 0,
  })
}

/**
 * The steps after Allow when further teams were chosen: add the team this
 * session is in (or drop one that could not be opened), then finish — or
 * cancel, which tells the program no.
 */
export const useAgentAuthorizationTeamSteps = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  // The request itself is answered now and reads as gone; refreshing it would
  // flash "expired" on a screen that is on its way back to the program.
  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: agentAccessKeys.credentials })
    void queryClient.invalidateQueries({ queryKey: agentAccessKeys.authorizationInProgress })
  }
  const addTeam = useMutation({
    mutationFn: (input: { requestId: string; skip?: string }) =>
      apiClient.post<{ remaining: AuthorizationPendingTeam[] }>(
        '/api/mcp/agent-access/authorization/teams',
        input,
      ),
    // The screen lists what is added and what is left.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: agentAccessKeys.authorizationAll }),
  })
  const finish = useMutation({
    mutationFn: (requestId: string) =>
      apiClient.post<AgentAuthorizationStep>('/api/mcp/agent-access/authorization/finish', { requestId }),
    onSuccess: settle,
  })
  const cancel = useMutation({
    mutationFn: (requestId: string) =>
      apiClient.post<AgentAuthorizationStep>('/api/mcp/agent-access/authorization/cancel', { requestId }),
    onSuccess: settle,
  })
  return { addTeam, cancel, finish }
}

export const useAgentAccessCredentials = () => {
  const apiClient = useApiClient()
  return useQuery({
    queryFn: () =>
      apiClient.get<{ credentials: AgentAccessCredentialRecord[] }>(
        '/api/mcp/agent-access/credentials',
      ),
    queryKey: agentAccessKeys.credentials,
  })
}

/**
 * Every paired agent in the organisation. Owner and organisation-admin only —
 * the API refuses anyone else, and the surface that calls this is behind the
 * same gate, so a 403 here is a bug rather than a state to render.
 */
export const useOrgAgentAccessCredentials = (enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled,
    queryFn: () =>
      apiClient.get<{ credentials: OrgAgentAccessCredentialRecord[] }>(
        '/api/mcp/agent-access/org-credentials',
      ),
    queryKey: agentAccessKeys.orgCredentials,
  })
}

export const useDecideAgentAuthorization = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      approve: boolean
      scopes: AgentAccessScope[]
      userCode: string
    }) => apiClient.post('/api/mcp/agent-access/decide', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.credentials })
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.pendingAll })
    },
  })
}

export const useRevokeAgentAccessCredential = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (credentialId: string) =>
      apiClient.post(`/api/mcp/agent-access/credentials/${credentialId}/revoke`),
    onSuccess: () => {
      // Both lists show the same row to different audiences.
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.credentials })
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.orgCredentials })
    },
  })
}
