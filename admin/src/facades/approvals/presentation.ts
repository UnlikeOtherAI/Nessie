import type { ApprovalGateMetadata, ApprovalRequestRecord, CommsEndpoint } from '@nessie/schemas'
import { CommsEndpointSchema } from '@nessie/schemas'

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
