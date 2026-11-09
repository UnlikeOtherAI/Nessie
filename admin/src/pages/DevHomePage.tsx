import { useTranslation } from 'react-i18next'

import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Icon } from '../components/primitives/icons'
import { useViewport } from '../hooks/useViewport'

/** The desktop root and the phone's dashboard doorway share one monitor. */
export const DevHomePage = ({ back = false }: { back?: boolean }) => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const viewport = useViewport()
  // On a phone the section root is its navigation list, not a visible monitor.
  if (!back && !viewport.atLeast.md) return null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('dashboard.title')} backLabel={back ? t('dashboard.back') : undefined}
        leading={back ? <Icon name="computer" /> : undefined}
        onBack={back ? () => openRoute('/dev') : undefined} />
      <PageBody>
        <ComputersDashboard />
        {!back ? <ExecutorHostSessionList home="dev" /> : null}
      </PageBody>
    </div>
  )
}

export const DevDashboardPage = () => <DevHomePage back />
