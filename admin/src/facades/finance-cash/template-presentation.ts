import type { FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceFactGroup, FinanceOption } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import type { CashValues } from './form'
import type { CashText } from './presentation'

export function cashTemplateDetail(row: FinanceCashRow, write: boolean, locale: string, t: CashText) {
  const template = row.template
  if (!template) return null
  const facts: FinanceFactGroup = { id: 'template', title: row.title, facts: [
    { label: t('cash.templateKind'), value: t('cash.template.' + template.kind) },
    { label: t('cash.description'), value: template.description },
    { label: t('cash.account'), value: row.account ?? '' },
    ...(row.transferAccount ? [{ label: t('cash.destination'), value: row.transferAccount }] : []),
    ...(template.supplier ? [{ label: t('cash.supplier'), value: template.supplier }] : []),
    ...(row.reference ? [{ label: t('cash.category'), value: row.reference }] : []),
    ...(row.amount && row.currency ? [{ label: t('cash.amount'),
      value: formatNativeSummaryAmount(row.amount, locale) + ' ' + row.currency }] : []),
  ] }
  const actions: FinanceOption[] = []
  if (write && !row.archived) {
    if (!template.unavailable) actions.push({ id: 'use', label: t('cash.template.use') })
    actions.push({ id: 'editTemplate', label: t('cash.action.editTemplate') },
      { id: 'archiveTemplate', label: t('cash.action.archiveTemplate') })
  }
  const status = row.archived ? t('cash.template.archived')
    : template.unavailable ? t('cash.template.unavailableDefaults') : undefined
  return { facts, actions, status, useAction: template.kind === 'transfer' ? 'transfer' as const : 'entry' as const }
}

export function cashTemplateValues(row?: FinanceCashRow): CashValues {
  const saved = row?.template
  return row && saved ? {
    templateKind: saved.kind, name: row.title, account: row.accountId ?? '', description: saved.description,
    amount: row.amount ?? '', destination: row.destinationId ?? '', supplier: saved.supplierId ?? '',
    category: saved.categoryId ?? '',
  } : {}
}
