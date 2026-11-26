import type { FinanceDraftInventory } from '@nessie/schemas'
import { financeAction, financeDestination, type FinanceText } from '../finance-presentation'
import { draftPath } from './model'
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
    rows: records.map(row => ({ id: row.id, openLabel: t('drafts.resume'), cells: [
      row.billTo.commercial.legalName?.value ?? t('drafts.unnamed'), t('drafts.intent'),
      date.format(new Date(row.savedAt)),
    ] })),
  }
}

export function draftInventoryPresentation(input: {
  page?: FinanceDraftInventory; filter: boolean; invalid: boolean; canCreate: boolean; active: boolean
  state: string | null; pageIndex: number; hasPrevious: boolean
}, locale: string, t: FinanceText) {
  const { page, filter, invalid, canCreate, active, state, pageIndex } = input
  const title = t('drafts.title')
  return {
    title, state, retry: state && state !== 'invalidRoute' ? financeAction('retry', t('drafts.retry')) : null,
    back: financeDestination('back', title, '/finance'),
    intro: t('drafts.inventoryIntro'),
    create: !invalid && canCreate && active ? financeAction('new-finance-draft', t('drafts.new')) : null,
    filterActions: filter || invalid ? [
      financeDestination('clear', t('drafts.all'), '/finance/live/drafts'),
      financeDestination('choose', t('live.chooseAgain'), '/finance/live/clients'),
    ] : [],
    inventory: !state && page ? {
      table: financeDraftTable(page.drafts,
        t(filter ? 'drafts.emptyFiltered' : canCreate ? 'drafts.empty' : 'drafts.emptyReadOnly'), locale, t),
      rows: page.drafts.map(row => ({ id: row.id,
        open: financeDestination('resume', t('drafts.resume'), draftPath(row.id)),
      })),
      pagination: { canNext: Boolean(page.nextAfterId), canPrevious: input.hasPrevious,
        positionLabel: t('live.pageLabel', { page: pageIndex + 1 }),
        page: pageIndex, pageCount: pageIndex + (page.nextAfterId ? 2 : 1), pageSize: 25 },
    } : null,
  }
}
