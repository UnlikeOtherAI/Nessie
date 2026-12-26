import type { ApprovalGateMetadata, ApprovalRequestRecord, CommsEndpoint } from '@nessie/schemas'
import { CommsEndpointSchema } from '@nessie/schemas'

/** The tools whose approval card says who will receive a message once it is approved. */
const SEND_TOOLS = new Set(['clients_reply', 'clients_text', 'email_send', 'email_subscribers_send',
  'gmail_draft_send', 'm365_send', 'mailbox_send'])

/**
 * The card's audience line is written when a send is requested: who "will receive" it. Once the request is
 * answered that line is wrong, so the card says the answer instead. Approval is not delivery, so an approved
 * send is not called sent.
 */
export const answeredSendLine = (
  toolName: string | undefined,
  status: string,
): 'sendApproved' | 'sendNotSent' | null => {
  if (!toolName || !SEND_TOOLS.has(toolName) || status === 'pending') return null
  return status === 'approved' ? 'sendApproved' : 'sendNotSent'
}

/** Presentation evidence only; preview and resolution keep their own server authorization. */
export const clientsApprovalPresentation = (
  gate: ApprovalGateMetadata | null,
  approval: Pick<ApprovalRequestRecord, 'id' | 'toolName' | 'context'> | undefined,
  endpoints: Pick<CommsEndpoint, 'id' | 'provider'>[] | undefined,
): { kind: 'email' | 'other' | 'unknown' | 'not-clients'; conversationPath: string | null } => {
  if (gate?.toolName !== 'clients_reply') return { kind: 'not-clients', conversationPath: null }
  if (!approval || approval.id !== gate.approvalId || approval.toolName !== 'clients_reply') {
    return { kind: 'unknown', conversationPath: null }
  }
  const endpointId = CommsEndpointSchema.shape.id.safeParse(approval.context?.['commsEndpointId'])
  const endpoint = endpointId.success ? endpoints?.find(row => row.id === endpointId.data) : undefined
  if (!endpoint) return { kind: 'unknown', conversationPath: null }
  const conversationId = CommsEndpointSchema.shape.id.safeParse(approval.context?.['commsConversationId'])
  return { kind: endpoint.provider === 'email' ? 'email' : 'other',
    conversationPath: endpoint.provider === 'email' && conversationId.success
      ? `/comms/conversations/${encodeURIComponent(conversationId.data)}` : null }
}
