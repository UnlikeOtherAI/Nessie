import { BASIC_CATALOG_ID, readIntegrationUiCards } from './basic-chat-surface.js'
import { z } from 'zod'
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
import { TicketWorkThreadEventSchema } from './ticket-work-thread.js'
import { readVoiceCallRecord } from './voice.js'
import { WorkflowPreviewMessageMetadataSchema } from './workflow-preview.js'
import { readWebSearchCard } from './web-search-card.js'

/** This catalog's product components read their own message and use the viewer's
 * normal resource endpoints. No form value or resource snapshot travels here. */
const messageParts = {
  investigation: 'SelectedEvidence',
  messageRef: 'MessageReference',
  approvalGate: 'Approval',
  voiceCall: 'VoiceCall',
  uiCards: 'IntegrationResults',
  dashboardEmbeds: 'DashboardWidgets',
  dashboardPresentation: 'Dashboard',
  taskListPresentation: 'Tickets',
  referenceList: 'RecordList',
  mailSurfaceDoorway: 'Mail',
  appSetupCard: 'AppSetup',
  runStop: 'ContinueRun',
  runRestart: 'RestartRun',
  agentCard: 'AgentCard',
  outcomeJobId: 'Outcome',
  specialistTeamRef: 'Specialists',
  webSearch: 'SearchResults',
  todoRef: 'Progress',
  agentHandoffDoorway: 'Handoff',
  conversationRef: 'Conversation',
  researchRunRef: 'Research',
  deepWaterNotice: 'ResearchNotice',
  outboxRequestRef: 'Outbox',
  tableRef: 'Table',
  workflowRun: 'WorkflowRun',
  workflowPreview: 'WorkflowPreview',
  ticketWorkEvent: 'TicketWorkEvent',
} as const

const cardKinds = {
  comms_connect: 'ConnectComms',
  email_account_connect: 'ConnectEmail',
  google_scope_request: 'Permissions',
  microsoft_scope_request: 'Permissions',
  allowed_by_rule: 'RuleReceipt',
} as const

export type ChatComponentName = typeof messageParts[keyof typeof messageParts]
  | typeof cardKinds[keyof typeof cardKinds]
const names = new Set<string>([...Object.values(messageParts), ...Object.values(cardKinds)])
const entries = Object.entries(messageParts)
const nameSchema = z.custom<ChatComponentName>(value => typeof value === 'string' && names.has(value))
const sourceBinding = z.object({ '@path': z.literal('/source') }).strict()
const componentId = z.string().regex(/^[\p{XID_Start}_][\p{XID_Continue}]*$/u)
const childNode = z.object({ id: componentId, component: nameSchema, source: sourceBinding }).strict()
const columnNode = z.object({
  id: z.literal('root'), component: z.literal('Column'), '@catalogId': z.literal(BASIC_CATALOG_ID),
  children: z.array(componentId).max(names.size),
}).strict()

export const ChatSurfaceSchema = z.object({
  version: z.literal('1.0'),
  createSurface: z.object({
    catalogId: z.literal(CHAT_CATALOG_ID),
    surfaceId: z.string(),
    dataModel: z.object({ source: z.object({ threadId: z.string(), messageId: z.string() }).strict() }).strict(),
    components: z.array(z.union([columnNode, childNode])).min(2).max(names.size + 1),
  }).strict(),
}).strict()
export type ChatSurface = z.infer<typeof ChatSurfaceSchema>

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function carriesComponent(
  name: typeof messageParts[keyof typeof messageParts], metadata: Record<string, unknown>, role?: string,
): boolean {
  switch (name) {
    case 'IntegrationResults': return readIntegrationUiCards(metadata).length > 0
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
  const children = messageComponents(metadata, role)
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

/** Resolve the ordered, flat v1.0 component graph. Reject the entire surface
 * when an id is missing, duplicated or belongs to another message. */
export function readChatComponents(
  value: unknown, messageId: string, threadId: string,
): ChatComponentName[] | undefined {
  const parsed = ChatSurfaceSchema.safeParse(value)
  if (!parsed.success || parsed.data.createSurface.surfaceId !== 'message/' + messageId) return
  const { components, dataModel } = parsed.data.createSurface
  if (dataModel.source.messageId !== messageId || dataModel.source.threadId !== threadId) return
  const nodes = new Map(components.map(node => [node.id, node]))
  const root = nodes.get('root')
  if (nodes.size !== components.length || root?.component !== 'Column'
    || root.children.length !== nodes.size - 1 || new Set(root.children).size !== root.children.length) return
  const result: ChatComponentName[] = []
  for (const id of root.children) {
    const node = nodes.get(id)
    if (!node || node.component === 'Column' || node.id !== node.component) return
    result.push(node.component)
  }
  return result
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

// Generate the published vocabulary from the same registry used for projection.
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
    + 'GET /api/threads/{threadId}/messages includes visible TicketWorkEvent system rows. '
    + 'GET /api/threads/{threadId}/messages/{messageId} serves non-system messages only.',
  metadata: { extensions: { nessie_catalogs: catalogDiscovery } },
  components,
  $defs: catalogDefinitions(components),
}
