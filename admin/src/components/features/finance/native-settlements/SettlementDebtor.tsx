import { useTranslation } from 'react-i18next'
import type { FinanceClientRef } from '@nessie/schemas'
import { financeClientPath } from '../../../../facades/finance-clients/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

/** The stable original party opens the existing canonical CRM/Finance context; no local name/profile mirror. */
export const SettlementDebtor = ({ reference, canUse }: { reference: FinanceClientRef; canUse: () => boolean }) => {
  const { t } = useTranslation('financeNativeSettlements'); const open = useOpenRoute()
  return <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
    disabled={!canUse()} onClick={event => {
      event.stopPropagation(); if (canUse()) void open(financeClientPath(reference))
    }}>
    {t('openDebtor')}
  </button>
}
