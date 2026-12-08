import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINANCE_PAYABLE_PAGE_SIZE, type FinancePayableEntry } from '@nessie/schemas/finance-payables'
import { cashErrorKey } from '../../../../facades/finance-cash/api'
import { usePayableEntries } from '../../../../facades/finance-payables/api'
import { formatNativeSummaryAmount } from '../../../../facades/finance-native-summary/presentation'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { PaginationFooter } from '../../../shared/PaginationFooter'

export function PayableEntryPicker({ supplierId, billId, debit, disabled, onSelect }: {
  supplierId: string; billId: string; debit?: FinancePayableEntry; disabled: boolean;
  onSelect: (entry: FinancePayableEntry | undefined) => void;
}) {
  const { t, i18n } = useTranslation('finance')
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const query = usePayableEntries(supplierId, billId, page + 1, search)
  const entries = query.data?.entries ?? []
  const options = debit && !entries.some(entry => entry.id === debit.id) ? [debit, ...entries] : entries
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / FINANCE_PAYABLE_PAGE_SIZE))
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
  return <div className="grid gap-2">
    <FormField label={t('payables.findDebit')}>
      <Input type="search" value={search} maxLength={120} disabled={disabled}
        onChange={event => { setSearch(event.target.value); setPage(0) }} />
    </FormField>
    <FormField label={t('payables.recordedDebit')} required>
      <Select value={debit?.id ?? ''} required disabled={disabled || !query.canUse()}
        onChange={event => onSelect(entries.find(entry => entry.id === event.target.value))}>
        <option value="">{t('cash.choose')}</option>
        {options.map(entry => <option key={entry.id} value={entry.id}>
          {[
            entry.description, entry.accountName, date.format(new Date(entry.bookedOn + 'T00:00:00Z')),
            formatNativeSummaryAmount(entry.money.amount, i18n.language) + ' ' + entry.money.currency,
          ].filter(Boolean).join(' · ')}
        </option>)}
      </Select>
    </FormField>
    {debit && debit.date !== debit.bookedOn ? <FormField label={t('cash.date')}>
      <FinanceInput type="date" value={debit.date} readOnly />
    </FormField> : null}
    {query.isError ? <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p> : !query.data
      ? <p role="status">{t('cash.loading')}</p> : !entries.length ? <p>{t('cash.empty')}</p> : null}
    <PaginationFooter page={page} pageCount={pageCount} pageSize={FINANCE_PAYABLE_PAGE_SIZE} compact
      canNext={page + 1 < pageCount} canPrevious={page > 0} onPageChange={setPage}
      showPageSize={false} onPageSizeChange={() => {}} label="" />
  </div>
}
