import type { ExecutorUsageWindow } from '@nessie/schemas'
import { faClaude, faOpenai, faXTwitter } from '@fortawesome/free-brands-svg-icons'
import { faK } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { formatDateTime, formatRelativeTime } from '../../../../i18n/formatters'
import { dashboardAccounts, headlineWindow, metricColor, type DashboardLayout, type DashboardReading } from './dashboard-model'
import { MonitorBar, MonitorRing } from './MonitorVisuals'

const PROVIDER_GLYPHS = { claude: faClaude, codex: faOpenai, kimi: faK, grok: faXTwitter }

export const QuotaPanel = ({ readings, layout, now }: {
  readings: DashboardReading[]; layout: DashboardLayout; now: number
}) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const accounts = dashboardAccounts(readings)
  const emptyKey = readings.some(reading => reading.loading || (reading.subscriptionsVisible && !reading.snapshot))
    ? 'dashboard.quotaLoading'
    : readings.some(reading => reading.error) ? 'dashboard.accountsUnavailable'
      : readings.some(reading => reading.subscriptionsVisible) ? 'dashboard.noAccounts' : 'dashboard.privateAccounts'
  const countdown = (window?: ExecutorUsageWindow): string => {
    if (!window?.resetsAt) return '—'
    const seconds = Math.max(0, Math.floor((Date.parse(window.resetsAt) - now) / 1000))
    const hours = Math.floor(seconds / 3600)
    if (hours >= 24) return t('dashboard.duration.days', { days: Math.floor(hours / 24), hours: hours % 24 })
    if (hours > 0) return t('dashboard.duration.hours', { hours, minutes: Math.floor(seconds / 60) % 60 })
    return seconds ? t('dashboard.duration.minutes', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
      : t('dashboard.resetDue')
  }
  return (
    <aside aria-label={t('dashboard.accounts')} className="monitor-accounts">
      <h2 className="monitor-section-title">{t('dashboard.accounts')}</h2>
      {!accounts.length ? <p className="monitor-empty">{t(emptyKey)}</p> : accounts.map(account => {
        const { subscription } = account
        const primary = headlineWindow(subscription)
        const left = primary?.remainingPercent ?? null
        const stale = account.stale || subscription.status !== 'ready' || now - Date.parse(subscription.checkedAt) > 90_000
        return <article className="monitor-account" data-stale={stale} data-testid="dashboard-account" key={account.key}>
          <div className="monitor-account-heading"><h3>{t(`subscriptions.program.${subscription.provider}`)}
            {layout === '1c' && subscription.account ? <span className="monitor-heading-email"
              title={subscription.account}>{subscription.account}</span> : null}</h3>
            {subscription.plan ? <span>{subscription.plan}</span> : null}</div>
          {subscription.account ? <p className="monitor-account-identity">{subscription.account}</p> : null}
          <p className="monitor-account-computers">{account.computers.map(computer => computer.label).join(' · ')}</p>
          <div className="monitor-quota-primary">
            {layout === '1a' ? <MonitorRing label={t('dashboard.left')} value={left} remaining>
              <FontAwesomeIcon aria-hidden="true" className="monitor-provider-glyph"
                icon={PROVIDER_GLYPHS[subscription.provider]} />
            </MonitorRing> : null}
            {layout === '1c' ? <div className="monitor-reset-countdown" title={primary?.resetsAt
              ? formatDateTime(primary.resetsAt, locale) : undefined}>
              <span className="monitor-reset-label">{t('dashboard.resetIn')}</span> {countdown(primary)}</div> : null}
            <div><strong style={{ color: metricColor(left, true) }}>{left === null ? '—'
              : t('subscriptions.remaining', { value: Math.round(left) })}</strong>
              {primary ? <p>{primary.label ?? t(`subscriptions.window.${primary.kind}`)}</p> : null}</div>
          </div>
          {layout !== '1a' ? <MonitorBar label={t('dashboard.allowance')} value={left} remaining /> : null}
          {subscription.windows.filter(window => window !== primary).map(window => (
            <div className="monitor-quota-extra" key={window.id}>
              <span>{window.label ?? t(`subscriptions.window.${window.kind}`)}</span>
              <span>{t('subscriptions.remaining', { value: Math.round(window.remainingPercent) })}</span>
            </div>
          ))}
          {layout !== '1c' ? <div className="monitor-quota-reset"><span>{t('dashboard.resetIn')}</span>
            <strong title={primary?.resetsAt ? formatDateTime(primary.resetsAt, locale) : undefined}>
              {countdown(primary)}</strong></div> : null}
          {subscription.status !== 'ready' ? <p className="monitor-account-message">{
            subscription.source === 'sysmon' ? t('dashboard.grokSource', {
              computer: account.computers.map(computer => computer.label).join(' · '),
            }) : t(`subscriptions.status.${subscription.status}`, { program: t(`subscriptions.program.${subscription.provider}`),
              computer: account.computers.map(computer => computer.label).join(' · ') })}</p> : null}
          {stale && subscription.windows.length ? <p className="monitor-state">{
            t('dashboard.accountStale', { time: formatRelativeTime(subscription.checkedAt, locale) })}</p> : null}
        </article>
      })}
    </aside>
  )
}
