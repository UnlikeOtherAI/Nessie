import { useTranslation } from 'react-i18next'

import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Icon } from '../components/primitives/icons'
import { useNavigationLayout } from '../navigation/mobile-shell'

/** The desktop root and the phone's dashboard doorway share one monitor. */
export const DevHomePage = ({ dashboard = false }: { dashboard?: boolean }) => {
  const { t } = useTranslation('dev')
  const layout = useNavigationLayout()
  // On a phone the section root is its navigation list, not a visible monitor.
  if (!dashboard && layout === 'single') return null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('dashboard.title')} leading={<Icon name="computer" />} />
      <PageBody>
        <ComputersDashboard />
        {!dashboard ? <ExecutorHostSessionList home="dev" /> : null}
      </PageBody>
    </div>
  )
}

export const DevDashboardPage = () => <DevHomePage dashboard />
