import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ComputerMonitor } from '../components/features/dev/ComputerMonitor'
import { ComputerSubscriptions } from '../components/features/dev/ComputerSubscriptions'
import { ComputerStatusIcon } from '../components/features/dev/ComputerStatusIcon'
import { Notice } from '../components/primitives/Notice'
import { OsGlyph } from '../components/features/executors/home/computer-glyphs'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useExecutors } from '../facades/executors/hooks'
import { useExecutorMonitor } from '../facades/executors/monitor'
import { formatRelativeTime } from '../i18n/formatters'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../navigation/overlay-layer'
import { useTabParam } from '../navigation/useTabParam'
import { TabBar } from '../components/primitives/TabBar'
import { ExecutorSessionCatalog } from '../components/features/executors/ExecutorSessionCatalog'

const COMPUTER_VIEWS = ['monitor', 'sessions'] as const

/** The selected computer's monitor stays in Computers, independent of Admin. */
export const DevComputerPage = () => {
  const { executorId = '' } = useParams<{ executorId: string }>()
  const { i18n, t } = useTranslation('dev')
  const { t: executorT } = useTranslation('executors')
  const [view, setView] = useTabParam('view', COMPUTER_VIEWS, 'monitor')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const openRoute = useOpenRoute()
  const computers = useExecutors()
  const computer = computers.data?.find((record) => record.id === executorId)
  const covered = useOverlayLayerCovered()
  const monitor = useExecutorMonitor(executorId, Boolean(computer) && !covered && view === 'monitor')
  const snapshot = monitor.data?.snapshot
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel={t('watch.back')} leading={computer
        ? <ComputerStatusIcon status={computer.status} variant="header"><OsGlyph os={snapshot?.os} /></ComputerStatusIcon>
        : <OsGlyph os={snapshot?.os} />}
        onBack={() => openRoute('/dev')} title={computer?.label ?? t('title')} />
      <PageBody>
        <TabBar ariaLabel={executorT('catalog.computerView')} items={[
          { value: 'monitor', label: executorT('catalog.monitor') },
          { value: 'sessions', label: executorT('sessions.list') },
        ]} onChange={setView} value={view} />
        {view === 'sessions' ? <ExecutorSessionCatalog executorId={executorId} home="dev" />
          : computers.isPending ? <p role="status">{t('list.loading')}</p>
          : !computers.isError && !computer ? <p>{t('monitor.notFound')}</p>
          : monitor.isPending && !computers.isError ? <p role="status">{t('list.loading')}</p>
          : computers.isError || monitor.isError ? (
            <div role="alert">
              <p>{t('list.error')}</p>
              <button onClick={() => { void computers.refetch(); void monitor.refetch() }} type="button">
                {t('monitor.retry')}
              </button>
            </div>
          ) : !computer ? <p>{t('monitor.notFound')}</p> : (
            <div className="grid gap-6">
              <p className="text-sm text-[color:var(--tx2)]">
                {monitor.data?.online ? t('monitor.online') : t('monitor.offline')}
              </p>
              {monitor.data?.stale && snapshot ? <Notice tone="info">
                {t('monitor.stale', { time: formatRelativeTime(snapshot.capturedAt, locale) })}
              </Notice> : null}
              {snapshot ? <>
                <ComputerMonitor snapshot={snapshot} stale={monitor.data?.stale} />
                {monitor.data?.subscriptionsVisible
                  ? <ComputerSubscriptions subscriptions={snapshot.subscriptions}
                    computerLabel={computer.label} /> : null}
              </> : monitor.data?.online ? <p>{t('monitor.unavailable')}</p> : null}
            </div>
          )}
      </PageBody>
    </div>
  )
}
