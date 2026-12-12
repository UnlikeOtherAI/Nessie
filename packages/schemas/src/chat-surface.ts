import { BASIC_CATALOG_ID, inspectIntegrationUiCards,
  readBasicChatTextFallbacks, readIntegrationUiCards } from './basic-chat-surface.js'
import { CHAT_CATALOG_ID, catalogDiscovery, chatCatalogPaths, catalogDefinitions } from './chat-catalog.js'
export { AGENT_CARD_CATALOG_ID, CHAT_CATALOG_ID, catalogDiscovery, chatCatalogPaths, catalogDefinitions } from './chat-catalog.js'
import { AgentCardMessageMetadataSchema } from './agent-card-message-schema.js'
import { readOutboxRequestRef } from './outbox.js'
import { DeepWaterNoticeMessageMetadataSchema, isResearchRunRefMessage } from './deep-water-message-metadata.js'
import { readSpecialistTeamRef } from './specialist-team-ref.js'
import { readTaskListPresentation } from './task-list-presentation.js'
import { readReferenceList } from './reference-list.js'
import { readInvestigation, readMessageEmbedIds } from './message-investigation.js'
import { AppSetupCardSchema } from './app-connection-request.js'
import { ApprovalGateMetadataSchema } from './approval-records.js'
import { MessageRefMetadataSchema } from './channel-decision-snapshot.js'
import { readOutcomeJobId, readRunRestart, readRunStop, readWorkflowRunCard, TodoRefSchema } from './chat-component-refs.js'
import { MailSurfaceDoorwayMetadataSchema } from './connected-mail.js'
import { readConversationRef } from './conversation-ref.js'
import { DashboardPresentationMessageMetadataSchema } from './dashboard-presentation.js'
import { AgentHandoffDoorwayMetadataSchema } from './agent-handoff.js'
import { GoogleCapabilityIdSchema } from './google-capability-ids.js'
import { MicrosoftCapabilityIdSchema } from './microsoft-capability-ids.js'
import { readTableCardRef } from './team-data/pointers.js'
import { readTicketWorkStarted, TicketWorkThreadEventSchema } from './ticket-work-thread.js'
import { readVoiceCallRecord } from './voice.js'
import { WorkflowPreviewMessageMetadataSchema } from './workflow-preview.js'
import { readWebSearchCard } from './web-search-card.js'
import { ChatCardTextPresentationSchema } from './chat-card-text-presentation.js'
import { chatComponentMessageParts as messageParts, chatComponentCardKinds as cardKinds,
  CHAT_CARD_TEXT_COMPONENT, readChatComponentPlan, readChatComponents,
  type ChatComponentName, type ChatSurface } from './chat-surface-wire.js'

export { CHAT_CARD_TEXT_COMPONENT, ChatSurfaceSchema, readChatComponents,
  type ChatComponentName, type ChatSurface } from './chat-surface-wire.js'

const entries = Object.entries(messageParts)
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function carriesComponent(
  name: typeof messageParts[keyof typeof messageParts], metadata: Record<string, unknown>, role?: string,
): boolean {
  switch (name) {
    case 'IntegrationResults': return readIntegrationUiCards(metadata).length > 0
      || (role === 'assistant' && readBasicChatTextFallbacks(metadata).length > 0)
    case 'DashboardWidgets': return readMessageEmbedIds(metadata).length > 0
    case 'AgentCard': return AgentCardMessageMetadataSchema.shape.agentCard.safeParse(metadata.agentCard).success
    case 'Tickets': return !!readTaskListPresentation(metadata)
    case 'RecordList': return role === 'assistant' && !!readReferenceList(metadata)
    case 'SelectedEvidence': return role === 'user' && !!readInvestigation(metadata)
    case 'Specialists': return !!readSpecialistTeamRef(metadata)
    case 'SearchResults': return !!readWebSearchCard(metadata)
    case 'Research': return isResearchRunRefMessage(metadata)
    case 'Outbox': return !!readOutboxRequestRef(metadata)
    case 'Outcome': return !!readOutcomeJobId(metadata)
    case 'VoiceCall': return !!readVoiceCallRecord(metadata)
    case 'MessageReference': return MessageRefMetadataSchema.safeParse(metadata.messageRef).success
    case 'Approval': return ApprovalGateMetadataSchema.safeParse(metadata.approvalGate).success
    case 'Dashboard': return DashboardPresentationMessageMetadataSchema.shape.dashboardPresentation.safeParse(metadata.dashboardPresentation).success
    case 'Mail': return MailSurfaceDoorwayMetadataSchema.safeParse(metadata.mailSurfaceDoorway).success
    case 'AppSetup': return AppSetupCardSchema.safeParse(metadata.appSetupCard).success
    case 'ContinueRun': return !!readRunStop(metadata)
    case 'RestartRun': return !!readRunRestart(metadata)
    case 'Progress': return TodoRefSchema.safeParse(metadata.todoRef).success
    case 'Handoff': return AgentHandoffDoorwayMetadataSchema.safeParse(metadata.agentHandoffDoorway).success
    case 'Conversation': return !!readConversationRef(metadata)
    case 'ResearchNotice': return DeepWaterNoticeMessageMetadataSchema.shape.deepWaterNotice.safeParse(metadata.deepWaterNotice).success
    case 'Table': return !!readTableCardRef(metadata)
    case 'WorkflowRun': return !!readWorkflowRunCard(metadata)
    case 'WorkflowPreview': return WorkflowPreviewMessageMetadataSchema.shape.workflowPreview.safeParse(metadata.workflowPreview).success
    case 'TicketWorkEvent': return role === 'system' && TicketWorkThreadEventSchema.safeParse(metadata.ticketWorkEvent).success
    // Only the agent's own acknowledgement: a person's message cannot claim one.
    case 'TicketWorkStarted': return role === 'assistant' && !!readTicketWorkStarted(metadata)
  }
}

function cardComponent(card: unknown): ChatComponentName | undefined {
  if (!isRecord(card)) return
  switch (card.kind) {
    case 'comms_connect':
    case 'email_account_connect': return cardKinds[card.kind]
    case 'google_scope_request': return GoogleCapabilityIdSchema.safeParse(card.capabilityId).success ? 'Permissions' : undefined
    case 'microsoft_scope_request': return MicrosoftCapabilityIdSchema.safeParse(card.capabilityId).success ? 'Permissions' : undefined
    case 'allowed_by_rule': return typeof card.headline === 'string' ? 'RuleReceipt' : undefined
  }
}

function messageComponents(metadata: unknown, role?: string): ChatComponentName[] {
  if (!isRecord(metadata)) return []
  const children: ChatComponentName[] = []
  for (const [key, name] of entries) {
    if (metadata[key] != null && carriesComponent(name, metadata, role)) children.push(name)
  }
  const card = cardComponent(metadata.card)
  if (card) children.push(card)
  return children
}

/** Expand the existing compact, server-authored references only at the display
 * boundary. A regular text message allocates no surface and needs no catalog. */
export function createChatSurface(
  messageId: string, metadata: unknown, threadId: string, role?: string,
): ChatSurface | undefined {
  const visual = messageComponents(metadata, role)
  const needsText = !visual.length && role === 'assistant' && isRecord(metadata)
    && ChatCardTextPresentationSchema.safeParse(metadata.cardTextPresentation).success
  const children = needsText ? [CHAT_CARD_TEXT_COMPONENT] : visual
  if (!children.length) return
  return {
    version: '1.0',
    createSurface: {
      surfaceId: 'message/' + messageId, catalogId: CHAT_CATALOG_ID,
      dataModel: { source: { threadId, messageId } },
      components: [
        { id: 'root', component: 'Column', '@catalogId': BASIC_CATALOG_ID, children },
        ...children.map(component => ({ id: component, component, source: { '@path': '/source' as const } })),
      ],
    },
  }
}

/** Older servers omit the graph. A supplied graph determines the order, but
 * each node still needs its source on the message before replacing transcript text. */
export function resolveMessageChatComponents(
  wire: unknown, messageId: string, threadId: string, metadata: unknown, role?: string,
): ChatComponentName[] | undefined {
  if (wire === undefined) return messageComponents(metadata, role)
  const ordered = readChatComponents(wire, messageId, threadId)
  if (!ordered) return
  const available = messageComponents(metadata, role)
  return ordered.filter(name => available.includes(name))
}

/** Known cards retain their validation when another part needs a text version. */
export function resolveMessageChatComponentPlan(
  wire: unknown, messageId: string, threadId: string, metadata: unknown, role?: string,
) {
  const available = messageComponents(metadata, role)
  const plan = wire === undefined ? { known: available, unsupported: false }
    : readChatComponentPlan(wire, messageId, threadId)
  const integration = wire === undefined || plan?.known.includes('IntegrationResults')
    ? inspectIntegrationUiCards(metadata) : undefined
  return {
    components: plan?.known.filter(name => available.includes(name)
      && (name !== 'IntegrationResults' || !!integration?.results.length)),
    unsupported: plan?.unsupported === true || integration?.unsupported === true,
  }
}

// Generate the published vocabulary from the same registry used for projection.
const names = new Set([...Object.values(messageParts), ...Object.values(cardKinds)])
const components = Object.fromEntries([...names].map(component => [component, {
  type: 'object',
  properties: { component: { const: component }, source: { const: { '@path': '/source' } } },
  required: ['component', 'source'],
}]))

export const chatCatalogDefinition = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://api.nessie.works' + chatCatalogPaths.chat,
  protocolVersion: '1.0',
  catalogId: CHAT_CATALOG_ID,
  title: 'Nessie conversation cards',
  description: 'Resolve /source against the enclosing viewer-projected thread message. '
    + 'GET /api/v1/messaging/threads/{threadId}/messages includes visible TicketWorkEvent system rows. '
    + 'GET /api/v1/messaging/threads/{threadId}/messages/{messageId} serves non-system messages only.',
  metadata: { extensions: { nessie_catalogs: catalogDiscovery } },
  components,
  $defs: catalogDefinitions(components),
}
