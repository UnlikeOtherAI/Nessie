import { useTranslation } from 'react-i18next'
import { cashRecoveryPath, useCashRecoveryCapability } from '../../../../facades/finance-cash/recovery'
import { uncertainCashOperations, type UncertainCashOperation } from '../../../../facades/finance-cash/uncertain-operations'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

export function CashRecoveryAttention() {
  const { t } = useTranslation('finance')
  const open = useOpenRoute()
  const access = useCashRecoveryCapability()
  const { defaultEntityId } = useActiveFinanceEntity()
  if (!access.data?.available) return null
  const operations = uncertainCashOperations()
  // An operation is found only in the books of the business it was sent for.
  // Only a reminder saved before businesses were recorded has none; the default is where it was sent then.
  const lookup = (operation?: UncertainCashOperation) => {
    if (access.canUse()) void open(operation ? withFinanceEntityParam(
      cashRecoveryPath + '?' + new URLSearchParams({ key: operation.key }), operation.entityId ?? defaultEntityId,
    ) : cashRecoveryPath)
  }
  return <div className="grid justify-items-start gap-2" data-nessie-private>
    <button type="button" className="admin-button admin-button-secondary" onClick={() => lookup()}>{t('cash.operationLookup')}</button>
    {operations.map(operation => <button key={operation.key} type="button" className="admin-button admin-button-secondary admin-button-wrap"
      onClick={() => lookup(operation)}>{t('cash.operationKey')} · <bdi>{operation.key}</bdi></button>)}
  </div>
}
