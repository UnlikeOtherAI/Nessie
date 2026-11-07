import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../../i18n/formatters'
import type { DashboardReading } from './dashboard-model'

export const CiPanel = ({ readings }: { readings: DashboardReading[] }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const owners = readings.filter(reading => reading.subscriptionsVisible)
  const sources = owners.map(reading => reading.snapshot?.ci)
  const reports = sources.filter(source => source !== undefined)
  const pulls = new Map(reports.flatMap(report => report.pullRequests).map(pull => [pull.url, pull]))
  const incomplete = !reports.length || sources.some(source => !source || source.status !== 'ready')
    || reports.some(report => Date.now() - Date.parse(report.checkedAt) > 90_000)
    || owners.some(reading => reading.loading || reading.error)
  if (!sources.length && !readings.some(reading => reading.loading || reading.error)) return null
  const latest = reports.filter(report => report.status === 'ready')
    .sort((first, second) => Date.parse(second.checkedAt) - Date.parse(first.checkedAt))[0]
  return (
    <aside aria-label={t('dashboard.ci')} className="monitor-ci">
      <h2 className="monitor-section-title">{t('dashboard.ci')}{pulls.size > 0 ? <strong>{pulls.size}</strong> : null}</h2>
      {[...pulls.values()].map(pull => <a className="monitor-ci-pull" key={pull.url} href={pull.url}
        rel="noopener noreferrer" target="_blank"><strong>{pull.repository} #{pull.number}</strong><span>{pull.title}</span></a>)}
      {!pulls.size ? <p className="monitor-empty">{t(owners.some(reading => reading.loading)
        ? 'dashboard.ciWaiting' : incomplete ? 'dashboard.ciState.unavailable' : 'dashboard.ciClear')}</p> : null}
      {incomplete && pulls.size > 0 ? <p className="monitor-state">{t('dashboard.ciIncomplete')}</p> : null}
      {reports.some(report => report.truncated) ? <p>{t('dashboard.ciTruncated')}</p> : null}
      {latest ? <p className="monitor-ci-source">{t('dashboard.ciChecked', {
        time: formatRelativeTime(latest.checkedAt, locale),
      })}</p> : null}
      {owners.filter(reading => reading.snapshot?.ci && reading.snapshot.ci.status !== 'ready').map(reading => (
        <p className="monitor-ci-source" key={reading.computer.id}><strong>{reading.computer.label}</strong> · {
          t(`dashboard.ciState.${reading.snapshot!.ci!.status}`)}</p>
      ))}
    </aside>
  )
}
