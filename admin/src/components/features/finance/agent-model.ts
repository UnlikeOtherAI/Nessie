import type { FinanceSession } from './finance-records'
import type { FinanceReportSnapshot } from './report-model'
import type { Invoice, InvoiceId } from './business-model'
import type { ReceiptFields } from './receipt-model'
import type { FinanceExport } from './agent-export-model'
import type { AnalysisDefinition } from './analysis-model'

export type FinanceActor = 'CFO' | 'Personal assistant'
export type AgentGrant = 'read' | 'edit' | 'attachments' | 'files' | 'tools'
export type AgentAccess = Record<AgentGrant, boolean>
export type AgentContext = {
  kind: 'page' | 'receipts' | 'report' | 'chart' | 'credit'
  origin: string; label: string; receiptIds?: string[]; report?: FinanceReportSnapshot
  invoice?: Invoice; readOnly?: boolean
  credit?: { amount: number; reason: string; paid: number; currency: string }
  analysis?: { id: string; definition: AnalysisDefinition }
}
export type AgentConversation = { draft: string; context: AgentContext; requestId?: string; exportId?: string }
export type ReviewedAgentRequest = {
  id: string; actor: FinanceActor; message: string; context: AgentContext; epoch: number
}
export type CategoryProposal = {
  receiptId: string; revision: number; supplier: string; reference: string; current: string; proposed: string
  outcome?: 'applied' | 'unchanged' | 'conflict' | 'retired' | 'draft'
}
export type ReceiptReview = {
  id: string; actor: FinanceActor; origin: string; receiptIds: string[]; rows: CategoryProposal[]; completed: boolean
}
export type XeroReview = {
  receiptId: string; revision: number; values: ReceiptFields; sourceId?: string; filename?: string
  connectionId: 'northstar-xero'; actor: FinanceActor
  priorRequestId?: string
}
export type MessageReview = { invoice: Invoice; actor: FinanceActor; recipient: string; subject: string; body: string }
export type AgentRecords = {
  actor: FinanceActor; conversations: Record<FinanceActor, AgentConversation>
  requests: Record<string, ReviewedAgentRequest>; selectedRequestId?: string; nextId: number
  access: Record<FinanceActor, AgentAccess>; accessDraft?: AgentAccess; accessActor?: FinanceActor
  picker?: { screen: string; actor: FinanceActor }
  denied?: { screen: string; grant: AgentGrant }; error?: { screen: string; key: string }
  review?: ReceiptReview; xeroReview?: XeroReview
  messageReviews: Partial<Record<InvoiceId, MessageReview>>
  exports: Record<string, FinanceExport>; selectedExportId?: string
  exportDraft?: { scope: string; format: string; columns: string; origin: string; report?: FinanceReportSnapshot }
}
const conversation = (): AgentConversation => ({ draft: '',
  context: { kind: 'page', origin: 'overview', label: 'Studio' } })
const access = (): AgentAccess => ({ read: true, edit: true, attachments: true, files: true, tools: false })
export const initialAgentRecords = (): AgentRecords => ({ actor: 'CFO',
  conversations: { CFO: conversation(), 'Personal assistant': conversation() },
  requests: {}, nextId: 1, access: { CFO: access(), 'Personal assistant': access() }, exports: {}, messageReviews: {} })
export const withAgent = (session: FinanceSession, patch: Partial<AgentRecords>): FinanceSession => ({ ...session,
  records: { ...session.records, agents: { ...session.records.agents, ...patch } } })
export const actorForScreen = (session: FinanceSession, screen: string): FinanceActor =>
  screen === 'agent_access' ? session.records.agents.accessActor ?? session.records.agents.actor
    : screen === 'agent_personal' ? 'Personal assistant' : screen === 'agent_request' || screen === 'agent_report_request'
    ? 'CFO' : session.records.agents.actor
export const agentComposer = (actor: FinanceActor): string => actor === 'CFO' ? 'agent_request' : 'agent_personal'
export const agentConversation = (session: FinanceSession, actor = session.records.agents.actor): AgentConversation =>
  session.records.agents.conversations[actor]
export const withConversation = (session: FinanceSession, actor: FinanceActor,
  patch: Partial<AgentConversation>): FinanceSession => withAgent(session, { conversations: {
  ...session.records.agents.conversations, [actor]: { ...agentConversation(session, actor), ...patch },
} })
/** These are browser-local task choices. They never grant server, identity or provider authority. */
export const agentCan = (session: FinanceSession, grant: AgentGrant, actor = session.records.agents.actor): boolean => {
  const context = agentConversation(session, actor).context
  return session.records.agents.access[actor].read && session.records.agents.access[actor][grant]
    && (!context.readOnly || grant === 'read' || grant === 'attachments')
}
export const agentAccessFields: Record<string, AgentGrant> = { checkbox_1726: 'read', checkbox_1727: 'edit',
  checkbox_1728: 'attachments', checkbox_1729: 'files', checkbox_1730: 'tools' }
export const agentFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const actor = actorForScreen(session, screen)
  if (screen === 'agent_access' && agentAccessFields[id]) return withAgent(session, {
    accessDraft: { ...session.records.agents.accessDraft
      ?? session.records.agents.access[session.records.agents.accessActor ?? actor],
      [agentAccessFields[id]]: value === 'true' }, error: undefined })
  if (screen === 'agent_request' && id === 'textarea_1615' || screen === 'agent_personal' && id === 'textarea_2507') {
    return withConversation(withAgent(session, { error: undefined }), actor, { draft: value, requestId: undefined })
  }
  if (['agent_report_request', 'agent_send', 'agent_reminder'].includes(screen)) {
    const next = withAgent({ ...session, fields: { ...session.fields, [`${screen}:${id}`]: value } }, { error: undefined })
    return screen === 'agent_report_request' ? withConversation(next, 'CFO', { requestId: undefined }) : next
  }
  if (screen === 'agent_export' && ['select_1671', 'input_1672', 'agent-export-columns'].includes(id)) {
    const draft = session.records.agents.exportDraft ?? defaultExportDraft()
    return withAgent(session, { error: undefined, exportDraft: { ...draft,
      [id === 'select_1671' ? 'scope' : id === 'input_1672' ? 'format' : 'columns']: value,
      ...id === 'select_1671' && value === 'Accountant handoff' ? { columns: 'All columns' } : {},
    } })
  }
  return undefined
}
export const defaultExportDraft = (): NonNullable<AgentRecords['exportDraft']> => ({
  scope: 'Ready receipts matching this filter', format: 'CSV',
  columns: 'All columns', origin: 'agent_request' })
export const agentFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  const agents = session.records.agents, actor = actorForScreen(session, screen)
  if (screen === 'agent_access') return Object.fromEntries(Object.entries(agentAccessFields)
    .map(([id, grant]) => [id, String((agents.accessDraft ?? agents.access[agents.accessActor ?? actor])[grant])]))
  if (screen === 'agent_request' || screen === 'agent_personal') return {
    [screen === 'agent_request' ? 'textarea_1615' : 'textarea_2507']: agentConversation(session, actor).draft }
  if (screen === 'agent_export') {
    const draft = agents.exportDraft ?? defaultExportDraft()
    return { select_1671: draft.scope, input_1672: draft.format, 'agent-export-columns': draft.columns }
  }
  return {}
}
