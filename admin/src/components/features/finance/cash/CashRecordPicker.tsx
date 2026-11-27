import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashAreaSchema, FINANCE_CASH_PAGE_SIZE, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import type { FinanceFormField, FinanceOption } from '../../../../lib/interface/catalogue.generated'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashRecordOptionLabel } from '../../../../facades/finance-cash/presentation'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PaginationFooter } from '../../../shared/PaginationFooter'

export function CashRecordPicker({ field, onChange, accountId, currency, excludeId, selectedOption, disabled }: {
  field: FinanceFormField; onChange: (value: string, row?: FinanceCashRow) => void; accountId?: string
  currency?: string; excludeId?: string; selectedOption?: FinanceOption; disabled?: boolean
}) {
  const { t, i18n } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const area = FinanceCashAreaSchema.parse(field.source)
  const query = useCashPage(area, page, search, {
    ...(accountId && { accountId }),
    ...(area === 'accounts' && { activeOnly: 'true', ...(currency && { currency }) }),
  }, !disabled)
  const choices = query.data?.rows.filter(row => {
    if (row.id === excludeId) return false
    if (area === 'receipts' && row.payableBill) return false
    if (area === 'receipts' && row.receiptStatus) return row.receiptStatus === 'unposted'
    return (area !== 'receipts' && area !== 'transactions') || (!row.matched && !row.reversedById)
  }) ?? []
  const retained = query.canUse() && selectedOption?.id === field.value && !choices.some(row => row.id === field.value)
    ? selectedOption : undefined
  const count = Math.ceil((query.data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  return <div className="grid gap-2">
    <Input type="search" disabled={disabled} aria-label={t('cash.findRecord', { label: field.label })}
      placeholder={t('cash.findRecord', { label: field.label })}
      value={search} onChange={e => { setSearch(e.target.value); setPage(1); onChange('') }} />
    <FormField label={field.label} required={field.required}>
      <Select required={field.required} value={field.value} disabled={disabled}
        onChange={e => {
          if (query.canUse()) onChange(e.target.value, choices.find(row => row.id === e.target.value))
        }}>
        <option value="">{t('cash.choose')}</option>
        {retained ? <option value={retained.id}>{retained.label}</option> : null}
        {choices.map(r => <option key={r.id} value={r.id}>{cashRecordOptionLabel(r, i18n.language)}</option>)}
      </Select>
    </FormField>
    {query.isError ? <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p> : null}
    {!disabled && count > 1 ? <PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE} pageCount={count} label="" showPageSize={false}
      canPrevious={page > 1} canNext={page < count} onPageSizeChange={() => undefined}
      onPageChange={n => { setPage(n + 1); onChange('') }} /> : null}
  </div>
}
