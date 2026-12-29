import { ApiClientError } from '@nessie/client-core'
import type { QueryClient } from '@tanstack/react-query'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { agentAccessKeys } from './keys'

export const isInvalidMailboxSelection = (error: unknown) =>
  error instanceof ApiClientError && error.code === 'MAILBOX_SELECTION_INVALID'

export const isAuthorizationEnded = (error: unknown) =>
  error instanceof ApiClientError && (error.code === 'PAIRING_ALREADY_DECIDED' || error.code === 'AUTHORIZATION_REQUEST_INVALID')

const refreshChangedMailboxes = (client: QueryClient, error: unknown) => {
  if (isInvalidMailboxSelection(error)) {
    // Keep an expired list out of reach while its replacement is loading or fails.
    void client.resetQueries({ queryKey: agentAccessKeys.mailboxChoicesAll })
  }
}

export type AgentAccessScope =
  | 'boards_read' | 'boards_write' | 'documents_read' | 'documents_write'
  | 'clients_read' | 'clients_write' | 'clients_send' | 'website_tools'
  | 'coding_sessions_read' | 'coding_sessions_execute' | 'agents_read' | 'agents_write'
  | 'approvals_read' | 'approvals_write'
  | 'calendar_read' | 'calendar_write' | 'mail_read' | 'mail_write' | 'mail_send'
  | 'channels_read' | 'channels_write' | 'finance_read' | 'finance_write'

export type PendingAgentAuthorization = {
  clientName: string
  credentialExpiresAt: string
  lastsWhileUsed?: boolean
  requestedScopes: AgentAccessScope[]
  teamAvatarConsent?: { organizationId: string; teamId: string; uoaTeamId: string; proof: string }
}

export type PendingAgentOAuthAuthorization = PendingAgentAuthorization & {
  allTeams?: boolean
  resourceTeamId?: string | null
  progress?: AgentAuthorizationProgress
  redirectHost: string
}

export type AuthorizationPendingTeam = { organizationRef: string; teamRef: string }

export type AgentAuthorizationProgress = {
  homeTeamRefs: string[]
  recorded: { id: string; name: string }[]
  remaining: AuthorizationPendingTeam[]
  mailRead: boolean
}

export type AgentAccessMailboxChoice = {
  accountId: string
  address: string
  label: string
  scope: 'personal' | 'shared'
  selectionToken: string
  source: 'gmail' | 'mailbox' | 'microsoft'
}

export type AgentAccessCredentialMailbox = Omit<AgentAccessMailboxChoice, 'selectionToken'>

export type AgentAuthorizationStep = {
  approved: boolean
  redirectTo: string | null
  remaining: AuthorizationPendingTeam[]
}

export type AgentConnectionTeam = { id: string; name: string }

export type OrgAgentAccessCredentialRecord = {
  createdAt: string
  expiresAt: string
  id: string
  label: string
  lastUsedAt: string | null
  revokedAt: string | null
  scopes: AgentAccessScope[]
  teams: AgentConnectionTeam[]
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

export const usePendingAgentAuthorization = (code: string) => {
  const trimmed = code.trim()
  return useApiQuery<PendingAgentAuthorization>({
    enabled: trimmed.length > 0,
    path: `/api/v1/integrations/mcp/agent-access/pending?code=${encodeURIComponent(trimmed)}`,
    queryKey: agentAccessKeys.pending(trimmed),
    retry: false,
    staleTime: 0,
  })
}

export const usePendingAgentOAuthAuthorization = (requestId: string) =>
  useApiQuery<PendingAgentOAuthAuthorization>({
    enabled: requestId.length > 0,
    path: `/api/v1/integrations/mcp/agent-access/authorization?request=${encodeURIComponent(requestId)}`,
    queryKey: agentAccessKeys.authorization(requestId),
    retry: false,
    staleTime: 0,
  })

export const useDecideAgentOAuthAuthorization = () =>
  useApiMutation<AgentAuthorizationStep, {
    allTeams?: boolean
    approve: boolean
    mailboxSelections: string[]
    requestId: string
    scopes: AgentAccessScope[]
    teamAvatarConsent?: string
  }>({
    invalidate: [agentAccessKeys.credentials, agentAccessKeys.authorizationAll],
    mutationFn: (api, input) => api.post('/api/v1/integrations/mcp/agent-access/authorization/decide', input),
    onError: (error, _vars, { queryClient }) => refreshChangedMailboxes(queryClient, error),
  })

export const useAgentAuthorizationInProgress = (enabled: boolean) =>
  useApiQuery<{ requestId: string | null }>({
    enabled,
    path: '/api/v1/integrations/mcp/agent-access/authorization/in-progress',
    queryKey: agentAccessKeys.authorizationInProgress,
    retry: false,
    staleTime: 0,
  })

export const useAgentAuthorizationTeamSteps = () => {
  const settleKeys = [agentAccessKeys.credentials, agentAccessKeys.authorizationInProgress] as const
  const addTeam = useApiMutation<{ remaining: AuthorizationPendingTeam[] }, {
    mailboxSelections?: string[]
    requestId: string
    skip?: string
  }>({
    invalidate: [agentAccessKeys.authorizationAll],
    mutationFn: (api, input) => api.post('/api/v1/integrations/mcp/agent-access/authorization/teams', input),
    onError: (error, _vars, { queryClient }) => refreshChangedMailboxes(queryClient, error),
  })
  const finish = useApiMutation<AgentAuthorizationStep, string>({
    invalidate: settleKeys,
    mutationFn: (api, requestId) => api.post('/api/v1/integrations/mcp/agent-access/authorization/finish', { requestId }),
  })
  const cancel = useApiMutation<AgentAuthorizationStep, string>({
    invalidate: settleKeys,
    mutationFn: (api, requestId) => api.post('/api/v1/integrations/mcp/agent-access/authorization/cancel', { requestId }),
  })
  return { addTeam, cancel, finish }
}

export const useMcpAccessInheritance = () => {
  const path = '/api/v1/integrations/mcp/agent-access/inheritance'
  const queryKey = agentAccessKeys.credentialInheritance
  type Preference = { enabled: boolean }
  const preference = useApiQuery<Preference>({ path, queryKey })
  const update = useApiMutation<Preference, boolean>({
    mutationFn: (api, enabled) => api.post<Preference>(path, { enabled }),
    onSuccess: (value, _vars, { queryClient }) => { queryClient.setQueryData(queryKey, value) },
  })
  return { preference, update }
}

export const useAgentAccessCredentials = () =>
  useApiQuery<{ credentials: AgentAccessCredentialRecord[] }>({
    path: '/api/v1/integrations/mcp/agent-access/credentials',
    queryKey: agentAccessKeys.credentials,
  })

export const useOrgAgentAccessCredentials = (enabled: boolean) =>
  useApiQuery<{ credentials: OrgAgentAccessCredentialRecord[]; discoveryComplete?: boolean }>({
    enabled,
    path: '/api/v1/integrations/mcp/agent-access/org-credentials',
    queryKey: agentAccessKeys.orgCredentials,
  })

export const useDecideAgentAuthorization = () =>
  useApiMutation<unknown, {
    allTeams?: boolean
    approve: boolean
    mailboxSelections: string[]
    scopes: AgentAccessScope[]
    teamAvatarConsent?: string
    userCode: string
  }>({
    invalidate: [agentAccessKeys.credentials, agentAccessKeys.pendingAll],
    mutationFn: (api, input) => api.post('/api/v1/integrations/mcp/agent-access/decide', input),
    onError: (error, _vars, { queryClient }) => refreshChangedMailboxes(queryClient, error),
  })

export const useRevokeAgentAccessCredential = () =>
  useApiMutation<unknown, string>({
    invalidate: [agentAccessKeys.credentials, agentAccessKeys.orgCredentials],
    mutationFn: (api, credentialId) => api.post(`/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/revoke`),
  })

export const useAgentAccessMailboxChoices = (input: {
  enabled: boolean
  requestKey: string
  teamId: string | null
}) =>
  useApiQuery<AgentAccessMailboxChoice[]>({
    enabled: input.enabled && Boolean(input.teamId),
    gcTime: 0,
    path: '/api/v1/integrations/mcp/agent-access/mailboxes',
    queryKey: agentAccessKeys.mailboxChoices(input.teamId ?? '', input.requestKey),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    staleTime: 0,
  })

export const useAgentAccessCredentialMailboxes = (input: {
  credentialId: string
  enabled: boolean
  teamId: string | null
}) =>
  useApiQuery<AgentAccessCredentialMailbox[]>({
    enabled: input.enabled && Boolean(input.teamId),
    path: `/api/v1/integrations/mcp/agent-access/credentials/${encodeURIComponent(input.credentialId)}/mailboxes`,
    queryKey: agentAccessKeys.credentialMailboxes(input.credentialId, input.teamId ?? ''),
  })

export const useExpandProgramTeams = () =>
  useApiMutation<unknown, { credentialId: string; mode: 'current' | 'all'; teamId: string; mailboxSelections?: string[] }>({
    waitForInvalidation: true,
    invalidate: (_data, input) => [
      agentAccessKeys.credentials,
      agentAccessKeys.credentialMailboxes(input.credentialId, input.teamId),
    ],
    mutationFn: (api, { credentialId, ...body }) => api.post(`/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/teams`, body),
    onError: (error, _vars, { queryClient }) => refreshChangedMailboxes(queryClient, error),
  })
