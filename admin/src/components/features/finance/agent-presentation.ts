import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { actorForScreen, agentComposer, agentConversation } from './agent-model'
import { agentScreenDeniedGrant, currentAgentReport } from './agent-record'
import { agentBack, agentBody, agentButton, agentFacts, agentText, agentTitle } from './agent-presentation-nodes'
import { projectAgentExport } from './agent-export-presentation'
import { projectAgentApproval } from './agent-approval-presentation'
import { agentReportSummary } from './agent-report-summary'
import type { MockScreen } from './mock-types'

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
    projected = agentBody(agentBack(source, request?.context.origin === 'agent_report_request'
      ? 'agent_report_request' : agentComposer(request?.actor ?? actor)), request ? [
      agentFacts('agent-request-result', [['actor', request.actor], ['requestId', request.id],
        ['context', request.context.label], ['requestedAction', request.message],
        ...request.context.receiptIds ? [['records', request.context.receiptIds.join(', ')] as [string, string]] : []]),
      ...request.context.report ? agentReportSummary(request.context.report) : [], agentText('agent-request-retained', 'requestRetained'),
      agentButton('button_3136', 'continueConversation', request.context.origin === 'agent_report_request'
        ? 'agent_report_request' : agentComposer(request.actor)),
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
  if (!projected && screen === 'agent_picker') projected = agentBack(source,
    agents.picker?.screen ?? agentComposer(agents.actor))
  if (!projected && screen === 'agent_access') projected = mapFinanceScreen(source, node => {
    if (node.id === 'paragraph_2441') return agentText(node.id, 'accessHelp')
    return node
  })
  const error = agents.error
  if (error?.screen === screen) projected = appendFinanceContent(projected ?? source, [{ id: 'agent-task-error',
    component: 'alert', props: { textKey: `agentTasks.${error.key}`, variant: 'error' } }])
  return projected ?? source
}
