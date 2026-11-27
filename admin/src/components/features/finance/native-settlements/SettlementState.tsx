import { useTranslation } from 'react-i18next'

export const SettlementState = ({ state, retry }: { state: string; retry?: () => void }) => {
  const { t } = useTranslation('financeNativeSettlements')
  return <div role={state === 'pending' ? 'status' : 'alert'} className="grid gap-3">
    <p>{t('states.' + state)}</p>
    {retry ? <button type="button" className="admin-button admin-button-secondary min-h-11 justify-self-start"
      onClick={retry}>{t('checkAgain')}</button> : null}
  </div>
}
