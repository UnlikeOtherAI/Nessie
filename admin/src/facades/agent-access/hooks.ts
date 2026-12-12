import { ApiClientError } from '@nessie/client-core'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentAccessKeys } from './keys'

const refreshChangedMailboxes = (client: QueryClient, error: unknown) => {
  if (error instanceof ApiClientError && error.code === 'MAILBOX_SELECTION_INVALID') {
    void client.invalidateQueries({ queryKey: agentAccessKeys.mailboxChoicesAll })
  }
}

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
  | 'mail_read'
  | 'mail_write'
  | 'mail_send'
  | 'channels_read'
  | 'channels_write'
  | 'finance_read'
  | 'finance_write'

export type PendingAgentAuthorization = {
  clientName: string
  /** When the credential this would mint stops working, ISO. */
  credentialExpiresAt: string
  /** It has no fixed date: it lasts until revoked or 90 days unused. */
  lastsWhileUsed?: boolean
  requestedScopes: AgentAccessScope[]
  teamAvatarConsent?: { organizationId: string; teamId: string; uoaTeamId: string; proof: string }
}

/**
 * A program asking to sign in through OAuth — ChatGPT, Claude, Claude Code —
 * as the consent screen shows it.
 */
export type PendingAgentOAuthAuthorization = PendingAgentAuthorization & {
  allTeams?: boolean
  resourceTeamId?: string | null
  /** Present while an approval this person started is adding its further teams. */
  progress?: AgentAuthorizationProgress
  /**
   * Where the browser goes after the decision. The program's name is whatever
   * it calls itself; this host is the one thing it could not simply claim.
   */
  redirectHost: string
}

/** A further team chosen on the approval screen, by the id the team picker knows it by. */
export type AuthorizationPendingTeam = { organizationRef: string; teamRef: string }

export type AgentAuthorizationProgress = {
  /** The approving team, by either id the team picker may know it by. */
  homeTeamRefs: string[]
  /** Teams already added, the approving team first. */
  recorded: { id: string; name: string }[]
  remaining: AuthorizationPendingTeam[]
  /** Whether the approval granted mail reading, so each further team gets its own mailbox choice. */
  mailRead: boolean
}

/**
 * A mailbox the person may let a program read, in the team their session is
 * in now. `selectionToken` is the only thing a decision sends back: it names
 * this choice for this person and team, and is worthless anywhere else.
 */
export type AgentAccessMailboxChoice = {
  accountId: string
  address: string
  label: string
  scope: 'personal' | 'shared'
  selectionToken: string
  source: 'gmail' | 'mailbox' | 'microsoft'
}

/** A mailbox a connected program may read, as its owner sees it in the current team. */
export type AgentAccessCredentialMailbox = Omit<AgentAccessMailboxChoice, 'selectionToken'>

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
  resourceTeamId?: string | null
  allTeams?: boolean
  homeTeamId?: string | null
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
        `/api/v1/integrations/mcp/agent-access/pending?code=${encodeURIComponent(code.trim())}`,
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
        `/api/v1/integrations/mcp/agent-access/authorization?request=${encodeURIComponent(requestId)}`,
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
      allTeams?: boolean
      approve: boolean
      mailboxSelections: string[]
      requestId: string
      scopes: AgentAccessScope[]
      teamAvatarConsent?: string
    }) => apiClient.post<AgentAuthorizationStep>(
      '/api/v1/integrations/mcp/agent-access/authorization/decide',
      input,
    ),
    onError: error => refreshChangedMailboxes(queryClient, error),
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
      apiClient.get<{ requestId: string | null }>('/api/v1/integrations/mcp/agent-access/authorization/in-progress'),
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
    onError: error => refreshChangedMailboxes(queryClient, error),
    mutationFn: (input: { mailboxSelections?: string[]; requestId: string; skip?: string }) =>
      apiClient.post<{ remaining: AuthorizationPendingTeam[] }>(
        '/api/v1/integrations/mcp/agent-access/authorization/teams',
        input,
      ),
    // The screen lists what is added and what is left.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: agentAccessKeys.authorizationAll }),
  })
  const finish = useMutation({
    mutationFn: (requestId: string) =>
      apiClient.post<AgentAuthorizationStep>('/api/v1/integrations/mcp/agent-access/authorization/finish', { requestId }),
    onSuccess: settle,
  })
  const cancel = useMutation({
    mutationFn: (requestId: string) =>
      apiClient.post<AgentAuthorizationStep>('/api/v1/integrations/mcp/agent-access/authorization/cancel', { requestId }),
    onSuccess: settle,
  })
  return { addTeam, cancel, finish }
}

export const useMcpAccessInheritance = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const path = '/api/v1/integrations/mcp/agent-access/inheritance'
  const queryKey = agentAccessKeys.credentialInheritance
  type Preference = { enabled: boolean }
  const preference = useQuery({ queryKey, queryFn: () => api.get<Preference>(path) })
  const update = useMutation({
    mutationFn: (enabled: boolean) => api.post<Preference>(path, { enabled }),
    onSuccess: value => { client.setQueryData(queryKey, value) },
  })
  return { preference, update }
}

export const useAgentAccessCredentials = () => {
  const apiClient = useApiClient()
  return useQuery({
    queryFn: () =>
      apiClient.get<{ credentials: AgentAccessCredentialRecord[] }>(
        '/api/v1/integrations/mcp/agent-access/credentials',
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
      apiClient.get<{ credentials: OrgAgentAccessCredentialRecord[]; discoveryComplete?: boolean }>(
        '/api/v1/integrations/mcp/agent-access/org-credentials',
      ),
    queryKey: agentAccessKeys.orgCredentials,
  })
}

export const useDecideAgentAuthorization = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      allTeams?: boolean
      approve: boolean
      mailboxSelections: string[]
      scopes: AgentAccessScope[]
      teamAvatarConsent?: string
      userCode: string
    }) => apiClient.post('/api/v1/integrations/mcp/agent-access/decide', input),
    onError: error => refreshChangedMailboxes(queryClient, error),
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
      apiClient.post(`/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/revoke`),
    onSuccess: () => {
      // Both lists show the same row to different audiences.
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.credentials })
      void queryClient.invalidateQueries({ queryKey: agentAccessKeys.orgCredentials })
    },
  })
}

/**
 * The mailboxes this person may choose for a program, in the team they are in
 * now. Keyed by that team and by the request being decided, and never kept:
 * a token belongs to one decision in one team, so a switch or a new request
 * reads them again rather than reusing old ones.
 */
export const useAgentAccessMailboxChoices = (input: {
  enabled: boolean
  requestKey: string
  teamId: string | null
}) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: input.enabled && Boolean(input.teamId),
    gcTime: 0,
    queryFn: () => apiClient.get<AgentAccessMailboxChoice[]>('/api/v1/integrations/mcp/agent-access/mailboxes'),
    queryKey: agentAccessKeys.mailboxChoices(input.teamId ?? '', input.requestKey),
    // A renewed proof gets a fresh token. Background refetches would untick the person's choices.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    staleTime: 0,
  })
}

/**
 * The mailboxes one of this person's own programs may read in the current
 * team. Never asked for in the organisation's list: only the person who
 * granted them sees which addresses they are.
 */
export const useAgentAccessCredentialMailboxes = (input: {
  credentialId: string
  enabled: boolean
  teamId: string | null
}) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: input.enabled && Boolean(input.teamId),
    queryFn: () => apiClient.get<AgentAccessCredentialMailbox[]>(
      `/api/v1/integrations/mcp/agent-access/credentials/${encodeURIComponent(input.credentialId)}/mailboxes`,
    ),
    queryKey: agentAccessKeys.credentialMailboxes(input.credentialId, input.teamId ?? ''),
  })
}

export const useExpandProgramTeams = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ credentialId, ...body }: { credentialId: string; mode: 'current' | 'all'; teamId: string; mailboxSelections?: string[] }) =>
      api.post(`/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/teams`, body),
    onSuccess: (_, input) => Promise.all([
      cache.invalidateQueries({ queryKey: agentAccessKeys.credentials }),
      cache.invalidateQueries({ queryKey: agentAccessKeys.credentialMailboxes(input.credentialId, input.teamId) }),
    ]),
  })
}
