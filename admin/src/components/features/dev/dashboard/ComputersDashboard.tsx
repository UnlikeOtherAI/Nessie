import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { useComputerNavigation } from '../../../../facades/executors/navigation'
import { useExecutors } from '../../../../facades/executors/hooks'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { DASHBOARD_LAYOUTS, type DashboardLayout } from './dashboard-model'
import { WorkerBuilds } from '../builds/BuildRows'
import { useBuildReport } from '../../../../facades/dev/builds'
import { MachinePanel } from './MachinePanel'
import { QuotaPanel } from './QuotaPanel'
import { useComputerReadings } from './useComputerReadings'
import { ComputerProcesses } from '../ComputerProcesses'
import { ComputerReadingStatus } from './ComputerReadingStatus'
import { ComputerDashboardSkeleton } from './ComputerDashboardSkeleton'
import './dashboard.css'

const LAYOUT_STORAGE = 'nessie.computers.dashboard.layout'
const savedLayout = (): DashboardLayout => {
  try {
    const value = localStorage.getItem(LAYOUT_STORAGE)
    return DASHBOARD_LAYOUTS.find(layout => layout === value) ?? '1a'
  } catch { return '1a' }
}

/**
 * Fleet monitoring has one home; the phone doorway and desktop root reuse it.
 * A reader with no computer never gets here: the page shows the way to connect
 * one instead (`DevComputerDoorway`).
 */
export const ComputersDashboard = ({ computerId }: { computerId?: string }) => {
  const { i18n, t } = useTranslation('dev')
  const builds = useBuildReport()
  const report = builds.isError ? undefined : builds.data
  const worker = report?.workers.find(w => w.executorId === computerId)
  const computers = useComputerNavigation()
  const inventory = useExecutors()
  const [fallback] = useState(savedLayout)
  const [layout, selectLayout] = useTabParam('layout', DASHBOARD_LAYOUTS, fallback)
  const readings = useComputerReadings(computerId)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1_000)
    return () => clearInterval(timer)
  }, [])
  const locale = i18n.resolvedLanguage ?? i18n.language
  const failed = readings.filter(reading => reading.error)
  const failedNames = new Intl.ListFormat(locale, { type: 'conjunction' }).format(failed.map(reading => reading.computer.label))
  if (computers.isPending && !inventory.isError) {
    return <ComputerDashboardSkeleton layout={layout} detail={Boolean(computerId)} />
  }
  return (
    <div className="computers-dashboard" data-layout={layout} data-testid="computers-dashboard">
      {computerId && readings[0] && !readings[0].error ? <ComputerReadingStatus reading={readings[0]} /> : null}
      {readings.length > 0 ? <div className="monitor-toolbar">
        <TabBar ariaLabel={t('dashboard.layout')} role="radiogroup" size="sm" touchTarget value={layout}
          collapse="never"
          items={DASHBOARD_LAYOUTS.map(value => ({ value, label: t(`dashboard.layouts.${value}`),
            testId: `dashboard-layout-${value}` }))}
          onChange={value => {
            try { localStorage.setItem(LAYOUT_STORAGE, value) } catch { /* The URL remains usable without storage. */ }
            selectLayout(value)
          }} />
        <div className="monitor-clock"><span>{new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(now)}</span>
          <time>{new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now)}</time></div>
      </div> : null}
      {failed.length ? <div className="monitor-inventory-error" role="alert">
        <p>{t(failed.some(reading => reading.accessDenied) ? 'dashboard.accessDenied' : 'dashboard.readingsFailed', {
          computers: failedNames,
        })}</p>
        <button className="admin-button admin-button-secondary" type="button"
          onClick={() => { failed.forEach(reading => reading.retry?.()) }}>{t('monitor.retry')}</button>
      </div> : null}
      {inventory.isError ? <div className="monitor-inventory-error" role="alert"><p>{t('list.error')}</p>
        <button className="admin-button" type="button" onClick={() => { void inventory.refetch() }}>{t('monitor.retry')}</button></div> : null}
      {readings.length ? <div className="monitor-board">
        <section aria-label={t('sections.computers')} className="monitor-machines">
          {!computerId ? readings.filter(reading => !reading.loading && !reading.error && !reading.online)
            .map(reading => (
            <p className="monitor-notice" key={reading.computer.id}>{t(reading.snapshot
              ? 'dashboard.offlineNumbers' : 'dashboard.offlineComputer', {
                computer: reading.computer.label,
                time: reading.snapshot ? formatRelativeTime(reading.snapshot.capturedAt, locale) : '',
              })}</p>
          )) : null}
          {readings.map(reading => <MachinePanel key={reading.computer.id}
            worker={report?.workers.find(w => w.executorId === reading.computer.id)}
            reading={reading} layout={layout} detail={Boolean(computerId)} />)}
        </section>
        <QuotaPanel readings={readings} layout={layout} now={now} />
      </div> : null}
      {computerId && worker && report ? <div className="mt-6"><WorkerBuilds worker={worker} jobs={report.jobs} detail observedAt={report.observedAt} /></div> : null}
      {computerId && readings[0] && (readings[0].snapshot || readings[0].loading) ? <div className="mt-6">
        <ComputerProcesses processes={readings[0].snapshot?.processes ?? []}
          loading={readings[0].loading && !readings[0].snapshot} os={readings[0].snapshot?.os} /></div> : null}
    </div>
  )
}
