import type { FinanceDraftInventory } from '@nessie/schemas'
import type { FinanceTableModel } from '../../lib/interface/catalogue.generated'

export const financeDraftTable = (records: FinanceDraftInventory['drafts'], emptyLabel: string,
  locale: string, t: (key: string) => string): FinanceTableModel => {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return {
    title: t('drafts.title'), emptyLabel,
    columns: [
      { id: 'document', label: t('drafts.billTo'), numeric: false },
      { id: 'status', label: t('drafts.status'), numeric: false },
      { id: 'saved', label: t('drafts.savedAt'), numeric: false },
    ],
    rows: records.map(row => ({ id: row.id, cells: [
      row.billTo.commercial.legalName?.value ?? t('drafts.unnamed'), t('drafts.intent'),
      date.format(new Date(row.savedAt)),
    ] })),
  }
}
