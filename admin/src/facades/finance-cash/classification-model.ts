import { FINANCE_CASH_SPLIT_LIMIT, FINANCE_CASH_TAG_LIMIT, FinanceCashClassificationCommandSchema,
  financeCashSplitConserves, type FinanceCashClassification, type FinanceCashLabel } from '@nessie/schemas/finance-cash-classification'
import type { FinanceFactGroup, FinanceFormField, FinanceOption } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import { cashPagePath, type CashText } from './presentation'

type Group = FinanceCashLabel['group']
export type SplitDraft = { id: number; categoryId: string; amount: string }
export type ClassificationDraft = { revision: number; splits: SplitDraft[]; tagIds: string[] }
export const classificationKindLabels = { income: 'cashLabels.income', expense: 'cashLabels.expense',
  transferFee: 'cashLabels.transferFee' } as const
export const classificationFilterPath = (group: Group, id: string) => cashPagePath('transactions') + '?' +
  new URLSearchParams({ [group === 'category' ? 'categoryId' : 'tagId']: id })

export function labelOption(label: FinanceCashLabel, t: CashText): FinanceOption {
  return { id: label.id, label: label.archived ? label.name + ' · ' + t('cashLabels.archived') : label.name }
}

export const classificationDraft = (data: FinanceCashClassification): ClassificationDraft => ({
  revision: data.current?.revision ?? 0,
  splits: (data.current?.splits ?? []).map((part, id) => ({ id, categoryId: part.categoryId, amount: part.amount })),
  tagIds: (data.current?.tags ?? []).map(tag => tag.id),
})

export function classificationCommand(data: FinanceCashClassification, draft: ClassificationDraft) {
  const result = FinanceCashClassificationCommandSchema.safeParse({ expectedRevision: draft.revision,
    splits: draft.splits.map(({ categoryId, amount }) => ({ categoryId, amount: amount.trim().replace(',', '.') })),
    tagIds: draft.tagIds })
  if (!result.success) return { error: 'cashLabels.checkSelections' } as const
  const { currency, amount } = data.money
  if (!financeCashSplitConserves(currency, amount, result.data.splits.map(part => part.amount)))
    return { error: 'cashLabels.checkSplit' } as const
  return { command: result.data } as const
}

export function classificationEditorModel(data: FinanceCashClassification, draft: ClassificationDraft, t: CashText) {
  const selected = new Set(draft.splits.map(part => part.categoryId))
  const categories = data.labels.filter(label => label.group === 'category')
  const tags = data.labels.filter(label => label.group === 'tag')
  const tagIds = new Set(draft.tagIds)
  const amount = (part: SplitDraft): FinanceFormField => ({ id: 'amount-' + part.id, label: t('cash.amount') + ' (' + data.money.currency + ')',
    control: 'decimal', value: part.amount, required: true, options: [] })
  const category = (part: SplitDraft): FinanceFormField => ({ id: 'category-' + part.id, label: t('cashLabels.category'),
    control: 'choice', value: part.categoryId, required: true,
    options: categories.filter(label => label.id === part.categoryId || (!label.archived && !selected.has(label.id)))
      .map(label => labelOption(label, t)) })
  const availableTags = tags.filter(label => !label.archived && !tagIds.has(label.id))
    .map(label => labelOption(label, t))
  const availableCount = categories.filter(label => !label.archived && !selected.has(label.id)).length
  const unselectedCount = draft.splits.filter(part => !part.categoryId).length
  return { rows: draft.splits.map(part => ({ id: part.id, category: category(part), amount: amount(part),
    amountLocked: categories.some(label => label.id === part.categoryId && label.archived) })),
    tags: tags.filter(label => tagIds.has(label.id)).map(label => labelOption(label, t)),
    availableTags: draft.tagIds.length < FINANCE_CASH_TAG_LIMIT ? availableTags : [],
    canAddSplit: !data.transfer && draft.splits.length < FINANCE_CASH_SPLIT_LIMIT && availableCount > unselectedCount,
  }
}

export function classificationGroups(data: FinanceCashClassification, locale: string, t: CashText): FinanceFactGroup[] {
  const names = new Map(data.labels.map(label => [label.id, labelOption(label, t).label]))
  const money = (amount: string) => formatNativeSummaryAmount(amount, locale) + ' ' + data.money.currency
  const facts = (revision: FinanceCashClassification['history'][number] | null, current: boolean) => {
    const parts = revision?.splits ?? []
    const categories = parts.length ? parts.map(part => ({
      label: (current && names.get(part.categoryId)) || part.name, value: money(part.amount),
    })) : [{ label: t('cashLabels.category'), value: t('cashLabels.uncategorized') }]
    const tags = revision?.tags.map(tag => (current && names.get(tag.id)) || tag.name).join(', ')
    const details = [...categories, { label: t('cashLabels.tags'), value: tags || t('cash.none') }]
    if (!current) details.push({ label: t('cashLabels.actor'),
      value: revision?.actorName ?? t('cashLabels.actorUnavailable') })
    return details
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return [{ id: 'current', title: t('cashLabels.classification'), facts: facts(data.current, true) },
    ...data.history.map(revision => ({ id: String(revision.revision), title: date.format(new Date(revision.savedAt)),
      facts: facts(revision, false) }))]
}
