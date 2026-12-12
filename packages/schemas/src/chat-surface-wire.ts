import { z } from 'zod'
import { BASIC_CATALOG_ID, CHAT_CATALOG_ID } from './chat-catalog.js'

/** This catalog's product components read their own message and use the viewer's
 * normal resource endpoints. No form value or resource snapshot travels here. */
export const chatComponentMessageParts = {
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
  ticketWorkStarted: 'TicketWorkStarted',
} as const

export const chatComponentCardKinds = {
  comms_connect: 'ConnectComms',
  email_account_connect: 'ConnectEmail',
  google_scope_request: 'Permissions',
  microsoft_scope_request: 'Permissions',
  allowed_by_rule: 'RuleReceipt',
} as const

/** A message has a display-only projection and no corresponding visual component. */
export const CHAT_CARD_TEXT_COMPONENT = 'CardTextPresentation' as const

export type ChatComponentName = typeof chatComponentMessageParts[keyof typeof chatComponentMessageParts]
  | typeof chatComponentCardKinds[keyof typeof chatComponentCardKinds]
const names = new Set<string>([...Object.values(chatComponentMessageParts), ...Object.values(chatComponentCardKinds)])
const isChatComponentName = (value: unknown): value is ChatComponentName => typeof value === 'string' && names.has(value)
const nameSchema = z.custom<ChatComponentName>(isChatComponentName)
const sourceBinding = z.object({ '@path': z.literal('/source') }).strict()
const componentId = z.string().regex(/^[\p{XID_Start}_][\p{XID_Continue}]*$/u)
const childNode = z.object({
  id: componentId, component: nameSchema.or(z.literal(CHAT_CARD_TEXT_COMPONENT)), source: sourceBinding,
}).strict()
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

/** An older renderer can use the known parts of a forward-compatible message. */
const displayChildNode = childNode.or(z.object({
  id: componentId,
  component: componentId.refine(name => name !== 'Column' && !isChatComponentName(name)),
  source: sourceBinding,
}).passthrough())
const displaySurface = ChatSurfaceSchema.extend({
  createSurface: ChatSurfaceSchema.shape.createSurface.extend({
    dataModel: ChatSurfaceSchema.shape.createSurface.shape.dataModel.passthrough(),
    components: z.array(z.union([
      columnNode.extend({ children: z.array(componentId).max(63) }), displayChildNode,
    ])).min(2).max(64),
  }),
})

/** Resolve the ordered, flat v1.0 component graph. Reject the entire surface
 * when an id is missing, duplicated or belongs to another message. */
export function readChatComponents(
  value: unknown, messageId: string, threadId: string,
): ChatComponentName[] | undefined {
  const order = readComponentOrder(value, messageId, threadId, ChatSurfaceSchema)
  return order?.filter(isChatComponentName)
}

export function readChatComponentPlan(value: unknown, messageId: string, threadId: string) {
  const order = readComponentOrder(value, messageId, threadId, displaySurface)
  if (!order) return
  const known = order.filter(isChatComponentName)
  return { known, unsupported: known.length !== order.length }
}

function readComponentOrder(
  value: unknown, messageId: string, threadId: string, schema: typeof ChatSurfaceSchema | typeof displaySurface,
): string[] | undefined {
  const parsed = schema.safeParse(value)
  if (!parsed.success || parsed.data.createSurface.surfaceId !== 'message/' + messageId) return
  const { components, dataModel } = parsed.data.createSurface
  if (dataModel.source.messageId !== messageId || dataModel.source.threadId !== threadId) return
  const nodes = new Map(components.map(node => [node.id, node]))
  const root = nodes.get('root')
  const children = root?.component === 'Column' && 'children' in root
    ? z.array(componentId).safeParse(root.children) : undefined
  if (nodes.size !== components.length || !children?.success
    || children.data.length !== nodes.size - 1 || new Set(children.data).size !== children.data.length) return
  const result: string[] = []
  for (const id of children.data) {
    const node = nodes.get(id)
    if (!node || node.component === 'Column' || node.id !== node.component) return
    result.push(node.component)
  }
  return result
}
