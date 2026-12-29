import { ApiClientError } from '@nessie/client-core'
import type { ApprovalGateMetadata, ApprovalRequestRecord, EmailDraftPreview, ResolveApprovalBody } from '@nessie/schemas'
import { DocumentPublicationOutcomeSchema, TicketCommentPublicationPreviewSchema } from '@nessie/schemas'
import { approvalKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { useCommsEndpoints } from '../comms/hooks'
import { clientsApprovalPresentation } from './presentation'

export type ApprovalRequest = ApprovalRequestRecord
export type PendingApprovalCount = { count: number }

export const useTodoTemplateApprovals = (agentId: string, templateId?: string) =>
  useApiQuery<ApprovalRequest[]>({
    enabled: Boolean(templateId),
    path: `/api/v1/workflows/approvals?agentId=${agentId}&todoTemplateId=${templateId}&limit=1`,
    queryKey: approvalKeys.todoTemplate(agentId, templateId),
  })

export const useApprovalRequest = (approvalId: string | undefined) =>
  useApiQuery<ApprovalRequest>({
    enabled: Boolean(approvalId),
    keepPrevious: true,
    path: `/api/v1/workflows/approvals/${approvalId}`,
    queryKey: approvalKeys.detail(approvalId),
    refetchInterval: (query) => (query.state.data?.documentPublicationOutcome === 'processing' ? 10_000 : false),
  })

export const useApprovalPresentation = (gate: ApprovalGateMetadata | null) => {
  const approval = useApprovalRequest(gate?.approvalId)
  const exact = !approval.isError && approval.data?.id === gate?.approvalId ? approval.data : undefined
  const endpoints = useCommsEndpoints(gate?.toolName === 'clients_reply' && Boolean(exact))
  return {
    approval: { ...approval, data: exact },
    clients: clientsApprovalPresentation(gate, exact, endpoints.data?.endpoints),
  }
}

type MailSendToolName = 'email_send' | 'email_subscribers_send' | 'gmail_draft_send' | 'mailbox_send' | 'clients_reply'

const MAIL_SEND_TOOLS: readonly MailSendToolName[] = [
  'mailbox_send', 'gmail_draft_send', 'clients_reply', 'email_send', 'email_subscribers_send',
]

const mailSendDraftPath = (toolName: MailSendToolName | undefined, approvalId: string | undefined) =>
  toolName === 'gmail_draft_send' ? `/api/v1/comms/gmail/drafts/approvals/${approvalId}/draft`
    : toolName === 'email_send' ? `/api/v1/comms/agent-email/approvals/${approvalId}/draft`
      : toolName === 'email_subscribers_send' ? `/api/v1/comms/agent-email/approvals/${approvalId}/subscriber-email`
        : toolName === 'clients_reply' ? `/api/v1/comms/approvals/${approvalId}/draft`
          : `/api/v1/comms/mailbox-connections/approvals/${approvalId}/draft`

export const useMailSendApprovalDraft = (
  toolName: MailSendToolName | undefined,
  approvalId: string | undefined,
  active: boolean,
) =>
  useApiQuery<EmailDraftPreview>({
    enabled: Boolean(approvalId && toolName && active),
    path: mailSendDraftPath(toolName, approvalId),
    queryKey: approvalKeys.mailSendDraft(toolName ?? 'mailbox_send', approvalId),
  })

export const usePendingApprovalCount = (enabled = true) =>
  useApiQuery<PendingApprovalCount>({
    enabled,
    path: '/api/v1/workflows/approvals/pending/count',
    queryKey: approvalKeys.pendingCount,
  })

export const useTicketPublicationDraft = (approvalId: string | undefined, enabled: boolean) =>
  useApiQuery({
    enabled: Boolean(approvalId && enabled),
    gcTime: 0,
    path: `/api/v1/workflows/approvals/${approvalId}/ticket-comment`,
    queryKey: approvalKeys.ticketPublication(approvalId),
    retry: false,
    schema: TicketCommentPublicationPreviewSchema,
    staleTime: 0,
  })

export const useResolveApproval = () =>
  useApiMutation<ApprovalRequest, ResolveApprovalBody & { id: string }>({
    mutationFn: (api, { id, ...input }) => api.post(`/api/v1/workflows/approvals/${id}/resolve`, input),
    onError: (error, input, { queryClient }) => {
      if (!(error instanceof ApiClientError)) return
      const details = error.details
      const status = details && typeof details === 'object' && 'status' in details ? details.status : undefined
      if (status !== 'expired' && status !== 'approved' && status !== 'rejected' && status !== 'cancelled') return
      const outcome = DocumentPublicationOutcomeSchema.safeParse(
        details && typeof details === 'object' && 'documentPublicationOutcome' in details
          ? details.documentPublicationOutcome
          : undefined,
      )
      queryClient.setQueryData<ApprovalRequest>(approvalKeys.detail(input.id), (row) => (
        row?.id === input.id
          ? { ...row, status, ...(outcome.success ? { documentPublicationOutcome: outcome.data } : {}) }
          : row
      ))
    },
    onSettled: (_data, _error, _vars, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: approvalKeys.all })
    },
    onSuccess: (row, input, { queryClient }) => {
      if (row?.id === input.id) queryClient.setQueryData(approvalKeys.detail(input.id), row)
      for (const tool of MAIL_SEND_TOOLS) {
        queryClient.removeQueries({ queryKey: approvalKeys.mailSendDraft(tool, input.id) })
      }
    },
  })
