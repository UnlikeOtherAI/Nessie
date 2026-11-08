import { useTranslation } from 'react-i18next'
import { useExecutors } from '../facades/executors/hooks'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useComputerReadings } from '../components/features/dev/dashboard/useComputerReadings'
import { CiPanel } from '../components/features/dev/dashboard/CiPanel'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Icon } from '../components/primitives/icons'

/** CI reports have their own home; computer monitoring stays about the computer. */
export const DevCiPage = () => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const inventory = useExecutors()
  const readings = useComputerReadings()
  const failed = readings.filter(reading => reading.error)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('dashboard.ci')} leading={<Icon name="code" />}
        backLabel={t('dashboard.back')} onBack={() => openRoute('/dev')} />
      <PageBody>
        <div className="space-y-4" data-testid="failing-ci-page">
          {inventory.isError ? <div role="alert"><p>{t('list.error')}</p>
            <button className="admin-button admin-button-secondary" type="button"
              onClick={() => { void inventory.refetch() }}>{t('monitor.retry')}</button></div> : null}
          {failed.length ? <div role="alert"><p>{t('dashboard.ciLoadFailed')}</p>
            <button className="admin-button admin-button-secondary" type="button"
              onClick={() => { failed.forEach(reading => reading.retry?.()) }}>{t('monitor.retry')}</button></div> : null}
          {!inventory.isError && !inventory.isPending && !inventory.data?.length
            ? <p>{t('dashboard.ciNoComputers')}</p>
            : !inventory.isError ? <CiPanel readings={readings} loading={inventory.isPending} /> : null}
        </div>
      </PageBody>
    </div>
  )
}
