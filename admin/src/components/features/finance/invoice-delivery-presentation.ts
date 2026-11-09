import { creditDocumentFieldErrors } from './credit-document-presentation'
import { invoiceCreditMinor } from './credit-documents'
import { invoiceForScreen } from './invoice-identity'
import { financeField, financeMoney, mapFinanceScreen, replaceFinanceBody, type FinanceSession } from './finance-records'
import { invoiceTotals, minorUnits, selectInvoice, settlements } from './business-model'
import { visibleNode, type MockNode, type MockScreen } from './mock-types'

const body = (screen: MockScreen): MockNode[] => screen.content.find(node => node.component === 'split')
  ?.children?.[0]?.children ?? screen.content.slice(2)
const flatten = (nodes: MockNode[], session: FinanceSession): MockNode[] => nodes.flatMap(node =>
  node.pane || !visibleNode(node, session.state) ? [] : [node, ...flatten(node.children ?? [], session)])
const text = (id: string, key: string, values?: Record<string, unknown>, tone?: string): MockNode => ({
  id, component: tone ? 'alert' : 'paragraph',
  props: { textKey: `invoicePresentation.${key}`, textValues: values, ...tone ? { variant: tone } : {} },
})
const group = (id: string, children: MockNode[]): MockNode => ({ id, component: 'row',
  props: { wrapActions: true }, children: children.map(node => ({ ...node,
    props: { ...node.props, wrapLabel: true } })) })
const title = (screen: MockScreen, key: string, invoice: string): MockScreen => mapFinanceScreen(screen,
  node => node.component === 'heading' && node.props?.level === 1 ? { ...node,
    props: { ...node.props, textKey: `invoicePresentation.${key}`, textValues: { invoice } } } : node)

const recovery = {
  invoice_delivery_failed: { invoice: 'inv015', title: 'deliveryNeedsReview', message: 'deliveryFailed',
    notice: 'alert_3167', primary: 'button_3176', review: 'button_3168', back: 'button_3169' },
  reminder_failed: { invoice: 'inv013', title: 'reminderNeedsReview', message: 'deliveryFailed',
    notice: 'alert_3170', primary: 'button_3179', review: 'button_3171', back: 'button_3172' },
  invoice_delivery_uncertain: { invoice: 'inv015', title: 'checkDelivery', message: 'deliveryUncertain',
    notice: 'alert_3158', primary: 'button_3159', back: 'button_3160' },
  reminder_uncertain: { invoice: 'inv013', title: 'checkReminder', message: 'deliveryUncertain',
    notice: 'alert_3161', primary: 'button_3162', back: 'button_3163' },
  invoice_mailbox_reconnect: { invoice: 'inv015', title: 'reviewConnection', message: 'connectionHelp',
    notice: 'paragraph_3177', primary: 'button_3178' },
  reminder_mailbox_reconnect: { invoice: 'inv013', title: 'reviewConnection', message: 'connectionHelp',
    notice: 'paragraph_3180', primary: 'button_3181' },
} satisfies Record<string, { invoice: 'inv013' | 'inv015'; title: string; message: string; notice: string;
  primary: string; review?: string; back?: string }>

/** Explain an existing rejected submission at its fields; the lifecycle/editor owns validation. */
export const invoiceDeliveryFieldErrors = (screen: string, session: FinanceSession): Record<string, string> => {
  const b = session.records.business
  const value = (id: string, fallback = '') => financeField(session, screen, id, fallback)
  const errors: Record<string, string> = {}
  if (screen === 'invoice_credit' && b.error === 'creditDocument') return creditDocumentFieldErrors(session)
  if (screen === 'invoice_settings' && b.error === 'invoiceHeader') {
    if (!value('input_2473', b.settings.input_2473).trim()) errors.input_2473 = 'businessNameRequired'
    if (!value('input_2478', b.settings.input_2478).trim()) errors.input_2478 = 'prefixRequired'
    const number = value('input_2479', b.settings.input_2479)
    if (!/^\d+$/.test(number) || !Number.isSafeInteger(Number(number)) || Number(number) < 1) {
      errors.input_2479 = 'numberRequired'
    }
  }
  if (screen === 'invoice_credit' && b.error === 'credit') {
    const record = selectInvoice(session, invoiceForScreen(screen, session)!)
    const remaining = invoiceTotals(record).total - invoiceCreditMinor(session, record.id)
    const amount = minorUnits(value('input_1023', (remaining / 100).toFixed(2)))
    if (!amount || amount > remaining) errors.input_1023 = 'creditAmountRequired'
    if (!value('input_1024', 'Project cancelled').trim()) errors.input_1024 = 'reasonRequired'
  }
  if (screen === 'invoice_015_cancel' && b.error === 'credit' && !value('input_1863', 'Created in error').trim()) {
    errors.input_1863 = 'reasonRequired'
  }
  return Object.fromEntries(Object.entries(errors).map(([id, key]) => [id, `invoicePresentation.${key}`]))
}

/** Invoice decisions keep their own explanation; they never mutate records or approved message snapshots. */
export const projectInvoiceDelivery = (authored: MockScreen, projected: MockScreen, id: string,
  session: FinanceSession): MockScreen => {
  if (!(id in recovery) && !['invoice_settings', 'invoice_issue', 'invoice_cancel', 'invoice_015_cancel',
    'invoice_credit', 'invoice_credit_review', 'invoice_pdf_request', 'invoice_issued_pdf_request',
    'invoice_pdf_ready', 'invoice_issued_pdf_ready'].includes(id)) return projected
  const b = session.records.business
  const nodes = flatten(body(projected), session)
  const original = flatten(body(authored), session)
  const control = (id: string): MockNode => nodes.find(node => node.id === id)
    ?? original.find(node => node.id === id)!
  const actions = nodes.filter(node => node.component === 'button')
  const errors = invoiceDeliveryFieldErrors(id, session)
  const context = nodes.filter(node => ['business-invoice-identity', 'business-invoice-status',
    'business-invoice-notes', 'business-credit-reason', 'business-cancellation-reason'].includes(node.id))
  const route = recovery[id as keyof typeof recovery]
  if (route) {
    const invoiceId = invoiceForScreen(id, session)!
    const invoice = selectInvoice(session, invoiceId)
    const kind = route.invoice === 'inv013' ? 'reminder' : 'send'
    const delivery = b.deliveries[`${invoiceId}-${kind}`]
    const review = session.records.agents.messageReviews[invoiceId]
    const reminder = route.invoice === 'inv013'
    const replacement = financeField(session, 'agent_reminder', 'textarea_2939')
    const message = delivery?.message ?? (reminder ? replacement || review?.body
      : financeField(session, 'agent_send', 'input_1715') ?? review?.body)
    const facts: MockNode[] = delivery || review ? [{ id: 'invoice-retained-request', component: 'table',
      presentation: { kind: 'facts', label: 'label', value: 'value' }, props: { preserveWhitespace: true,
        columns: [{ key: 'label', label: 'Field' }, { key: 'value', label: 'Value' }], rows: [
          { labelKey: 'agentTasks.recipient', value: delivery?.recipient ?? review?.recipient },
          { labelKey: 'agentTasks.subject', value: delivery?.subject
            ?? (reminder ? financeField(session, 'agent_reminder', 'input_2459') : undefined) ?? review?.subject },
          { labelKey: 'agentTasks.message', value: message },
        ] } }] : []
    const primary = control(route.primary)
    const reconnect = id.endsWith('_failed')
    const connection = id.endsWith('_reconnect')
    const buttons = [{ ...primary, props: { ...primary.props, variant: 'primary',
      ...reconnect ? { labelKey: 'invoicePresentation.reviewConnectionAction' }
        : connection ? { labelKey: 'invoicePresentation.returnToRequest' } : {} } }]
    if ('review' in route && route.review) {
      const reviewButton = control(route.review)
      buttons.unshift({ ...reviewButton, props: { ...reviewButton.props, variant: 'secondary' } })
    }
    return replaceFinanceBody(title(projected, route.title, invoice.reference), [
      text(route.notice, route.message, { invoice: invoice.reference }, connection ? 'info' : 'warning'),
      ...context, ...facts, group('invoice-recovery-actions', buttons),
      ...'back' in route && route.back ? [control(route.back)] : [],
    ])
  }
  if (id === 'invoice_settings') {
    const fields = original.filter(node => node.component === 'input')
    const field = (id: string) => {
      const node = fields.find(node => node.id === id)!
      return { ...node, ...['input_2474', 'input_2476'].includes(id) ? { component: 'textarea' } : {},
        props: { ...node.props, rows: 3, ...errors[id] ? { errorKey: errors[id] } : {} } }
    }
    const section = (key: string, children: MockNode[]): MockNode => ({ id: `invoice-settings-${key}`,
      component: 'section', children: [{ id: `invoice-settings-${key}-title`, component: 'heading',
        props: { textKey: `invoicePresentation.${key}`, level: 3 } }, ...children] })
    return replaceFinanceBody(projected, [
      section('businessDetails', ['input_2473', 'input_2474', 'input_2475'].map(field)),
      section('paymentDetails', ['input_2476', 'input_2477'].map(field)),
      section('numbering', [{ ...original.find(node => node.id === 'grid_2480')!,
        children: ['input_2478', 'input_2479'].map(field) }, control('paragraph_2481')]),
      group('invoice-settings-actions', actions),
    ])
  }
  if (id === 'invoice_issue') {
    return replaceFinanceBody(title(projected, 'issueTitle', selectInvoice(session, invoiceForScreen(id, session)!).reference), [
      ...nodes.filter(node => ['business-invoice-identity', 'business-invoice-header', 'business-invoice-lines',
        'business-invoice-totals', 'business-invoice-notes'].includes(node.id)),
      control('alert_968'), group('invoice-issue-actions', actions),
    ])
  }
  if (['invoice_cancel', 'invoice_015_cancel', 'invoice_credit', 'invoice_credit_review'].includes(id)) {
    const record = selectInvoice(session, invoiceForScreen(id, session)!)
    const money = (amount: number) => financeMoney(amount / 100, record.currency)
    const balance = settlements(session, record.id)
    const done = balance.credit >= balance.total
    const creditControls = ['invoice_cancel', 'invoice_credit', 'invoice_credit_review'].includes(id)
      ? flatten(body(authored), { ...session, state: { ...session.state, invoice_014_credited: done } }) : nodes
    const creditActions = ['invoice_cancel', 'invoice_credit', 'invoice_credit_review'].includes(id)
      ? creditControls.filter(node => node.component === 'button'
        && ['button_1020', 'button_1021', 'button_1026', 'button_1027',
          'button_1774', 'button_1775', 'button_4011', 'button_4007'].includes(node.id)) : actions
    const key = id === 'invoice_015_cancel' ? 'cancelTitle' : id === 'invoice_cancel' ? 'creditOrCancelTitle'
      : id === 'invoice_credit' ? 'creditTitle' : 'reviewCreditTitle'
    const explanation = id === 'invoice_015_cancel' ? text('paragraph_1862', 'cancelHelp', undefined, 'warning')
      : id === 'invoice_cancel' ? text('alert_2440', 'creditHelp', undefined, 'info')
        : text(id === 'invoice_credit' ? 'paragraph_1025' : 'paragraph_1773', 'creditHelp')
    const fields = creditControls.filter(node => ['input_1023', 'input_1024', 'input_1863'].includes(node.id)).map(node => ({
      ...node, props: { ...node.props, ...errors[node.id] ? { errorKey: errors[node.id] } : {} },
    }))
    for (const node of fields) if (node.id === 'input_1023') Object.assign(node.props, {
      labelKey: 'agentTasks.creditAmount', labelSuffix: ` · ${record.currency}`,
    })
    return replaceFinanceBody(title(projected, key, record.reference), [
      ...context, ...done ? [text('invoice-credit-recorded', 'creditRecorded')] : [explanation],
      ...id === 'invoice_cancel' ? [{ id: 'invoice-cancel-paid', component: 'table',
        presentation: { kind: 'facts' as const, label: 'label', value: 'value', numericRows: [0] },
        props: { columns: [{ key: 'label', label: 'Field' }, { key: 'value', label: 'Value' }],
          rows: [{ labelKey: 'agentTasks.paid', value: money(balance.paid) }] } }] : [],
      ...fields, ...id === 'invoice_credit_review' && b.creditDraft && !done
        ? [text('business-credit-review', 'creditReview', { amount: money(b.creditDraft.amount), reason: b.creditDraft.reason })] : [],
      group('invoice-decision-actions', creditActions),
    ])
  }
  if (['invoice_pdf_request', 'invoice_issued_pdf_request', 'invoice_pdf_ready', 'invoice_issued_pdf_ready'].includes(id)) {
    const request = id.endsWith('_request')
    const record = selectInvoice(session, invoiceForScreen(id, session)!)
    const key = request ? 'pdfRequestTitle' : 'pdfResultTitle'
    const issuer = record.status === 'draft' ? b.settings : record.issuer
    return replaceFinanceBody(title(projected, key, record.reference), [
      text('invoice-pdf-context', request ? 'pdfRequestHelp' : 'pdfResultHelp', undefined, 'info'),
      ...nodes.filter(node => node.component !== 'button'), { id: 'invoice-pdf-payment', component: 'table',
        presentation: { kind: 'facts', label: 'label', value: 'value' }, props: { preserveWhitespace: true,
          columns: [{ key: 'label', label: 'Field' }, { key: 'value', label: 'Value' }], rows: [
            { labelKey: 'agentTasks.actor', value: session.records.agents.actor },
            { labelKey: 'invoicePresentation.businessDetails', value: issuer.input_2473 },
            { labelKey: 'invoicePresentation.address', value: issuer.input_2474 },
            { labelKey: 'invoicePresentation.paymentDetails', value: issuer.input_2476 },
            { labelKey: 'invoicePresentation.bankAccount', value: issuer.input_2477 },
          ] } }, group('invoice-pdf-actions', actions),
    ])
  }
  return projected
}
