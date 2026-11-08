import { useTranslation } from 'react-i18next'
import { useExecutors } from '../facades/executors/hooks'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { COMPUTERS_PATH } from '../navigation/computers'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'

/** Dev's catalog is reachable even when the sidebar is hidden. */
export const DevHomePage = () => {
  const { t } = useTranslation('dev')
  const computers = useExecutors()
  const openRoute = useOpenRoute()
  const none = computers.isSuccess && computers.data.length === 0
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('title')} />
    <ExecutorHostSessionList home="dev">
      {none ? <div className="grid gap-3">
        <h2 className="text-lg font-medium">{t('home.connectTitle')}</h2>
        <p>{t('home.connectBody')}</p>
        <button type="button" className="admin-button admin-button-primary justify-self-start"
          onClick={() => openRoute(`${COMPUTERS_PATH}?create=private`)}>{t('home.connect')}</button>
      </div> : null}
    </ExecutorHostSessionList>
  </div>
}
