import { ApiClientError } from '@nessie/client-core'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { ApprovalRequestRecord, EmailDraftPreview, ResolveApprovalBody } from '@nessie/schemas'
import { DocumentPublicationOutcomeSchema, TicketCommentPublicationPreviewSchema } from '@nessie/schemas'

import { approvalKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { ApprovalGateMetadata } from '@nessie/schemas'
import { useCommsEndpoints } from '../comms/hooks'
import { clientsApprovalPresentation } from './presentation'

// The server-enforced shape (`ApprovalRequestRecordSchema`, parsed on every
// response in `api/src/routes/approvals.ts`) rather than a hand-copied type,
// so a field the server adds or removes cannot silently drift from what this
// client reads.
export type ApprovalRequest = ApprovalRequestRecord

export type PendingApprovalCount = { count: number }

export const useApprovalRequests = (enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<ApprovalRequest[]>({
    enabled,
    queryKey: approvalKeys.all,
    queryFn: () => apiClient.get('/api/v1/workflows/approvals?limit=50'),
  })
}

/** A card resolves its opaque id through the same entitlement-scoped API as /approvals. */
export const useApprovalRequest = (approvalId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<ApprovalRequest>({
    enabled: Boolean(approvalId),
    queryKey: approvalKeys.detail(approvalId),
    queryFn: () => apiClient.get(`/api/v1/workflows/approvals/${approvalId}`),
    placeholderData: keepPreviousData,
    refetchInterval: query => query.state.data?.documentPublicationOutcome === 'processing' ? 10_000 : false,
  })
}

/** Selected-team endpoint facts classify the card even after its frozen preview is gone. */
export const useApprovalPresentation = (gate: ApprovalGateMetadata | null) => {
  const approval = useApprovalRequest(gate?.approvalId)
  const exact = !approval.isError && approval.data?.id === gate?.approvalId ? approval.data : undefined
  const endpoints = useCommsEndpoints(gate?.toolName === 'clients_reply' && Boolean(exact))
  return { approval: { ...approval, data: exact },
    clients: clientsApprovalPresentation(gate, exact, endpoints.data?.endpoints) }
}

type MailSendToolName = 'email_send' | 'email_subscribers_send' | 'gmail_draft_send' | 'mailbox_send' | 'clients_reply'

/** The exact frozen send, visible only to its pinned approver. */
export const useMailSendApprovalDraft = (
  toolName: MailSendToolName | undefined,
  approvalId: string | undefined,
  active: boolean,
) => {
  const apiClient = useApiClient()
  return useQuery<EmailDraftPreview>({
    enabled: Boolean(approvalId && toolName && active),
    queryKey: approvalKeys.mailSendDraft(toolName ?? 'mailbox_send', approvalId),
    queryFn: () => apiClient.get(toolName === 'gmail_draft_send'
      ? `/api/v1/comms/gmail/drafts/approvals/${approvalId}/draft`
      : toolName === 'email_send' ? `/api/v1/comms/agent-email/approvals/${approvalId}/draft`
        : toolName === 'email_subscribers_send' ? `/api/v1/comms/agent-email/approvals/${approvalId}/subscriber-email`
        : toolName === 'clients_reply' ? `/api/v1/comms/approvals/${approvalId}/draft`
        : `/api/v1/comms/mailbox-connections/approvals/${approvalId}/draft`),
    // A different approval can contain somebody else's complete private email.
    // Never paint the previous approval while this exact identity resolves.
    placeholderData: undefined,
  })
}

/** The sidebar badge answers the one decision it represents: is something waiting on me? */
export const usePendingApprovalCount = (enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<PendingApprovalCount>({
    enabled,
    queryKey: approvalKeys.pendingCount,
    queryFn: () => apiClient.get('/api/v1/workflows/approvals/pending/count'),
  })
}

/** An exact owner-only draft; no previous card's private body survives an identity change. */
export const useTicketPublicationDraft = (approvalId: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: Boolean(approvalId && enabled),
    queryKey: approvalKeys.ticketPublication(approvalId),
    queryFn: async () => TicketCommentPublicationPreviewSchema.parse(
      await apiClient.get(`/api/v1/workflows/approvals/${approvalId}/ticket-comment`),
    ),
    placeholderData: undefined,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}

export const useResolveApproval = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: ResolveApprovalBody & { id: string }) =>
      apiClient.post<ApprovalRequest>(`/api/v1/workflows/approvals/${id}/resolve`, input),
    onError: (error, input) => {
      if (!(error instanceof ApiClientError)) return
      const details = error.details
      const status = details && typeof details === 'object' && 'status' in details ? details.status : undefined
      if (status !== 'expired' && status !== 'approved' && status !== 'rejected' && status !== 'cancelled') return
      const outcome = DocumentPublicationOutcomeSchema.safeParse(details && typeof details === 'object'
        && 'documentPublicationOutcome' in details ? details.documentPublicationOutcome : undefined)
      queryClient.setQueryData<ApprovalRequest>(approvalKeys.detail(input.id), row => row?.id === input.id
        ? { ...row, status, ...(outcome.success ? { documentPublicationOutcome: outcome.data } : {}) } : row)
    },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: approvalKeys.all }) },
    onSuccess: (row, input) => {
      if (row?.id === input.id) queryClient.setQueryData(approvalKeys.detail(input.id), row)
      queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft('mailbox_send', input.id) })
      queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft('gmail_draft_send', input.id) })
      queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft('clients_reply', input.id) })
      queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft('email_send', input.id) })
      queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft('email_subscribers_send', input.id) })
    },
  })
}
