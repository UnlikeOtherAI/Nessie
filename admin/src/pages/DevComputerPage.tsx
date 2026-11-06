import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ComputerMonitor } from '../components/features/dev/ComputerMonitor'
import { ComputerMonitorPreviewContext } from '../components/features/dev/computer-monitor'
import { Notice } from '../components/primitives/Notice'
import { OsGlyph } from '../components/features/executors/home/computer-glyphs'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useExecutors } from '../facades/executors/hooks'
import { useOpenRoute } from '../navigation/useOpenRoute'

/** The selected computer's monitor stays in Computers, independent of Admin. */
export const DevComputerPage = () => {
  const { executorId = '' } = useParams<{ executorId: string }>()
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const computers = useExecutors()
  const computer = computers.data?.find((record) => record.id === executorId)
  const snapshot = useContext(ComputerMonitorPreviewContext)[executorId]
  const online = computer?.status === 'online' || computer?.status === 'draining'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader backLabel={t('watch.back')} leading={<OsGlyph os={snapshot?.os} />}
        onBack={() => openRoute('/dev')} title={computer?.label ?? t('title')} />
      <PageBody>
        {computers.isPending ? <p role="status">{t('list.loading')}</p>
          : computers.isError ? (
            <div role="alert">
              <p>{t('list.error')}</p>
              <button onClick={() => { void computers.refetch() }} type="button">{t('monitor.retry')}</button>
            </div>
          ) : !computer ? <p>{t('monitor.notFound')}</p> : (
            <div className="grid gap-6">
              <p className="text-sm text-[color:var(--tx2)]">
                {online ? t('monitor.online') : t(`presence.${computer.status}`)}
              </p>
              {online && snapshot ? <Notice tone="info">{t('monitor.preview')}</Notice> : null}
              {online && snapshot ? <ComputerMonitor snapshot={snapshot} />
                : <p>{online ? t('monitor.unavailable') : t('monitor.offline')}</p>}
            </div>
          )}
      </PageBody>
    </div>
  )
}
