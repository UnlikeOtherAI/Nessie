import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../../../i18n/formatters'
import type { DashboardReading } from './dashboard-model'

/** Presence and the age of a measurement are separate facts. Never invent a last-seen time. */
export const ComputerReadingStatus = ({ reading }: { reading: DashboardReading }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  return <p className="monitor-detail-status" role="status">
    {reading.error ? t('dashboard.state.error') : reading.loading && !reading.snapshot
      ? t('dashboard.state.connecting') : t(reading.online ? 'monitor.online' : 'monitor.offline')}
    {!reading.error && reading.snapshot && (reading.stale || !reading.online) ? <> · {t('dashboard.lastReading', {
      time: formatRelativeTime(reading.snapshot.capturedAt, locale),
    })}</> : null}
  </p>
}
