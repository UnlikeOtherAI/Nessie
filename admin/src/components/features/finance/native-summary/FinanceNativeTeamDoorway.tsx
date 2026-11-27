import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'

/** Without an exact canonical CRM reference, offer team Finance without showing a client total. */
export const FinanceNativeTeamDoorway = () => {
  const { t } = useTranslation('financeNativeSummary')
  const admission = useFinancePageAdmission()
  const open = useOpenRoute()
  if (!admission.enabled) return null
  return <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
    onClick={() => { void open('/finance') }}>{t('allFinance')}</button>
}
