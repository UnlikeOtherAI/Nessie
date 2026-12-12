import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../../facades/finance-cash/api'

import { Notice } from '../../../primitives/Notice'

export function BankFeedback({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation('finance')
  if (!error) return <Notice role="status" tone="neutral">{t('cash.loading')}</Notice>
  return <div className="grid justify-items-start gap-2">
    <Notice role="alert" tone="danger">{t('cash.' + cashErrorKey(error))}</Notice>
    {retry ? <button type="button" className="admin-button admin-button-secondary" onClick={retry}>{t('cash.retry')}</button> : null}
  </div>
}
