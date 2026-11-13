import { useTranslation } from 'react-i18next'

import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { useNoComputersYet } from '../components/features/dev/dashboard/useComputerReadings'
import { DevComputerDoorway } from '../components/features/dev/DevComputerDoorway'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { SETUP_DOORWAY_BODY_CLASS, SETUP_DOORWAY_PAGE_CLASS } from '../components/shared/SetupDoorway'
import { Icon } from '../components/primitives/icons'
import { useNavigationLayout } from '../navigation/mobile-shell'

/**
 * The desktop root and the phone's dashboard doorway share one monitor. A
 * reader who can reach no computer has nothing to monitor, so the page is the
 * way to Admin › Computers instead.
 */
export const DevHomePage = ({ dashboard = false }: { dashboard?: boolean }) => {
  const { t } = useTranslation('dev')
  const layout = useNavigationLayout()
  const noComputers = useNoComputersYet()
  // On a phone the section root is its navigation list, not a visible monitor.
  if (!dashboard && layout === 'single') return null
  return (
    <div className={`flex h-full min-h-0 flex-col ${noComputers ? SETUP_DOORWAY_PAGE_CLASS : ''}`}>
      <ScreenHeader title={t('dashboard.title')} leading={<Icon name="computer" />} />
      <PageBody className={noComputers ? SETUP_DOORWAY_BODY_CLASS : undefined}>
        {noComputers ? <DevComputerDoorway /> : <ComputersDashboard />}
        {!dashboard && !noComputers ? <ExecutorHostSessionList home="dev" /> : null}
      </PageBody>
    </div>
  )
}

export const DevDashboardPage = () => <DevHomePage dashboard />
