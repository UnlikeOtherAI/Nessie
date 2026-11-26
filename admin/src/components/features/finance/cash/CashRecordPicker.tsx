import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FinanceCashAreaSchema, FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import type { FinanceFormField, FinanceOption } from '../../../../lib/interface/catalogue.generated'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PaginationFooter } from '../../../shared/PaginationFooter'

export function CashRecordPicker({ field, onChange, accountId, currency, selectedOption }: {
  field: FinanceFormField; onChange: (value: string) => void; accountId?: string
  currency?: string; selectedOption?: FinanceOption
}) {
  const { t } = useTranslation('finance')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const area = FinanceCashAreaSchema.parse(field.source)
  const query = useCashPage(area, page, search, {
    ...(accountId && { accountId }), ...(currency && { currency }),
  })
  const choices = query.data?.rows.filter(row =>
    area === 'receipts' && row.receiptStatus ? row.receiptStatus === 'unposted'
      : (area !== 'receipts' && area !== 'transactions') || !row.matched) ?? []
  const count = Math.ceil((query.data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  return <div className="grid gap-2">
    <Input type="search" aria-label={t('cash.findRecord', { label: field.label })}
      value={search} onChange={e => { setSearch(e.target.value); setPage(1); onChange('') }} />
    <FormField label={field.label} required={field.required}>
      <Select required={field.required} value={field.value} onChange={e => {
        if (query.canUse()) onChange(e.target.value)
      }}>
        <option value="">{t('cash.choose')}</option>
        {selectedOption && field.value === selectedOption.id && !choices.some(row => row.id === selectedOption.id)
          ? <option value={selectedOption.id}>{selectedOption.label}</option> : null}
        {choices.map(r => <option key={r.id} value={r.id}>{[r.title, r.date, r.amount && r.currency
          ? r.amount + ' ' + r.currency : undefined].filter(Boolean).join(' · ')}</option>)}
      </Select>
    </FormField>
    {query.isError ? <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p> : null}
    <PaginationFooter page={page - 1} pageSize={FINANCE_CASH_PAGE_SIZE} pageCount={count} label="" showPageSize={false}
      canPrevious={page > 1} canNext={page < count} onPageSizeChange={() => undefined}
      onPageChange={n => { setPage(n + 1); onChange('') }} />
  </div>
}
