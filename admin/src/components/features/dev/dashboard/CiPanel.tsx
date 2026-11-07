import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../../i18n/formatters'
import type { DashboardReading } from './dashboard-model'

export const CiPanel = ({ readings }: { readings: DashboardReading[] }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const sources = readings.filter(reading => reading.subscriptionsVisible).map(reading => reading.snapshot?.ci)
  const reports = sources.filter(source => source !== undefined)
  const pulls = new Map(reports.flatMap(report => report.pullRequests).map(pull => [pull.url, pull]))
  const incomplete = !reports.length || sources.some(source => !source || source.status !== 'ready')
    || readings.some(reading => reading.stale || reading.loading || reading.error)
  if (!sources.length && !readings.some(reading => reading.loading || reading.error)) return null
  const messages = [...new Set(reports.map(report => report.status === 'ready'
    ? t('dashboard.ciChecked', { time: formatRelativeTime(report.checkedAt, locale) })
    : t(`dashboard.ciState.${report.status}`)))]
  return (
    <aside aria-label={t('dashboard.ci')} className="monitor-ci">
      <h2 className="monitor-section-title">{t('dashboard.ci')}{pulls.size > 0 ? <strong>{pulls.size}</strong> : null}</h2>
      {[...pulls.values()].map(pull => <a className="monitor-ci-pull" key={pull.url} href={pull.url}
        rel="noopener noreferrer" target="_blank"><strong>{pull.repository} #{pull.number}</strong><span>{pull.title}</span></a>)}
      {!pulls.size ? <p className="monitor-empty">{t(incomplete ? 'dashboard.ciWaiting' : 'dashboard.ciClear')}</p> : null}
      {incomplete && pulls.size > 0 ? <p className="monitor-state">{t('dashboard.ciIncomplete')}</p> : null}
      {reports.some(report => report.truncated) ? <p>{t('dashboard.ciTruncated')}</p> : null}
      {messages.map(message => <p className="monitor-ci-source" key={message}>{message}</p>)}
    </aside>
  )
}
