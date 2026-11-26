import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../../facades/finance-cash/api'

export function BankFeedback({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation('finance')
  if (!error) return <p role="status">{t('cash.loading')}</p>
  return <div className="grid justify-items-start gap-2">
    <p role="alert">{t('cash.' + cashErrorKey(error))}</p>
    {retry ? <button type="button" className="admin-button admin-button-secondary" onClick={retry}>{t('cash.retry')}</button> : null}
  </div>
}
