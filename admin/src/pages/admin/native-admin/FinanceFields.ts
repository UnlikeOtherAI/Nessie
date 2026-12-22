import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../facades/finance-cash/api'
import type { FinanceFormField } from '../../../lib/interface/catalogue.generated'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { calendarDay, pick, textField } from './AdminFields'

export function useFinanceReadState() {
  const { t } = useTranslation('finance')
  return (query: { isError: boolean; error?: unknown; refetch: () => unknown }, prefix = ''): AdminItem[] =>
    !query.isError ? [{ id: prefix + 'loading', kind: 'loading', label: t('cash.loading') }] : [
      { id: prefix + 'error', kind: 'notice', tone: 'danger', label: t('cash.' + cashErrorKey(query.error)) },
      { id: prefix + 'retry', kind: 'button', label: t('cash.retry'), run: () => void query.refetch() },
    ]
}

export function financeDay(id: string, label: string, date: string, change: (value: string) => void): AdminItem {
  if (!date) return { id, kind: 'button', label, run: () => change(calendarDay(new Date())) }
  return { id, kind: 'clock', dateOnly: true, label, value: String(new Date(date + 'T12:00:00').getTime()),
    run: ms => change(calendarDay(new Date(ms))) }
}

export function financeFields<K extends string>(prefix: string, fields: (FinanceFormField & { id: K })[],
  disabled: boolean, change: (key: K, value: string) => void, locked: readonly string[] = []) {
  const items: AdminItem[] = []
  for (const field of fields) {
    const { label, value, options, required, hint, error } = field
    const id = prefix + '-' + field.id
    const set = (next: string) => change(field.id, next)
    if (disabled || field.disabled || locked.includes(field.id)) items.push({ id, kind: 'row', label,
      detail: options.find(option => option.id === value)?.label ?? value })
    else if (field.control === 'calendar') items.push(financeDay(id, label, value, set))
    else if (field.control === 'choice') items.push(pick(id, label, value,
      options.map(option => ({ value: option.id, label: option.label })), set))
    else {
      items.push(textField(id, label, value, set, { detail: hint, limit: field.maxLength, required, error,
        kind: field.input === 'multiline' ? 'area' : 'field' }))
      continue
    }
    if (hint) items.push({ id: id + '-hint', kind: 'notice', label: hint })
    if (error) items.push({ id: id + '-error', kind: 'notice', label: error, tone: 'danger' })
  }
  return items
}
