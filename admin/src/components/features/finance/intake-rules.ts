import { appendFinanceContent, financeButton, financeParagraph, financeRecordRow, mapFinanceScreen,
  type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import type { IntakeRule } from './intake-model'
import { updateIntake } from './receipt-files'
import type { MockNode, MockScreen } from './mock-types'
import { intakeText } from './receipt-source'

const ruleFields = { select_1550: 'mailbox', input_1551: 'sender', input_1552: 'subject', checkbox_1553: 'attachmentsOnly' } as const
const currentRule = (session: FinanceSession): IntakeRule | undefined => {
  const intake = session.records.receipts.intake
  return intake.ruleDraft ?? intake.rules.find(rule => rule.id === intake.selectedRuleId)
}
export const intakeFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  const intake = session.records.receipts.intake
  if (screen === 'intake') return { input_1532: intake.address }
  if (screen === 'intake_copied') return { input_1548: intake.address }
  const rule = screen === 'intake_rule' ? currentRule(session) : undefined
  return rule ? Object.fromEntries(Object.entries(ruleFields).map(([id, key]) => [id, String(rule[key])])) : {}
}
export const editIntakeField = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (['input_1532', 'input_1548'].includes(id)) return session
  if (screen !== 'intake_rule' || !Object.hasOwn(ruleFields, id)) return undefined
  const rule = currentRule(session)
  if (!rule) return session
  const key = ruleFields[id as keyof typeof ruleFields]
  return updateIntake(session, { ruleErrors: {}, ruleDraft: { ...rule, [key]: key === 'attachmentsOnly' ? value === 'true' : value } })
}
export const reduceIntakeRule = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command, intake = session.records.receipts.intake
  if (nodeId === 'button_1543') session = updateIntake(session, { ruleErrors: {}, ruleDraft: {
    id: `rule-${intake.nextRule}`, mailbox: 'Studio billing mailbox', sender: '', subject: '', attachmentsOnly: true,
  } })
  if (nodeId === 'section_1541' || nodeId.startsWith('intake-rule-open:')) {
    const id = nodeId === 'section_1541' ? 'officelab' : nodeId.slice('intake-rule-open:'.length)
    const rule = intake.rules.find(item => item.id === id)
    session = updateIntake(session, { selectedRuleId: id, ruleDraft: rule && { ...rule }, ruleErrors: {} })
  }
  if (nodeId === 'button_1555') {
    const rule = currentRule(session), errors: Record<string, string> = {}
    if (!rule || rule.mailbox !== 'Studio billing mailbox') errors.select_1550 = 'mailbox'
    if (!rule || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rule.sender.trim())) errors.input_1551 = 'sender'
    if (!rule?.subject.trim()) errors.input_1552 = 'subject'
    if (!rule || Object.keys(errors).length) return { destination: screen,
      session: updateIntake(session, { ruleErrors: errors }) }
    const saved = { ...rule, sender: rule.sender.trim(), subject: rule.subject.trim() }
    const exists = intake.rules.some(item => item.id === rule.id)
    session = updateIntake(session, { rules: [...intake.rules.filter(item => item.id !== rule.id), saved],
      selectedRuleId: rule.id, ruleDraft: undefined, ruleErrors: {}, nextRule: intake.nextRule + (exists ? 0 : 1) })
  }
  if (screen === 'intake_rule' && destination && destination !== screen && nodeId !== 'button_1555') {
    session = updateIntake(session, { ruleDraft: undefined, ruleErrors: {} })
  }
  if (nodeId === 'button_1560') {
    const rule = intake.rules.find(item => item.id === intake.selectedRuleId)
    if (rule) session = { ...session, state: { ...session.state,
      finance_context: `${rule.mailbox} · ${rule.sender} · ${rule.subject} · ${rule.attachmentsOnly ? 'PDF/image attachments' : 'All matching messages'}`,
      finance_task: `Review older mail for rule ${rule.id}`, finance_actor: 'CFO' } }
  }
  return { session, destination }
}
const translated = (id: string, key: string, destination: string): MockNode => ({
  ...financeButton(id, key, destination), props: { labelKey: `intakeFiles.${key}` },
})
export const projectIntakeRule = (source: MockScreen, screen: string, session: FinanceSession): MockScreen => {
  const intake = session.records.receipts.intake
  let result = mapFinanceScreen(source, node => {
    if (node.id === 'section_1541') return null
    if (node.id === 'section_1542') return { ...node, children: intake.rules.map(rule =>
      financeRecordRow(`intake-rule-open:${rule.id}`, rule.sender, `${rule.mailbox} · ${rule.subject}`, '', 'intake_rule')) }
    if (Object.hasOwn(ruleFields, node.id) && screen === 'intake_rule') return { ...node, props: { ...node.props,
      errorKey: intake.ruleErrors[node.id] ? `intakeFiles.${intake.ruleErrors[node.id]}` : undefined } }
    if (node.id === 'paragraph_1558') return { ...node, props: { ...node.props, textKey: 'intakeFiles.ruleSaved' } }
    if (node.id === 'alert_1558') return { ...node, props: { ...node.props, textKey: 'intakeFiles.ruleSaved' } }
    if (node.id === 'paragraph_1533') return { ...node, props: { textKey: 'intakeFiles.addressHelp' } }
    return node
  })
  if (screen === 'intake') result = appendFinanceContent(result, [
    translated('intake-activity-accepted', 'acceptedActivity', 'intake_accepted'),
    translated('intake-activity-rejected', 'rejectedActivity', 'intake_rejected'),
  ])
  if (screen === 'intake_rule') result = appendFinanceContent(result, [
    { ...translated('intake-rule-cancel', 'cancel', 'intake'), taskDismiss: true },
  ])
  if (screen === 'intake_rule_saved') {
    const rule = intake.rules.find(item => item.id === intake.selectedRuleId)
    if (rule) result = appendFinanceContent(result, [financeParagraph('intake-rule-readback',
      `${rule.mailbox} · ${rule.sender} · ${rule.subject}`),
    intakeText('intake-rule-restriction', rule.attachmentsOnly ? 'attachmentsOnly' : 'allMatching')])
  }
  return result
}
