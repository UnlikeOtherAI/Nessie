import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApprovalGateMetadata, ApprovalRequestRecord, CommsEndpoint } from '@nessie/schemas'
import { clientsApprovalPresentation } from '../src/facades/approvals/presentation.js'

const id = '11111111-1111-4111-8111-111111111111'
const endpointId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'
const gate: ApprovalGateMetadata = { action: 'tool.invoke', approvalId: id,
  status: 'pending', toolName: 'clients_reply' }
const approval = { id, toolName: 'clients_reply', context: { commsEndpointId: endpointId,
  commsConversationId: conversationId } } as ApprovalRequestRecord
const endpoints: Pick<CommsEndpoint, 'id' | 'provider'>[] = [{ id: endpointId, provider: 'email' }]

test('exact selected-team email evidence keeps pending and resolved review quiet with its source doorway', () => {
  for (const status of ['pending', 'rejected', 'approved'] as const) {
    assert.deepEqual(clientsApprovalPresentation({ ...gate, status }, approval, endpoints), {
      kind: 'email', conversationPath: `/comms/conversations/${conversationId}`,
    })
  }
})

test('other Clients providers keep their generic approval even when the text mentions email', () => {
  for (const provider of ['sms', 'facebook', 'instagram', 'whatsapp'] as const) {
    assert.deepEqual(clientsApprovalPresentation(gate, { ...approval, context: {
      ...approval.context, headline: 'Email to send', audience: 'support@example.test',
    } }, [{ id: endpointId, provider }]), { kind: 'other', conversationPath: null })
  }
})

test('missing, malformed, mismatched or stale provider evidence cannot classify an email', () => {
  for (const record of [undefined, { ...approval, id: conversationId },
    { ...approval, context: {} }, { ...approval, context: { commsEndpointId: '../email' } }]) {
    assert.equal(clientsApprovalPresentation(gate, record, endpoints).kind, 'unknown')
  }
  assert.equal(clientsApprovalPresentation(gate, approval, []).kind, 'unknown')
  assert.equal(clientsApprovalPresentation(gate, approval, undefined).kind, 'unknown')
  assert.equal(clientsApprovalPresentation(gate, { ...approval, context: { commsEndpointId: endpointId,
    commsConversationId: '../private' } }, endpoints).conversationPath, null)
  assert.equal(clientsApprovalPresentation(null, approval, endpoints).kind, 'not-clients')
})
