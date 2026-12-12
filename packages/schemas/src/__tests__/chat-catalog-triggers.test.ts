import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/executor-protocol/messaging'
import { AgentRunNoticeSchema } from '../agent-run-notice.js'
import { APPROVAL_ACTIONS, type ApprovalAction } from '../approval-records.js'
import { BASIC_CATALOG_ID, readIntegrationUiCards } from '../basic-chat-surface.js'
import {
  CHAT_CATALOG_ID, chatCatalogDefinition, createChatSurface, readChatComponents,
  resolveMessageChatComponentPlan, resolveMessageChatComponents, type ChatComponentName,
} from '../chat-surface.js'

// Keep the enclosing message, referenced resource and thread distinct. None of
// the producer's resource ids or display data belong in the graph's bindings.
const messageId = '033e868e-98aa-4c2d-a11b-4bff699431ef'
const threadId = '825bec63-4217-49a0-8fd5-6f46f836f031'
const resource = 'a47c4187-b13f-46b0-abf0-7d79d42b4db9'
const revision = '02199b7a-20e0-4293-80bb-e7eb27143dab'
const ref = { messageRef: { messageId: resource } }
const url = 'https://example.org/checklist'
const query = 'release checks'
const result = { position: 1, title: 'Release checklist', url }
const call = { voiceSessionId: resource, turnCount: 2, durationMs: 30000, transcriptAttachmentId: revision }
const integration = { kind: 'integration', productSlug: 'deep-water', status: 'completed', title: 'Release summary' }

test('an unsupported catalog name preserves the valid cards on the same message', () => {
  const original = createChatSurface(messageId, ref, threadId, 'assistant')!
  const graph = original.createSurface
  const future = {
    ...original,
    createSurface: {
      ...graph,
      dataModel: { ...graph.dataModel, delivery: { newDay: 'Friday' } },
      components: [
        { ...graph.components[0], children: ['MessageReference', 'FutureWidget'] },
        graph.components[1],
        { id: 'FutureWidget', component: 'FutureWidget', source: { '@path': '/source' },
          delivery: { '@path': '/delivery' } },
      ],
    },
  }
  assert.equal(readChatComponents(future, messageId, threadId), undefined)
  assert.deepEqual(resolveMessageChatComponentPlan(future, messageId, threadId, ref, 'assistant'),
    { components: ['MessageReference'], unsupported: true })
  assert.deepEqual(resolveMessageChatComponentPlan(future, resource, threadId, ref, 'assistant'),
    { components: undefined, unsupported: false })
})

test('unsupported Basic results stay distinct from supported results and ordinary messages', () => {
  const basic = {
    version: '1.0',
    createSurface: {
      catalogId: BASIC_CATALOG_ID, surfaceId: 'example',
      components: [{ id: 'root', component: 'FutureWidget' }],
    },
  }
  const combined = { uiCards: [basic, integration] }
  assert.deepEqual(resolveMessageChatComponentPlan(undefined, messageId, threadId, combined, 'assistant'),
    { components: ['IntegrationResults'], unsupported: true })
  assert.deepEqual(resolveMessageChatComponentPlan(undefined, messageId, threadId, { uiCards: [basic] }, 'assistant'),
    { components: [], unsupported: true })
  const wire = createChatSurface(messageId, combined, threadId, 'assistant')
  assert.deepEqual(resolveMessageChatComponentPlan(wire, messageId, threadId, { uiCards: [basic] }, 'assistant'),
    { components: [], unsupported: true })
  assert.deepEqual(resolveMessageChatComponentPlan(undefined, messageId, threadId, { uiCards: [integration] }, 'assistant'),
    { components: ['IntegrationResults'], unsupported: false })
  assert.deepEqual(resolveMessageChatComponentPlan(undefined, messageId, threadId, undefined, 'assistant'),
    { components: [], unsupported: false })
})

test('the server text presentation marker requests text without drawing a card', () => {
  const marker = 'CardTextPresentation'
  const wire = {
    version: '1.0',
    createSurface: {
      catalogId: CHAT_CATALOG_ID, surfaceId: 'message/' + messageId,
      dataModel: { source: { messageId, threadId } },
      components: [
        { id: 'root', component: 'Column', '@catalogId': BASIC_CATALOG_ID, children: [marker] },
        { id: marker, component: marker, source: { '@path': '/source' } },
      ],
    },
  }
  assert.deepEqual(resolveMessageChatComponentPlan(wire, messageId, threadId, undefined, 'assistant'),
    { components: [], unsupported: true })
})

type Example = { component: ChatComponentName; metadata: Record<string, unknown>; role?: 'user' | 'system'; variant?: string }

function approval(action: ApprovalAction, fields: Record<string, unknown> = {}): Example {
  return { component: 'Approval', variant: String(fields.toolName ?? action),
    metadata: { approvalGate: { action, approvalId: resource, status: 'pending', ...fields } } }
}

function toolGate(toolName: string): Example {
  return approval(APPROVAL_ACTIONS.toolInvoke, { toolName, runId: revision, checkpointId: resource,
    notice: AgentRunNoticeSchema.parse(toolName === 'ticket_comment_add'
      ? { version: 1, partial: false, key: 'approval_ticket' }
      : { version: 1, partial: false, key: 'approval_tool', toolName }) })
}

// Message shapes written by the producers in docs/research/nessie-chat-card-triggers.md.
// Approval context, resolved records, and action eligibility belong to the respective presenters.
const examples: Example[] = [
  { component: 'SelectedEvidence', role: 'user', variant: 'search', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
    investigation: { selection: { kind: 'search', messageId: resource, query, url, page: 1 } } } },
  { component: 'SelectedEvidence', role: 'user', variant: 'chart', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
    investigation: { selection: { kind: 'chart', messageId: resource, embedId: revision,
      fetchedAt: '2026-11-22T10:00:00Z', period: 'May', endPeriod: 'June' } } } },
  { component: 'MessageReference', metadata: ref },
  toolGate('mcp_message_send'),
  toolGate('email_send'),
  toolGate('mailbox_send'),
  toolGate('gmail_draft_send'),
  toolGate('clients_reply'),
  toolGate('ticket_comment_add'),
  approval(APPROVAL_ACTIONS.deepCrmToolContinue, { runId: revision, toolName: 'mcp_crm_record_delete' }),
  approval(APPROVAL_ACTIONS.clientsBatchSend),
  approval(APPROVAL_ACTIONS.clientsRecordApply),
  approval(APPROVAL_ACTIONS.clientsServiceRun),
  approval(APPROVAL_ACTIONS.knowledgePagePublish),
  approval(APPROVAL_ACTIONS.agentTodoTemplatePublish),
  { component: 'VoiceCall', variant: 'compacted', metadata: { voiceCall: { ...call, compacted: true } } },
  { component: 'VoiceCall', variant: 'before compaction', metadata: { voiceCall: call } },
  { component: 'IntegrationResults', metadata: { uiCards: [integration] } },
  { component: 'DashboardWidgets', metadata: { dashboardEmbeds: [{ embedId: resource }] } },
  { component: 'Dashboard', metadata: { dashboardPresentation: { dashboardId: resource, schemaVersion: 1 } } },
  { component: 'Tickets', metadata: { taskListPresentation: { schemaVersion: 1, taskIds: [resource] } } },
  ...['documents', 'email', 'crm'].map((kind): Example => ({ component: 'RecordList', variant: kind,
    metadata: { referenceList: { schemaVersion: 1, kind } } })),
  { component: 'Mail', metadata: { mailSurfaceDoorway: { source: 'mailbox', accountId: resource,
    mode: 'thread', folder: 'INBOX', threadId: '42' } } },
  { component: 'AppSetup', metadata: { appSetupCard: { card: { kind: 'app_connect_request', requestId: resource, schemaVersion: 1 } } } },
  { component: 'ContinueRun', metadata: { runStop: { runId: resource, stopReason: 'wound_down', continuable: true, checkpointId: revision } } },
  { component: 'RestartRun', metadata: { runRestart: { restartable: true, runId: resource } } },
  { component: 'AgentCard', metadata: { agentCard: { schemaVersion: 1, cardId: resource } } },
  { component: 'Outcome', metadata: { outcomeJobId: resource } },
  { component: 'Specialists', metadata: { specialistTeamRef: { schemaVersion: 1, rootAgentId: resource, revision } } },
  { component: 'SearchResults', metadata: { webSearch: {
    schemaVersion: 1, provider: 'fixture', query, page: 1, count: 1, hasMore: false, results: [result],
  } } },
  { component: 'Progress', metadata: { todoRef: { todoId: resource } } },
  { component: 'Handoff', metadata: { agentHandoffDoorway: {
    targetSlug: 'agent-designer', targetName: 'Agent Designer', channelId: resource, threadId: revision,
  } } },
  { component: 'Conversation', metadata: { conversationRef: {
    schemaVersion: 1, agentId: resource, channelId: messageId, threadId: revision,
  } } },
  { component: 'Research', metadata: { researchRunRef: { schemaVersion: 1, runId: resource } } },
  { component: 'ResearchNotice', metadata: { deepWaterNotice: { schemaVersion: 1, runId: resource, kind: 'failed' } } },
  { component: 'Outbox', metadata: { outboxRequestRef: { schemaVersion: 1, requestId: resource } } },
  { component: 'Table', metadata: { tableRef: { tableId: resource, viewId: revision } } },
  { component: 'WorkflowRun', metadata: { workflowRun: { status: 'failed', workflowRunId: resource, installationId: revision } } },
  { component: 'WorkflowPreview', metadata: { workflowPreview: { workflowTemplateId: resource } } },
  { component: 'TicketWorkEvent', role: 'system', variant: 'wake', metadata: {
    ticketWorkEvent: { kind: 'woken', workId: resource, reason: 'pickup', summary: 'Work started.' },
  } },
  { component: 'TicketWorkEvent', role: 'system', variant: 'stop', metadata: {
    ticketWorkEvent: { kind: 'stopped', workId: resource, reason: 'limit_wakes', summary: '30 wakes used' },
  } },
  { component: 'TicketWorkEvent', role: 'system', variant: 'document', metadata: {
    ticketWorkEvent: { kind: 'document_woken', triggerId: resource, reason: 'document_changed', summary: 'Document changed' },
  } },
  { component: 'TicketWorkEvent', role: 'system', variant: 'cancelled reminder', metadata: {
    ticketWorkEvent: { kind: 'reminder_cancelled', workId: resource, reminderId: revision, summary: 'Reminder cancelled' },
  } },
  { component: 'TicketWorkStarted', metadata: { ticketWorkStarted: { schemaVersion: 1, workId: resource, taskId: revision } } },
  { component: 'ConnectComms', metadata: { card: { kind: 'comms_connect', providers: ['google', 'slack'] } } },
  { component: 'ConnectEmail', metadata: { card: { kind: 'email_account_connect', scope: 'team' } } },
  { component: 'Permissions', variant: 'Google', metadata: { card: { kind: 'google_scope_request', capabilityId: 'gmail.send', remedy: 'grant' } } },
  { component: 'Permissions', variant: 'Microsoft', metadata: { card: { kind: 'microsoft_scope_request', capabilityId: 'mail.read', remedy: 'connect' } } },
  { component: 'RuleReceipt', metadata: { card: { kind: 'allowed_by_rule', headline: 'Send reply', audience: 'The customer' } } },
]

test('every published component has an emitter-shaped example', () => {
  const covered = new Set(examples.map(({ component }) => component))
  assert.deepEqual(covered, new Set(Object.keys(chatCatalogDefinition.components)))
})

for (const { component, metadata, variant, role = 'assistant' } of examples) {
  test([component, variant].filter(Boolean).join(' / '), () => {
    const alone = createChatSurface(messageId, metadata, threadId, role)
    assert.deepEqual(readChatComponents(alone, messageId, threadId), [component])

    const sibling = component === 'MessageReference' ? { workflowPreview: { workflowTemplateId: revision } } : ref
    const expected = component === 'MessageReference' ? [component, 'WorkflowPreview']
      : component === 'SelectedEvidence' ? [component, 'MessageReference'] : ['MessageReference', component]
    const combined = { ...metadata, ...sibling }
    const surface = createChatSurface(messageId, combined, threadId, role)
    assert.ok(surface)
    assert.equal(surface.createSurface.catalogId, CHAT_CATALOG_ID)
    assert.deepEqual(surface.createSurface.dataModel, { source: { messageId, threadId } })
    assert.deepEqual(surface.createSurface.components, [
      { id: 'root', component: 'Column', '@catalogId': BASIC_CATALOG_ID, children: expected },
      ...expected.map(name => ({ id: name, component: name, source: { '@path': '/source' } })),
    ])
    for (const wire of [undefined, surface]) {
      assert.deepEqual(resolveMessageChatComponents(wire, messageId, threadId, combined, role), expected)
    }
    assert.equal(resolveMessageChatComponents(surface, resource, threadId, combined, role), undefined)
    assert.equal(resolveMessageChatComponents(surface, messageId, revision, combined, role), undefined)
  })
}

test('dispatch preserves all sibling positions and follows a supplied graph in its own order', () => {
  const seen = new Set<ChatComponentName>()
  const mixed = examples.filter(({ component, metadata, role = 'assistant' }) => {
    if (role !== 'assistant' || 'card' in metadata || seen.has(component)) return false
    seen.add(component)
    return true
  })
  const metadata = Object.assign({}, ...[...mixed].reverse().map(example => example.metadata))
  const expected = mixed.map(example => example.component)
  const surface = createChatSurface(messageId, metadata, threadId, 'assistant')
  assert.ok(surface)
  assert.deepEqual(readChatComponents(surface, messageId, threadId), expected)
  const root = surface.createSurface.components[0]
  assert.ok(root?.component === 'Column')
  root.children.reverse()
  assert.deepEqual(resolveMessageChatComponents(surface, messageId, threadId, metadata, 'assistant'), expected.reverse())
})

test('wrong role or missing person authorship cannot admit evidence, records or a ticket event', () => {
  for (const { component, metadata, role = 'assistant' } of examples.filter(example =>
    ['SelectedEvidence', 'RecordList', 'TicketWorkEvent', 'TicketWorkStarted'].includes(example.component))) {
    const wire = createChatSurface(messageId, metadata, threadId, role)
    for (const other of ['assistant', 'user', 'system', 'tool'].filter(value => value !== role)) {
      assert.equal(createChatSurface(messageId, metadata, threadId, other), undefined, component)
      assert.deepEqual(resolveMessageChatComponents(wire, messageId, threadId, metadata, other), [])
    }
    if (component === 'SelectedEvidence') {
      const unmarked = { investigation: metadata.investigation }
      assert.equal(createChatSurface(messageId, unmarked, threadId, role), undefined)
      assert.deepEqual(resolveMessageChatComponents(wire, messageId, threadId, unmarked, role), [])
    }
  }
})

test('unusable and historical metadata leaves the transcript and valid siblings available', () => {
  for (const marker of [
    { voiceCall: {} }, { voiceCall: { ...call, durationMs: -1 } }, { outcomeJobId: 'bad' },
    { dashboardEmbeds: [{}] }, { approvalGate: { action: 'tool.invoke' } },
    { runStop: { continuable: false, runId: resource, stopReason: 'paused' } },
    { runRestart: { restartable: false, runId: resource } }, { ticketWorkEvent: { kind: 'woken' } },
    { ticketWorkStarted: { schemaVersion: 1, workId: resource } },
    { card: { kind: 'microsoft_scope_request', capabilityId: 'gmail.send' } },
    { card: { kind: 'google_scope_request', capabilityId: 'mail.read' } }, { card: { kind: 'allowed_by_rule' } },
    { card: { kind: 'gmail_draft', draftActionId: resource } },
    { taskPresentation: { schemaVersion: 1, changes: ['status'], taskId: resource } },
    { documentRef: { title: 'Notes', published: true, pageId: resource, spaceId: revision, sessionId: messageId } },
    { uiCards: [{ ...integration, kind: 'deep_research' }] },
  ]) {
    assert.equal(createChatSurface(messageId, marker, threadId, 'system'), undefined)
    const mixed = createChatSurface(messageId, { ...marker, ...ref }, threadId, 'system')
    assert.deepEqual(readChatComponents(mixed, messageId, threadId), ['MessageReference'])
  }
  const active = { ...integration, actions: [
    { label: 'Research', type: 'open_deep_water_research_launcher', preset: { query } },
    { label: 'Read', type: 'link', href: url },
  ] }
  assert.deepEqual(readIntegrationUiCards({ uiCards: [active] }), [
    { ...integration, actions: [{ label: 'Read', type: 'link', href: url }] },
  ])
})

test('a stale graph cannot suppress the message text through a missing or malformed voice record', () => {
  const wire = createChatSurface(messageId, { ...ref, voiceCall: call }, threadId, 'assistant')
  for (const voiceCall of [undefined, {}, [], 'bad']) {
    assert.deepEqual(resolveMessageChatComponents(wire, messageId, threadId, { voiceCall }, 'assistant'), [])
    assert.deepEqual(resolveMessageChatComponents(wire, messageId, threadId, { ...ref, voiceCall }, 'assistant'), ['MessageReference'])
  }
})
