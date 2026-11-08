import { invoiceCreditReason } from './credit-documents'
import { invoiceForScreen } from './invoice-identity'
import { appendFinanceContent, financeMoney, mapFinanceScreen, type FinanceSession } from './finance-records'
import { actorForScreen, agentComposer, agentConversation } from './agent-model'
import { agentScreenDeniedGrant, currentAgentReport } from './agent-record'
import { agentBack, agentBody, agentButton, agentFacts, agentText, agentTitle } from './agent-presentation-nodes'
import { projectAgentExport } from './agent-export-presentation'
import { projectAgentApproval } from './agent-approval-presentation'
import { agentReportSummary } from './agent-report-summary'
import type { MockScreen } from './mock-types'
import { selectFinanceAnalysis } from './analysis-model'
import { selectInvoice, settlements } from './business-model'

export const projectAgentRecord = (source: MockScreen, screen: string, session: FinanceSession): MockScreen => {
  const agents = session.records.agents, actor = actorForScreen(session, screen)
  if (screen === 'agent_denied' || agentScreenDeniedGrant(screen, session, actor)) return agentBody(
    agentTitle(agentBack(source, agentComposer(agents.actor)), 'accessRequired'), [agentText('agent-access-needed', 'accessRequiredHelp'),
      agentButton('button_1735', 'chooseAccess', 'agent_access', true),
      agentButton('agent-access-return', 'continueConversation', agentComposer(agents.actor))])
  let projected = projectAgentExport(source, screen, session) ?? projectAgentApproval(source, screen, session)
  if (!projected && screen === 'agent_report_request') projected = agentBody(agentBack(source, 'report_income'), [
    ...agentReportSummary(currentAgentReport(session)), { id: 'input_3145', component: 'textarea',
      props: { labelKey: 'agentTasks.question', value: 'Explain the difference and include the source transactions.', rows: 4 } },
    agentButton('button_3147', 'reviewSources', 'transactions'), agentButton('button_3148', 'returnToReport', 'report_income'),
    agentButton('finance-send-report', 'retainRequest', 'agent_received', true),
    agentButton('agent-report-export', 'requestFile', 'agent_export')])
  if (!projected && screen === 'agent_received') {
    const request = agents.requests[agents.selectedRequestId ?? '']
    const returnRoute = request?.context.origin === 'agent_report_request' && request.actor === 'CFO'
      ? 'agent_report_request' : agentComposer(request?.actor ?? actor)
    projected = agentBody(agentBack(source, returnRoute), request ? [
      agentFacts('agent-request-result', [['actor', request.actor], ['requestId', request.id],
        ['context', request.context.label], ['requestedAction', request.message],
        ...request.context.receiptIds ? [['records', request.context.receiptIds.join(', ')] as [string, string]] : []]),
      ...request.context.report ? agentReportSummary(request.context.report) : [], agentText('agent-request-retained', 'requestRetained'),
      ...request.context.credit ? [agentFacts('agent-credit-context', [
        ['invoice', request.context.invoice!.reference], ['creditAmount',
          financeMoney(request.context.credit.amount / 100, request.context.credit.currency)],
        ['paid', financeMoney(request.context.credit.paid / 100, request.context.credit.currency)],
        ['reason', request.context.credit.reason]])] : [],
      ...request.context.analysis ? [agentFacts('agent-analysis-context', [
        ['source', request.context.analysis.id], ['measure', request.context.analysis.definition.measure],
        ['group', request.context.analysis.definition.group], ['series', request.context.analysis.definition.series]])] : [],
      agentButton('button_3136', 'continueConversation', returnRoute),
    ] : [agentText('agent-request-missing', 'noRequest'), agentButton('agent-request-new', 'continueConversation', agentComposer(actor))])
  }
  if (!projected && ['agent_request', 'agent_personal'].includes(screen)) {
    const conversation = agentConversation(session, actor)
    projected = agentBody(source, [agentFacts('agent-context', [['actor', actor], ['context', conversation.context.label],
      ...conversation.context.receiptIds ? [['records', conversation.context.receiptIds.join(', ')] as [string, string]] : []]),
      { id: screen === 'agent_request' ? 'textarea_1615' : 'textarea_2507', component: 'textarea',
        props: { labelKey: 'agentTasks.message', rows: 4 } },
      agentButton(screen === 'agent_request' ? 'button_2505' : 'button_2509', 'changeAgent', 'agent_picker'),
      agentButton(screen === 'agent_request' ? 'button_1914' : 'button_2508', 'retainRequest', 'agent_received', true),
      ...screen === 'agent_request' ? [agentButton('button_1616', 'reviewCategories', 'agent_review'),
        agentButton('button_1617', 'requestFile', 'agent_export'), agentButton('button_1618', 'buildChart', 'agent_chart'),
        agentButton('button_1619', 'capabilities', 'agent_capabilities')] : [],
    ])
  }
  if (!projected && screen === 'agent_picker') {
    const identities: Record<string, { label: string; initials: string }> = {
      section_2497: { label: 'CFO', initials: 'CFO' },
      section_2503: { label: 'Personal assistant', initials: 'PA' },
    }
    projected = mapFinanceScreen(agentBack(source, agents.picker?.screen ?? agentComposer(agents.actor)),
      node => identities[node.id] ? { ...node, presentation: { kind: 'record', identity: identities[node.id] } } : node)
  }
  if (!projected && screen === 'agent_chart') {
    const definition = selectFinanceAnalysis(session).definition
    projected = mapFinanceScreen(source, node => node.id === 'paragraph_1708' ? { ...node,
      props: { text: definition.name } } : node.id === 'paragraph_1709' ? { ...node, props: {
        text: `${definition.from}–${definition.to} · ${definition.measure} · ${definition.group} · ${definition.series}`
          + ` · ${definition.accounts} · ${definition.category} · ${definition.tag || '—'} · ${definition.currencies}`,
      } } : node)
  }
  if (!projected && screen === 'agent_credit') {
    const invoice = selectInvoice(session, invoiceForScreen(screen, session)!)
    const balance = settlements(session, invoice.id)
    const credit = session.records.business.creditDraft
    projected = mapFinanceScreen(source, node => node.id === 'paragraph_1902' ? { ...node,
      props: { text: `${invoice.reference} · ${credit?.reason ?? invoiceCreditReason(session, invoice.id)}` } }
      : node.id === 'paragraph_1903' ? { ...node, props: {
        text: `${financeMoney((credit?.amount ?? balance.total - balance.credit) / 100, invoice.currency)}`
          + ` · ${financeMoney(balance.paid / 100, invoice.currency)} paid`,
      } } : node)
  }
  if (!projected && screen === 'agent_access') projected = mapFinanceScreen(agentTitle(source, 'accessTitle', { actor }), node => {
    if (node.id === 'paragraph_2441') return agentText(node.id, 'accessHelp')
    return node
  })
  const error = agents.error
  if (error?.screen === screen) projected = appendFinanceContent(projected ?? source, [{ id: 'agent-task-error',
    component: 'alert', props: { textKey: `agentTasks.${error.key}`, variant: 'error' } }])
  return projected ?? source
}
