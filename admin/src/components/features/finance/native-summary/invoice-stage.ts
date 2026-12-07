export const invoiceTabs = ['issued', 'drafts', 'prepared'] as const
export type InvoiceTab = typeof invoiceTabs[number]
export const invoicePanel = (tab: InvoiceTab) => ({
  role: 'tabpanel', id: 'invoice-stage-tabpanel-' + tab, 'aria-labelledby': 'invoice-stage-tab-' + tab,
})
