import { useTranslation } from 'react-i18next'

export const SettlementHelp = () => {
  const { t } = useTranslation('financeNativeSettlements')
  return <div className="grid gap-4"><h2>{t('help.title')}</h2>
    <p>{t('help.access')}</p><p>{t('help.flow')}</p><p>{t('help.recovery')}</p>
  </div>
}
