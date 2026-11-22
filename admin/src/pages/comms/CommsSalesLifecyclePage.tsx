import { useTranslation } from 'react-i18next'
import { SalesLifecycleEditor } from '../../components/features/comms/SalesLifecycleEditor'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useSalesLifecycleSettings } from '../../facades/comms/outbox'

export const CommsSalesLifecyclePage = () => {
  const { t } = useTranslation('commsOutbox')
  const settings = useSalesLifecycleSettings()
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('sales.title')} />
    <PageBody>{settings.query.data && !settings.query.isError
      ? <SalesLifecycleEditor latest={settings.query.data} settings={settings} /> :
      <QueryState query={settings.query} loadingLabel={t('sales.title')} errorLabel={t('problem.generic')}>
        {() => null}
      </QueryState>}</PageBody>
  </div>
}
