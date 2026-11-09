import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ComputersDashboard } from '../components/features/dev/dashboard/ComputersDashboard'
import { ComputerStatusIcon } from '../components/features/dev/ComputerStatusIcon'
import { OsGlyph } from '../components/features/executors/home/computer-glyphs'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useExecutors } from '../facades/executors/hooks'
import { useExecutorMonitor } from '../facades/executors/monitor'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'
import { TabBar } from '../components/primitives/TabBar'
import { ExecutorSessionCatalog } from '../components/features/executors/ExecutorSessionCatalog'

const COMPUTER_VIEWS = ['monitor', 'sessions'] as const

/** The selected computer's monitor stays in Computers, independent of Admin. */
export const DevComputerPage = () => {
  const { executorId = '' } = useParams<{ executorId: string }>()
  const { t } = useTranslation('dev')
  const { t: executorT } = useTranslation('executors')
  const [view, setView] = useTabParam('view', COMPUTER_VIEWS, 'monitor')
  const openRoute = useOpenRoute()
  const computers = useExecutors()
  const computer = computers.data?.find((record) => record.id === executorId)
  // The dashboard owns demand. This passive observer only supplies the header's OS mark.
  const monitor = useExecutorMonitor(executorId, false)
  const snapshot = monitor.data?.snapshot
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel={t('dashboard.back')} leading={computer
        ? <ComputerStatusIcon status={monitor.isError ? 'unknown' : monitor.data && !monitor.data.online ? 'offline' : computer.status}
          variant="header"><OsGlyph os={snapshot?.os} /></ComputerStatusIcon>
        : <OsGlyph os={snapshot?.os} />}
        onBack={() => openRoute('/dev')} title={computer?.label ?? t('sections.computers')} />
      <PageBody>
        <TabBar ariaLabel={executorT('catalog.computerView')} items={[
          { value: 'monitor', label: executorT('catalog.monitor') },
          { value: 'sessions', label: executorT('sessions.list') },
        ]} onChange={setView} value={view} />
        {view === 'sessions' ? <ExecutorSessionCatalog executorId={executorId} home="dev" />
          : computers.isPending ? <p role="status">{t('list.loading')}</p>
          : !computers.isError && !computer ? <p>{t('monitor.notFound')}</p>
          : computers.isError ? (
            <div role="alert">
              <p>{t('list.error')}</p>
              <button onClick={() => { void computers.refetch() }} type="button">
                {t('monitor.retry')}
              </button>
            </div>
          ) : !computer ? <p>{t('monitor.notFound')}</p> : (
            <ComputersDashboard computerId={executorId} />
          )}
      </PageBody>
    </div>
  )
}
