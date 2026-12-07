import { useTranslation } from 'react-i18next'
import { cashRecoveryPath, useCashRecoveryCapability } from '../../../../facades/finance-cash/recovery'
import { uncertainCashOperations } from '../../../../facades/finance-cash/uncertain-operations'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export function CashRecoveryAttention() {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const access = useCashRecoveryCapability()
  if (!access.data?.available) return null
  const keys = uncertainCashOperations()
  const lookup = (key?: string) => {
    if (access.canUse()) void open(cashRecoveryPath + (key ? '?' + new URLSearchParams({ key }) : ''))
  }
  return <div className="grid justify-items-start gap-2" data-nessie-private>
    <button type="button" className="admin-button admin-button-secondary" onClick={() => lookup()}>{t('cash.operationLookup')}</button>
    {keys.map(key => <button key={key} type="button" className="admin-button admin-button-secondary admin-button-wrap"
      onClick={() => lookup(key)}>{t('cash.operationKey')} · <bdi>{key}</bdi></button>)}
  </div>
}
