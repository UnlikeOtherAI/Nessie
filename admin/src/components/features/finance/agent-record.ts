import { invoiceCreditReason } from './credit-documents'
import { invoiceForScreen } from './invoice-identity'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { agentCan, actorForScreen, agentComposer, agentConversation, defaultExportDraft, withAgent,
  withConversation, type AgentContext, type AgentGrant, type FinanceActor } from './agent-model'
import { beginAgentReceiptReview, approveAgentReceiptReview } from './agent-receipt-review'
import { buildFinanceExport, captureFinanceExport, selectedFinanceExport, updateFinanceExport } from './agent-export-model'
import { freezeReport, selectFinanceReportSnapshot } from './report-model'
import { invoiceTotals, selectInvoice, settlements } from './business-model'
import { selectFinanceAnalysis, withReports } from './analysis-model'
import { receiptForScreen } from './receipt-editor'
import { updateReceiptDomain } from './receipt-model'
import { reduceReviewedMessage } from './agent-message'
import { beginXeroReview, reduceXeroReview } from './agent-xero'
import { updateCollections } from './collection-model'

/** Closed authored control descriptors. Message text is retained, never used to choose an action. */
const actionGrants: Record<string, AgentGrant> = { button_1675: 'files', button_1705: 'files',
  button_1659: 'edit', button_4188: 'edit', button_4189: 'edit', button_4191: 'edit',
  button_1717: 'edit', button_3443: 'edit', button_2462: 'edit', button_2517: 'tools', button_3165: 'tools',
  button_10452: 'tools', button_10453: 'tools', button_3184: 'tools',
  button_1914: 'read', button_2508: 'read', 'finance-send-report': 'read' }
export const denyAgentAction = (session: FinanceSession, screen: string, grant: AgentGrant): FinanceTransition => ({
  session: withAgent(session, { denied: { screen, grant }, error: undefined }), destination: 'agent_denied',
})
export const gateAgentCommand = (session: FinanceSession, command: FinanceCommand): FinanceTransition | undefined => {
  const grant = actionGrants[command.nodeId ?? '']
  const actor = actorForScreen(session, command.screen)
  if (['button_2517', 'button_3165', 'button_10452', 'button_10453'].includes(command.nodeId ?? '')
    && !agentCan(session, 'attachments', actor)) return denyAgentAction(withAgent(session, { actor }),
      command.screen, 'attachments')
  return grant && !agentCan(session, grant, actor)
    ? denyAgentAction(withAgent(session, { actor }), command.screen, grant) : undefined
}
const protectedScreens: Record<string, AgentGrant> = { agent_request: 'read', agent_personal: 'read',
  agent_review: 'read', agent_review_queue: 'read', agent_result: 'read',
  agent_report_request: 'read', agent_received: 'read', agent_export: 'files', agent_export_running: 'files',
  agent_export_done: 'files', agent_export_failed: 'files', agent_file: 'files', agent_file_downloaded: 'files',
  agent_xero: 'tools', receipt_xero_sent: 'tools', xero_delivery_failed: 'tools', xero_delivery_uncertain: 'tools',
  xero_draft_reconnect: 'tools', agent_send: 'read', agent_reminder: 'read', agent_sent: 'read', reminder_sent: 'read',
  agent_chart: 'read', agent_credit: 'read' }
export const agentScreenDeniedGrant = (screen: string, session: FinanceSession,
  actor = session.records.agents.actor): AgentGrant | undefined => {
  const primary = protectedScreens[screen]
  if (primary && !agentCan(session, primary, actor)) return primary
  return ['agent_xero', 'receipt_xero_sent', 'xero_delivery_failed', 'xero_delivery_uncertain', 'xero_draft_reconnect']
    .includes(screen) && !agentCan(session, 'attachments', actor) ? 'attachments' : undefined
}
export const agentDestination = (route: string, session: FinanceSession): string => {
  if (agentScreenDeniedGrant(route, session)) return 'agent_denied'
  const file = selectedFinanceExport(session)
  if (route === 'agent_export' && file && !session.records.agents.exportDraft) return file.status === 'ready'
    ? 'agent_export_done' : 'agent_export_failed'
  if (route === 'agent_export_running' && file) return file.status === 'ready' ? 'agent_export_done' : 'agent_export_failed'
  if (route === 'agent_review' && session.records.agents.review?.completed) return 'agent_result'
  if (route === 'agent_send' && session.records.business.deliveries[(invoiceForScreen(route, session) ?? 'inv015') + '-send']) return 'agent_sent'
  if (route === 'agent_reminder' && session.records.business.deliveries[(invoiceForScreen(route, session) ?? 'inv013') + '-reminder']) return 'reminder_sent'
  return route
}
export const currentAgentReport = (session: FinanceSession) => agentConversation(session, 'CFO').context.report
  ?? session.records.reports.current ?? selectFinanceReportSnapshot(session)
const reportContext = (session: FinanceSession): AgentContext => ({ kind: 'report', origin: 'agent_report_request',
  label: 'Income and spending · Studio', report: session.records.reports.current ?? selectFinanceReportSnapshot(session) })
const setContext = (session: FinanceSession, context: AgentContext, actor = session.records.agents.actor) =>
  withConversation(withAgent(session, { actor }), actor,
    { context: freezeReport(structuredClone(context)), requestId: undefined })
const submit = (session: FinanceSession, screen: string): FinanceTransition => {
  const actor = actorForScreen(session, screen), conversation = agentConversation(session, actor)
  const message = screen === 'agent_report_request' ? financeField(session, screen, 'input_3145',
    'Explain the difference and include the source transactions.') : conversation.draft
  if (!message.trim()) return { session: withAgent(session, { error: { screen, key: 'messageRequired' } }),
    destination: screen }
  const previous = session.records.agents.requests[conversation.requestId ?? '']
  const id = previous?.id ?? `finance-request-${session.epoch}-${session.records.agents.nextId}`
  const context = screen === 'agent_report_request' ? { ...conversation.context, origin: screen } : conversation.context
  const request = previous ?? freezeReport({ id, actor, message,
    context: structuredClone(context), epoch: session.epoch })
  session = withConversation(session, actor, { requestId: id })
  session = withAgent(session, { actor, selectedRequestId: id, error: undefined,
    nextId: session.records.agents.nextId + (previous ? 0 : 1),
    requests: { ...session.records.agents.requests, [id]: request } })
  return { session: { ...session, state: { ...session.state, finance_actor: actor, finance_task: request.message,
    finance_context: request.context.label } }, destination: 'agent_received' }
}
export const reduceAgentRecord = (command: FinanceCommand, transition: FinanceTransition,
  previous: FinanceSession): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  if (['agent_request', 'agent_personal', 'agent_report_request'].includes(screen)) session = withAgent(session,
    { actor: actorForScreen(previous, screen) })
  let agents = session.records.agents
  if (destination === 'agent_picker' && screen !== 'agent_picker') session = withAgent(session,
    { picker: { screen, actor: actorForScreen(previous, screen) } })
  if (screen === 'agent_picker') {
    const picker = agents.picker ?? { screen: agentComposer(agents.actor), actor: agents.actor }
    if (nodeId === 'button_10419') {
      session = withAgent(session, { actor: picker.actor, picker: undefined }); destination = picker.screen
    } else if (['section_2497', 'section_2503'].includes(nodeId)) {
      const actor: FinanceActor = nodeId === 'section_2497' ? 'CFO' : 'Personal assistant'
      session = withConversation(withAgent(session, { actor, picker: undefined }), actor,
        { draft: agentConversation(previous, picker.actor).draft,
          context: agentConversation(previous, picker.actor).context, requestId: undefined })
      destination = agentComposer(actor)
    }
  }
  if (destination === 'agent_access' && screen !== 'agent_access') session = withAgent(session, {
    accessActor: agents.actor, accessDraft: { ...agents.access[agents.actor] } })
  if (screen === 'agent_access' && destination && destination !== screen) {
    const actor = agents.accessActor ?? agents.actor
    if (nodeId === 'button_1731') session = withAgent(session, { access: { ...agents.access,
      [actor]: { ...agents.accessDraft ?? agents.access[actor] } }, accessDraft: undefined, actor })
    else session = withAgent(session, { accessDraft: undefined, actor })
    if (nodeId === 'button_1732') destination = agentComposer(actor)
  }
  if (destination === 'agent_report_request' && screen !== 'agent_received') session = setContext(session, reportContext(session), 'CFO')
  if (nodeId === 'finance-send-report' || ['button_1914', 'button_2508'].includes(nodeId)) return submit(session, screen)
  if (screen === 'agent_received' && destination
    && ['agent_request', 'agent_personal', 'agent_report_request'].includes(destination)) {
    const request = agents.requests[agents.selectedRequestId ?? '']
    if (request) { destination = request.context.origin === 'agent_report_request' && request.actor === 'CFO'
      ? 'agent_report_request' : agentComposer(request.actor)
      session = withAgent(session, { actor: request.actor }) }
  }
  if (destination === 'agent_request' && !screen.startsWith('agent_') && screen !== 'agent_access') {
    const authored = command.actions.find(action => action.stateKey === 'finance_context')?.value
    const actor = command.actions.find(action => action.stateKey === 'finance_actor')?.value === 'Personal assistant'
      ? 'Personal assistant' : 'CFO'
    const receipt = receiptForScreen(screen, session)
    session = setContext(session, { kind: 'page', origin: screen, label: typeof authored === 'string' ? authored : screen,
      ...screen.startsWith('receipt') ? { receiptIds: [receipt.id] } : {},
      readOnly: screen.startsWith('readonly') || screen === 'permission_readonly' }, actor)
  }
  if (destination === 'agent_chart' || screen === 'agent_chart' && nodeId === 'button_1711') {
    const result = selectFinanceAnalysis(session)
    session = setContext(session, { kind: 'chart', origin: 'agent_chart', label: result.definition.name,
      report: result.snapshot, analysis: { id: result.id, definition: result.definition } })
  }
  const capabilityOrigins: Record<string, string> = { section_1633: 'transactions', section_1639: 'schedules',
    section_1651: 'preferences' }
  if (screen === 'agent_capabilities' && capabilityOrigins[nodeId]) session = setContext(session, {
    kind: 'page', origin: capabilityOrigins[nodeId]!, label: `Studio · ${capabilityOrigins[nodeId]}` })
  if (destination === 'agent_credit' || screen === 'agent_credit' && nodeId === 'button_1905') {
    const invoice = selectInvoice(session, invoiceForScreen(screen, session) ?? invoiceForScreen(destination ?? '', session)!),
      balance = settlements(session, invoice.id)
    const draft = session.records.business.creditDraft
    session = setContext(session, { kind: 'credit', origin: 'agent_credit', invoice, label: invoice.reference,
      credit: { amount: draft?.amount ?? invoiceTotals(invoice).total - balance.credit,
        paid: balance.paid, reason: draft?.reason ?? invoiceCreditReason(session, invoice.id),
        currency: invoice.currency } })
  }
  if (destination === 'agent_review' && !['agent_result', 'agent_review'].includes(screen)
    || destination === 'agent_review_queue' && screen !== 'agent_review_queue') {
    session = beginAgentReceiptReview(session, destination === 'agent_review_queue')
    const review = session.records.agents.review
    if (review) session = setContext(session, { kind: 'receipts', origin: review.origin,
      label: 'Studio', receiptIds: review.receiptIds })
  }
  if (['button_1659', 'button_4188', 'button_4189', 'button_4191'].includes(nodeId)) {
    session = approveAgentReceiptReview(session); destination = 'agent_result'
  }
  if (destination === 'agent_export' && !['agent_export', 'agent_export_running', 'agent_export_done', 'agent_export_failed',
    'agent_file', 'agent_file_downloaded'].includes(screen)
    && (!selectedFinanceExport(session) || ['reports', 'agent_report_request'].includes(screen))) {
    session = withAgent(session, { exportDraft: { ...defaultExportDraft(), origin: screen,
      report: screen === 'reports' ? session.records.reports.current ?? selectFinanceReportSnapshot(session)
        : agentConversation(session).context.report,
      scope: screen.startsWith('report') || screen === 'agent_report_request' ? 'Current report'
        : screen === 'receipt_bulk' ? 'Only my selected receipts' : defaultExportDraft().scope } })
  }
  if (nodeId === 'button_1690') {
    const file = selectedFinanceExport(session), context = agentConversation(session).context
    session = withAgent(session, { exportDraft: { ...defaultExportDraft(),
      scope: context.kind === 'receipts' ? 'Only my selected receipts' : context.report ? 'Current report'
        : file?.requestedScope ?? defaultExportDraft().scope,
      columns: file?.columns ?? 'All columns', report: context.report,
      origin: context.kind === 'report' && agents.actor === 'CFO' ? 'agent_report_request' : agentComposer(agents.actor) } })
    destination = 'agent_export'
  }
  if (nodeId === 'button_1675') {
    const retained = selectedFinanceExport(session)
    if (retained && !session.records.agents.exportDraft) destination = retained.status === 'ready'
      ? 'agent_export_done' : 'agent_export_failed'
    else {
      const result = captureFinanceExport(session); session = result.session
      destination = result.ok ? selectedFinanceExport(session)?.status === 'ready'
        ? 'agent_export_done' : 'agent_export_failed' : screen
    }
  }
  if (nodeId === 'button_1705') {
    const file = selectedFinanceExport(session)
    if (file) { session = updateFinanceExport(session, buildFinanceExport(file)); destination = 'agent_export_done' }
    else destination = 'agent_export'
  }
  if (screen === 'agent_export' && ['button_1676', 'button_8269'].includes(nodeId)) {
    destination = agents.exportDraft?.origin ?? agentComposer(agents.actor)
    session = withAgent(session, { exportDraft: undefined, error: undefined })
  }
  if (screen === 'agent_report_request' && nodeId === 'button_3147') {
    session = withReports(session, { current: currentAgentReport(session), source: {
      id: `report-source-${session.records.reports.nextSourceId}`, origin: 'agent_report_request' },
      nextSourceId: session.records.reports.nextSourceId + 1 })
    session = updateCollections(session, { transactions: { ...session.records.collections.transactions, query: '' } })
  }
  if (nodeId.startsWith('agent-receipt:')) session = updateReceiptDomain(session,
    { selectedId: nodeId.slice('agent-receipt:'.length) })
  if (['agent_send', 'agent_reminder', 'agent_xero'].includes(destination ?? '')
    && !screen.startsWith('agent_') && !['xero_delivery_failed', 'xero_delivery_uncertain', 'xero_draft_reconnect',
      'invoice_delivery_failed', 'invoice_delivery_uncertain', 'invoice_mailbox_reconnect',
      'reminder_failed', 'reminder_uncertain', 'reminder_mailbox_reconnect'].includes(screen)) {
    session = withAgent(session, { actor: 'CFO' })
  }
  if (destination === 'agent_xero' && screen !== 'agent_xero') session = beginXeroReview(session, screen)
  let result = reduceReviewedMessage(command, { session, destination })
  result = reduceXeroReview(command, result)
  agents = result.session.records.agents
  return { ...result, session: { ...result.session, state: { ...result.session.state, finance_actor: agents.actor } } }
}
