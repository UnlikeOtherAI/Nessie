import type { BuildWorker } from '@nessie/schemas'
import { BuildSummary } from '../builds/BuildRows'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { ComputerStatusIcon } from '../ComputerStatusIcon'
import { OsGlyph } from '../../executors/home/computer-glyphs'
import { capacityPercent, metricColor, processDisplayName, type DashboardLayout, type DashboardReading } from './dashboard-model'
import { MonitorBar, MonitorHistory, MonitorPercent, MonitorRing } from './MonitorVisuals'
import { MachinePanelSkeleton } from './ComputerDashboardSkeleton'

export const MachinePanel = ({ reading, layout, worker, detail = false }: {
  worker?: BuildWorker
  reading: DashboardReading; layout: DashboardLayout; detail?: boolean
}) => {
  const { i18n, t } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const { computer, snapshot: snapshot, online, stale } = reading
  const locale = i18n.resolvedLanguage ?? i18n.language
  const number = (value: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)
  const gib = (value: number) => number(value / 1024 ** 3)
  const cpu = snapshot?.cpu ?? null
  const gpu = snapshot?.gpu ?? null
  const memory = capacityPercent(snapshot?.memoryUsedBytes, snapshot?.memoryTotalBytes)
  const disk = capacityPercent(snapshot?.diskUsedBytes, snapshot?.diskTotalBytes)
  const state = reading.error ? 'error' : reading.loading && !snapshot ? 'connecting'
    : !online ? 'offline' : !snapshot ? 'unavailable' : stale ? 'stale' : 'live'
  const capacity = (label: string, value: number | null, detail: string | null) => (
    <div className="monitor-capacity"><span className="monitor-label">{label}</span>
      <strong style={{ color: metricColor(value) }}><MonitorPercent value={value} /></strong>
      {detail ? <span>{detail}</span> : null}
    </div>
  )
  const identity = <>
    <ComputerStatusIcon status={reading.error ? 'unknown' : !reading.loading && !online ? 'offline' : computer.status}>
      <OsGlyph os={snapshot?.os} />
    </ComputerStatusIcon><span>{computer.label}</span>{!detail ? <span aria-hidden="true">›</span> : null}
  </>
  if (reading.loading && !snapshot) return <MachinePanelSkeleton layout={layout} />
  return (
    <article className="monitor-machine" data-state={state} data-testid={`dashboard-computer-${computer.id}`}>
      <div className="monitor-identity">
        {detail ? <div className="monitor-computer-link" title={snapshot?.processor}>{identity}</div>
          : <button className="monitor-computer-link" type="button" title={snapshot?.processor}
            onClick={() => openRoute(`/dev/computers/${computer.id}`)}>{identity}</button>}
        {snapshot?.hostname || snapshot?.address ? <p>{[snapshot.hostname, snapshot.address].filter(Boolean).join(' · ')}</p> : null}
        {!reading.error ? <p>{snapshot ? t('dashboard.up', { days: Math.floor(snapshot.uptimeSeconds / 86400),
          hours: Math.floor(snapshot.uptimeSeconds / 3600) % 24 }) : t(`dashboard.state.${state}`)}</p> : null}
        {snapshot?.cores ? <p>{t('dashboard.cores', { value: snapshot.cores })}
          {snapshot.load == null ? '' : ` · ${t('dashboard.load', { value: number(snapshot.load) })}`}</p> : null}
        <button className="min-h-11 text-left text-xs hover:underline" type="button"
          onClick={() => openRoute('/dev/machines?view=builds')}>
          {t('machines.columns.builds')} · <BuildSummary worker={worker} />
        </button>
        {state !== 'live' && snapshot ? <p className="monitor-state">{t('dashboard.lastReading', {
          time: formatRelativeTime(snapshot.capturedAt, locale),
        })}</p> : null}
      </div>
      <div className="monitor-compute">
        {layout === '1a' ? <>
          <MonitorRing label={t('monitor.cpu')} value={cpu} /><MonitorRing label={t('monitor.gpu')} value={gpu} />
        </> : layout === '1b' ? <>{(['cpu', 'gpu'] as const).map(key => (
          <div className="monitor-compute-bar" key={key}>
            <div><span className="monitor-label">{t(`monitor.${key}`)}</span>
              <strong style={{ color: metricColor(snapshot?.[key] ?? null) }}>
                <MonitorPercent value={snapshot?.[key] ?? null} /></strong></div>
            <MonitorBar label={t(`monitor.${key}`)} value={snapshot?.[key] ?? null} />
          </div>
        ))}</> : <div className="monitor-numerals">
          <div><span className="monitor-label">{t('monitor.cpu')}
            <strong style={{ color: metricColor(cpu) }}><MonitorPercent value={cpu} /></strong></span>
            <span className="monitor-gpu">{t('monitor.gpu')} <MonitorPercent value={gpu} /></span>
          </div>
          <MonitorHistory history={snapshot?.history ?? []} label={t('dashboard.history')} />
          <span className="monitor-history-label">{t(!snapshot?.history.length ? 'monitor.noReading'
            : stale ? 'monitor.historyStale' : 'monitor.history')}</span>
        </div>}
      </div>
      <div className="monitor-capacities">
        {capacity(t('monitor.memory'), memory, snapshot
          ? t('dashboard.capacity', { used: gib(snapshot.memoryUsedBytes), total: gib(snapshot.memoryTotalBytes) }) : null)}
        {snapshot?.gpuMemoryTotalBytes ? <div className="monitor-vram">
          <span>{t('dashboard.vram')} <MonitorPercent value={capacityPercent(snapshot.gpuMemoryUsedBytes, snapshot.gpuMemoryTotalBytes)} /></span>
          <span>{t('dashboard.capacity', { used: snapshot.gpuMemoryUsedBytes == null ? '—' : gib(snapshot.gpuMemoryUsedBytes),
            total: gib(snapshot.gpuMemoryTotalBytes) })}</span>
        </div> : null}
        {capacity(t('monitor.disk'), disk, snapshot?.diskTotalBytes != null && snapshot.diskUsedBytes != null
          ? t('dashboard.free', { value: gib(snapshot.diskTotalBytes - snapshot.diskUsedBytes) }) : null)}
      </div>
      {layout === '1b' ? <div className="monitor-top-process">{snapshot?.processes[0]
        ? <><span>{processDisplayName(snapshot.processes[0].name, snapshot.os)}</span>
          <span><MonitorPercent value={snapshot.processes[0].cpu} /> {t('monitor.cpu')}</span></>
        : <span>{t('dashboard.noProcesses')}</span>}</div> : null}
    </article>
  )
}
