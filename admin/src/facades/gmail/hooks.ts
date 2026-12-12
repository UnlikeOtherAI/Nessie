import { useQuery,
  useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'

import { useApiClient } from '../../providers/ApiClientProvider'
import { accountKeys } from '../accounts/keys'
import { gmailKeys } from './keys'

/**
 * React-Query facade for the owner-gated Gmail draft surface. Every route is
 * scoped server-side to the session user and answers an indistinguishable 404
 * otherwise, so the client passes no owner id and a non-owner simply gets an
 * error it renders as nothing.
 */

export type GmailDraftView = {
  connectionId: string
  id: string
  state: 'draft' | 'updating' | 'update_unknown' | 'sending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'discarded'
  /** Present only while the owner can still undo a held send. */
  sendAfter?: string | null
  revision: number
  contentFingerprint: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  attachments: { filename: string; mimeType: string; sizeBytes: number; fingerprint?: string }[]
  editable: boolean
  unsupportedReason: 'attachments' | 'non_plain_content' | null
}

export type GmailDraftActionStatus = {
  id: string
  sendAfter: string | null
  state: GmailDraftView['state']
}

export const useGmailDraft = (id: string | null) => {
  const apiClient = useApiClient()
  return useQuery<GmailDraftView>({
    queryKey: gmailKeys.draft(id ?? 'none'),
    queryFn: () => apiClient.get(`/api/v1/comms/gmail/drafts/${id}`),
    enabled: id !== null,
    // A non-owner gets an indistinguishable 404; retrying it would just burn
    // requests to reach the same answer.
    retry: false,
  })
}

/** Content-free owner action state for held-send recovery after a reload. */
export const useGmailDraftStatus = (id: string | null) => {
  const apiClient = useApiClient()
  return useQuery<GmailDraftActionStatus>({
    queryKey: gmailKeys.draftStatus(id ?? 'none'),
    queryFn: () => apiClient.get(`/api/v1/comms/gmail/drafts/${id}/status`),
    enabled: id !== null,
    // Only transient action states poll. A terminal answer stays explicit; it
    // never triggers an automatic resend. Updating returns to draft after the
    // provider restores it, so leaving it unpolled would strand the composer.
    refetchInterval: (query) => ['sending', 'dispatching', 'updating'].includes(query.state.data?.state ?? '') ? 1_000 : false,
    retry: false,
    staleTime: 0,
  })
}

export const useSendGmailDraft = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; expectedFingerprint?: string }) =>
      apiClient.post<{ status: string; sendAfter?: string }>(
        `/api/v1/comms/gmail/drafts/${input.id}/send`,
        input.expectedFingerprint
          ? { expectedFingerprint: input.expectedFingerprint }
          : {},
      ),
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: gmailKeys.draft(input.id) })
    },
  })
}

export const useUndoGmailSend = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ state: string }>(`/api/v1/comms/gmail/drafts/${id}/undo`),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: gmailKeys.draft(id) })
    },
  })
}

export const useDiscardGmailDraft = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ state: string }>(`/api/v1/comms/gmail/drafts/${id}`),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: gmailKeys.draft(id) })
    },
  })
}

export type SendGrant = {
  id: string
  agentId: string
  agentName: string
  connectionId: string
  /** Which mailbox — ambiguous without it once two accounts are connected. */
  accountEmail: string
  mode: 'always' | 'judged'
  boundary: string | null
  decidedCount: number
  askedCount: number
  expiresAt: string | null
  createdAt: string
}

export type GrantSendInput = {
  connectionId: string
  agentId: string
  duration: '10m' | 'today' | '30d' | 'forever'
  mode?: 'always' | 'judged'
  boundary?: string
}

export const useGrantSendAuthorization = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: GrantSendInput) =>
      apiClient.post<{ id: string; expiresAt: string | null }>(
        '/api/v1/comms/gmail/send-grants',
        input,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: gmailKeys.sendGrants })
      // An account page's Used in names the agents allowed to send without asking.
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useSendGrants = () => {
  const apiClient = useApiClient()
  return useQuery<{ grants: SendGrant[] }>({
    queryKey: gmailKeys.sendGrants,
    queryFn: () => apiClient.get('/api/v1/comms/gmail/send-grants'),
  })
}

export const useRevokeSendGrant = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ revoked: boolean }>(`/api/v1/comms/gmail/send-grants/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: gmailKeys.sendGrants })
      // An account page's Used in names the agents allowed to send without asking.
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}
