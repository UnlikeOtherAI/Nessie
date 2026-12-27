import { accountKeys } from '../accounts/keys'
import { gmailKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type GmailDraftView = {
  connectionId: string
  id: string
  state: 'draft' | 'updating' | 'update_unknown' | 'sending' | 'dispatching' | 'delivery_unknown' | 'sent' | 'discarded'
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

export const useGmailDraft = (id: string | null) =>
  useApiQuery<GmailDraftView>({
    enabled: id !== null,
    path: `/api/v1/comms/gmail/drafts/${id}`,
    queryKey: gmailKeys.draft(id ?? 'none'),
    refetchOnMount: 'always',
    retry: false,
  })

export const useGmailDraftStatus = (id: string | null) =>
  useApiQuery<GmailDraftActionStatus>({
    enabled: id !== null,
    path: `/api/v1/comms/gmail/drafts/${id}/status`,
    queryKey: gmailKeys.draftStatus(id ?? 'none'),
    refetchInterval: (query) => (
      ['sending', 'dispatching', 'updating'].includes(query.state.data?.state ?? '') ? 1_000 : false
    ),
    retry: false,
    staleTime: 0,
  })

export const useSendGmailDraft = () =>
  useApiMutation<{ status: string; sendAfter?: string }, { id: string; expectedFingerprint?: string }>({
    invalidate: (_data, input) => [gmailKeys.draft(input.id)],
    mutationFn: (api, input) =>
      api.post(
        `/api/v1/comms/gmail/drafts/${input.id}/send`,
        input.expectedFingerprint ? { expectedFingerprint: input.expectedFingerprint } : {},
      ),
  })

export const useUndoGmailSend = () =>
  useApiMutation<{ state: string }, string>({
    invalidate: (_data, id) => [gmailKeys.draft(id)],
    mutationFn: (api, id) => api.post(`/api/v1/comms/gmail/drafts/${id}/undo`),
  })

export const useDiscardGmailDraft = () =>
  useApiMutation<{ state: string }, string>({
    invalidate: (_data, id) => [gmailKeys.draft(id)],
    mutationFn: (api, id) => api.delete(`/api/v1/comms/gmail/drafts/${id}`),
  })

export type SendGrant = {
  id: string
  agentId: string
  agentName: string
  connectionId: string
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

export const useGrantSendAuthorization = () =>
  useApiMutation<{ id: string; expiresAt: string | null }, GrantSendInput>({
    invalidate: [gmailKeys.sendGrants, accountKeys.all],
    mutationFn: (api, input) => api.post('/api/v1/comms/gmail/send-grants', input),
  })

export const useSendGrants = () =>
  useApiQuery<{ grants: SendGrant[] }>({
    path: '/api/v1/comms/gmail/send-grants',
    queryKey: gmailKeys.sendGrants,
  })

export const useRevokeSendGrant = () =>
  useApiMutation<{ revoked: boolean }, string>({
    invalidate: [gmailKeys.sendGrants, accountKeys.all],
    mutationFn: (api, id) => api.delete(`/api/v1/comms/gmail/send-grants/${id}`),
  })
