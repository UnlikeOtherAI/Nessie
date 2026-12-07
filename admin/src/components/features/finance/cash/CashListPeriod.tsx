import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'

export function CashListPeriod({ since, until, onApply }: {
  since: string; until: string; onApply: (since: string, until: string) => void
}) {
  const { t } = useTranslation('finance')
  const [from, setFrom] = useState(since)
  const [to, setTo] = useState(until)
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    onApply(from, to)
  }}>
    <div className="finance-date-row">
      <FormField label={t('cash.from')}><FinanceInput type="date" value={from} max={to || undefined}
        onChange={event => setFrom(event.target.value)} /></FormField>
      <FormField label={t('cash.to')}><FinanceInput type="date" value={to} min={from || undefined}
        onChange={event => setTo(event.target.value)} /></FormField>
    </div>
    <button className="admin-button admin-button-secondary justify-self-start" type="submit">{t('cashReports.apply')}</button>
  </form>
}
