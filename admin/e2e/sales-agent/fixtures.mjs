// What the sales agent's Clients screens read, in the routes' own shapes
// (docs/standards/clients-records.md → "Admin surface",
// docs/standards/nessie-recruits.md): the records a customer run left on
// Dana's Facebook conversation, the bell's customer-run alerts, the Sales
// Director on the shelf, and agents on a channel with their instructions.
// Laid over the Clients fixture with `page.route`, which answers before the
// context's own routes, so the base fixture stays as every other suite has it.
import { fileIds } from '../comms/attachment-fixtures.mjs'
import { META_NOW, metaIds } from '../comms/meta-fixtures.mjs'

export const salesIds = {
  salesDirector: 'a5000000-0000-4000-8000-000000000001',
  maya: 'a5000000-0000-4000-8000-000000000002',
  crmTeam: 'a5000000-0000-4000-8000-000000000003',
  approvalStage: 'a5000000-0000-4000-8000-000000000010',
  approvalFollowUp: 'a5000000-0000-4000-8000-000000000011',
}

const at = (minutes) => new Date(Date.parse(META_NOW) + minutes * 60_000).toISOString()
const entryId = (n) => `a5000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
const juno = { id: metaIds.juno, name: 'Juno' }
const clientRecord = { provider: 'deepcrm', teamId: salesIds.crmTeam, objectId: 'contacts', recordId: 'dana-whitfield' }
const proposal = (fields = {}) => ({
  clientRecord, clientLabel: 'Dana Whitfield', currentStage: 'Enquiry', assigneeName: 'Maya Lindqvist', ...fields,
})

/** Dana's first, third, fourth and latest messages carry what Juno recorded; the receipt message was flagged. */
export const MESSAGES = {
  first: 'b0000000-0000-4000-8000-000000000001',
  photos: 'b0000000-0000-4000-8000-000000000003',
  deleted: 'b0000000-0000-4000-8000-000000000004',
  latest: 'b0000000-0000-4000-8000-000000000007',
  flagged: fileIds.message,
}

const entry = (n, inboundMessageId, kind, status, value, extra = {}) => ({
  id: entryId(n), inboundMessageId, kind, status, value: { kind, ...value }, agent: juno,
  approvalId: null, failureReason: null, proposal: null, canDecide: true,
  createdAt: at(-150 + n), settledAt: status === 'applied' ? at(-149 + n) : null, ...extra,
})

/**
 * Every line the timeline draws, each under the message it was recorded for.
 * `canDecide` is the reader's: someone who answers the channel, or not.
 */
export const conversationRecords = ({ canDecide = true } = {}) => ({
  flaggedMessageIds: [MESSAGES.flagged],
  records: [
    entry(1, MESSAGES.first, 'outcome', 'applied', { outcome: 'interested' }),
    entry(2, MESSAGES.first, 'note', 'applied', { text: 'Collector; asked about signed first editions before.' }),
    entry(3, MESSAGES.first, 'notify', 'applied', { reason: 'hot_lead' }),
    entry(4, MESSAGES.photos, 'stage', 'applied', { stage: 'Qualified' }, { proposal: proposal(), canDecide }),
    entry(5, MESSAGES.photos, 'follow_up', 'declined',
      { assigneeUserId: salesIds.maya, dueDate: '2026-09-30', title: 'Call Dana about the signed edition' },
      { proposal: proposal(), failureReason: 'cancelled', canDecide }),
    entry(6, MESSAGES.deleted, 'stage', 'expired', { stage: 'Proposal sent' },
      { proposal: proposal(), failureReason: 'expired', canDecide }),
    entry(7, MESSAGES.deleted, 'follow_up', 'failed',
      { assigneeUserId: salesIds.maya, dueDate: '2026-10-02', title: 'Send the price list for the collector set' },
      { proposal: proposal(), failureReason: 'crm_confirmation', canDecide }),
    entry(8, MESSAGES.latest, 'stage', 'awaiting_approval', { stage: 'Reserved' },
      { proposal: proposal(), approvalId: salesIds.approvalStage, canDecide }),
    entry(9, MESSAGES.latest, 'follow_up', 'awaiting_approval',
      { assigneeUserId: salesIds.maya, dueDate: '2026-10-03', title: 'Hold a signed copy until Saturday' },
      { proposal: proposal(), approvalId: salesIds.approvalFollowUp, canDecide }),
    entry(10, MESSAGES.latest, 'return_at', 'scheduled', { at: '2026-10-02T09:00:00.000Z' }),
  ],
})

/** The note Juno kept is a note in the conversation, as the applier writes it. */
export const junoNote = {
  id: 'b0000000-0000-4000-8000-0000000000a1', streamId: null, kind: 'note',
  body: 'Collector; asked about signed first editions before.', occurredAt: at(-178),
  authorLabel: 'Juno', authorKind: 'agent', authorUserId: null, deliveryState: null, replyDisposition: null,
  attachments: [], deletedByCustomer: false, deliveryErrorCode: null, deliveredAt: null, readAt: null,
}

const alert = (n, reason, customerLabel) => ({
  id: `a5000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`, kind: 'clients_attention',
  messageId: null, rootMessageId: null, threadId: null, channelId: null, channelLabel: null, projectId: null,
  taskId: null, knowledgePageId: null, triggerId: null, boardSourceId: null, workflowRunId: null, callId: null,
  metadata: null, actorUserId: null, actorAgentId: metaIds.juno, actorDisplayName: null, readAt: null,
  createdAt: at(-n * 7), commsEndpointId: metaIds.facebook, commsConversationId: metaIds.dana,
  clientsAttention: { reason, provider: 'facebook', channelLabel: 'Harbour Books', customerLabel, agentName: 'Juno' },
})

/** The four kinds of customer-run alert the bell rows carry. */
export const ALERTS = [
  alert(1, 'customer_hot_lead', 'Dana Whitfield'),
  alert(2, 'customer_complaint', 'Zoë Müller'),
  alert(3, 'customer_message_flagged', 'Łukasz'),
  alert(4, 'customer_screening_limit', 'Marta Nowak'),
]

export const recruits = (mood = 'hire') => ({ recruits: [{
  access: [], minimumAge: null, offeredTo: 'adults',
  agentCount: 1, available: true, canHire: true, hiredAgentId: mood === 'hired' ? salesIds.salesDirector : null,
  key: 'sales-director', listing: null, skillReview: null,
}] })

export const json = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status,
})
