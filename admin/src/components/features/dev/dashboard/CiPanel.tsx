import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../../i18n/formatters'
import type { DashboardReading } from './dashboard-model'
import { DataTable } from '../../../shared/DataTable'
import { Icon } from '../../../primitives/icons'

export const CiPanel = ({ readings, loading = false }: { readings: DashboardReading[]; loading?: boolean }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const owners = readings.filter(reading => reading.subscriptionsVisible)
  const sources = owners.map(reading => reading.snapshot?.ci)
  const reports = sources.filter(source => source !== undefined)
  const pulls = new Map(reports.flatMap(report => report.pullRequests).map(pull => [pull.url, pull]))
  const incomplete = !reports.length || sources.some(source => !source || source.status !== 'ready')
    || reports.some(report => Date.now() - Date.parse(report.checkedAt) > 90_000)
    || owners.some(reading => reading.loading || reading.error)
  const latest = reports.filter(report => report.status === 'ready')
    .sort((first, second) => Date.parse(second.checkedAt) - Date.parse(first.checkedAt))[0]
  const failures = owners.filter(reading => reading.snapshot?.ci && reading.snapshot.ci.status !== 'ready')
  if (!pulls.size && readings.length > 0 && readings.every(reading => reading.error)) return null
  return (
    <section aria-label={t('dashboard.ci')} className="space-y-4">
      <DataTable label={t('dashboard.ci')} expandable={false} rows={[...pulls.values()]}
        loading={!pulls.size && (loading || readings.some(reading => reading.loading && !reading.snapshot))}
        rowKey={pull => pull.url} columns={[{ key: 'pull', header: t('dashboard.ciPullRequests'), render: pull => (
          <a className="ci-pull-link flex min-h-11 flex-col justify-center gap-1 break-words"
            href={pull.url} rel="noopener noreferrer" target="_blank">
            <strong className="flex items-center gap-2">{pull.repository} #{pull.number}
              <Icon name="arrowUpRight" size="sm" /></strong><span>{pull.title}</span>
          </a>
        ) }]}
        empty={failures.length ? <div className="space-y-2">{failures.map(reading => (
          <p key={reading.computer.id}><strong>{reading.computer.label}</strong> · {
            t(`dashboard.ciState.${reading.snapshot!.ci!.status}`)}</p>
        ))}</div> : t(loading || readings.some(reading => reading.loading)
          ? 'dashboard.ciWaiting' : incomplete ? 'dashboard.ciState.unavailable' : 'dashboard.ciClear')} />
      {incomplete && pulls.size > 0 ? <p role="status" className="text-sm text-[color:var(--tx3)]">{t('dashboard.ciIncomplete')}</p> : null}
      {reports.some(report => report.truncated) ? <p>{t('dashboard.ciTruncated')}</p> : null}
      {latest && !failures.length ? <p className="text-sm text-[color:var(--tx3)]">{t('dashboard.ciChecked', {
        time: formatRelativeTime(latest.checkedAt, locale),
      })}</p> : null}
      {pulls.size > 0 ? failures.map(reading => (
        <p className="text-sm text-[color:var(--tx3)]" key={reading.computer.id}><strong>{reading.computer.label}</strong> · {
          t(`dashboard.ciState.${reading.snapshot!.ci!.status}`)}</p>
      )) : null}
    </section>
  )
}
