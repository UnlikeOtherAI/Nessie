import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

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

export type PendingAgentAuthorization = {
  clientName: string
  /** When the credential this would mint stops working, ISO. */
  credentialExpiresAt: string
  requestedScopes: AgentAccessScope[]
}

/** One paired agent as an owner sees it, whoever paired it. */
export type OrgAgentAccessCredentialRecord = {
  createdAt: string
  expiresAt: string
  id: string
  label: string
  lastUsedAt: string | null
  revokedAt: string | null
  scopes: AgentAccessScope[]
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
      apiClient.get<{ credentials: OrgAgentAccessCredentialRecord[] }>(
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
      approve: boolean
      scopes: AgentAccessScope[]
      userCode: string
    }) => apiClient.post('/api/v1/integrations/mcp/agent-access/decide', input),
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
