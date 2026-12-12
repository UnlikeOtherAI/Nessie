import type { ExecutorSubscription, ExecutorUsageWindow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { BrandMarkName } from '../../../../lib/brand-marks'
import { formatDateTime, formatRelativeTime } from '../../../../i18n/formatters'
import { Icon, type IconName } from '../../../primitives/icons'
import { BrandGlyph } from '../../brand-marks'
import { dashboardAccounts, headlineWindow, metricColor, type DashboardLayout, type DashboardReading } from './dashboard-model'
import { MonitorBar, MonitorRing } from './MonitorVisuals'
import { QuotaSkeleton } from './ComputerDashboardSkeleton'

type ProviderGlyph =
  | { kind: 'brand'; name: BrandMarkName }
  | { kind: 'icon'; name: IconName }
  | { kind: 'letter'; text: string }

const PROVIDER_GLYPHS: Record<ExecutorSubscription['provider'], ProviderGlyph> = {
  claude: { kind: 'brand', name: 'claude' },
  codex: { kind: 'brand', name: 'openai' },
  kimi: { kind: 'letter', text: 'K' },
  grok: { kind: 'brand', name: 'x' },
  grok_build: { kind: 'brand', name: 'x' },
  cursor: { kind: 'icon', name: 'pointer' },
  antigravity: { kind: 'brand', name: 'google' },
  opencode: { kind: 'icon', name: 'terminal' },
}

const ProviderMark = ({ provider }: { provider: ExecutorSubscription['provider'] }) => {
  const glyph = PROVIDER_GLYPHS[provider]
  if (glyph.kind === 'brand') {
    return <BrandGlyph className="monitor-provider-glyph" name={glyph.name} />
  }
  if (glyph.kind === 'letter') {
    return <span aria-hidden="true" className="monitor-provider-glyph font-bold leading-none">{glyph.text}</span>
  }
  return <Icon aria-hidden="true" className="monitor-provider-glyph" name={glyph.name} size="md" />
}

export const QuotaPanel = ({ readings, layout, now }: {
  readings: DashboardReading[]; layout: DashboardLayout; now: number
}) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const accounts = dashboardAccounts(readings)
  const label = (subscription: ExecutorSubscription, window: ExecutorUsageWindow): string => {
    if (subscription.provider === 'cursor'
      && ['totalPercentUsed', 'autoPercentUsed', 'apiPercentUsed'].includes(window.id)) {
      return t(`dashboard.cursorWindows.${window.id}`)
    }
    if (subscription.provider === 'antigravity' && window.label) {
      return `${window.label} · ${t(`subscriptions.window.${window.kind}`)}`
    }
    return window.label ?? t(`subscriptions.window.${window.kind}`)
  }
  const computerNames = new Intl.ListFormat(locale, { type: 'conjunction' }).format(readings.map(reading => reading.computer.label))
  const emptyKey = readings.some(reading => reading.error)
    ? readings.some(reading => reading.accessDenied) ? 'dashboard.accountsDenied' : 'dashboard.accountsUnavailable'
    : readings.every(reading => !reading.online && !reading.loading)
      ? readings.length === 1 ? 'dashboard.accountsOfflineComputer' : 'dashboard.accountsOffline'
      : readings.some(reading => reading.loading || (reading.subscriptionsVisible && !reading.snapshot))
        ? 'dashboard.quotaLoading' : readings.some(reading => reading.subscriptionsVisible)
          ? 'dashboard.noAccounts' : readings.length === 1 ? 'dashboard.privateComputer' : 'dashboard.privateAccounts'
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
      {readings.some(reading => reading.subscriptionsVisible && reading.snapshot?.subscriptionsIncomplete)
        ? <p className="monitor-empty" role="status">{t('dashboard.accountsIncomplete')}</p> : null}
      {!accounts.length && readings.some(reading => reading.loading && !reading.snapshot) ? <QuotaSkeleton />
        : !accounts.length ? <p className="monitor-empty">{t(emptyKey, { computer: computerNames })}</p> : accounts.map(account => {
        const { subscription } = account
        const primary = headlineWindow(subscription)
        const creditExpiry = subscription.resetCredits?.nextExpiresAt
        const left = primary?.remainingPercent ?? null
        const email = subscription.status === 'signed_out' ? null : subscription.account
        const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(account.computers.map(computer => computer.label))
        const due = primary?.resetsAt && Date.parse(primary.resetsAt) <= now
        const resetLabel = primary ? due ? label(subscription, primary)
          : t('dashboard.windowResetsIn', { window: label(subscription, primary) }) : ''
        const stale = account.stale || subscription.status !== 'ready' || now - Date.parse(subscription.checkedAt) > 90_000
        return <article className="monitor-account" data-stale={stale} data-testid="dashboard-account" key={account.key}>
          <div className="monitor-account-heading"><h3>{t(`subscriptions.program.${subscription.provider}`)}
            {layout === '1c' && email ? <span className="monitor-heading-email"
              title={email}>{email}</span> : null}</h3>
            {subscription.plan ? <span>{subscription.plan}</span> : null}</div>
          {email ? <p className="monitor-account-identity">{email}</p> : subscription.status !== 'signed_out'
            ? <p className="monitor-account-identity">{t(subscription.accountKey
              ? 'dashboard.accountUnnamed' : 'dashboard.accountUnknown')}</p> : null}
          <p className="monitor-account-computers">{account.computers.map(computer => computer.label).join(' · ')}</p>
          <div className="monitor-quota-primary">
            {layout === '1a' ? <MonitorRing label={t('dashboard.left')} value={left} remaining>
              <ProviderMark provider={subscription.provider} />
            </MonitorRing> : null}
            {layout === '1c' && primary?.resetsAt ? <div className="monitor-reset-countdown"
              title={formatDateTime(primary.resetsAt, locale)}>
              <span className="monitor-reset-label">{resetLabel}</span> {countdown(primary)}</div> : null}
            <div><strong style={{ color: metricColor(left, true) }}>{left === null ? '—'
              : t('subscriptions.remaining', { value: Math.round(left) })}</strong>
              {primary ? <p>{label(subscription, primary)}</p> : null}</div>
          </div>
          {layout !== '1a' ? <MonitorBar label={t('dashboard.allowance')} value={left} remaining /> : null}
          {subscription.windows.filter(window => window !== primary).map(window => (
            <div className="monitor-quota-extra" key={window.id}>
              <span>{label(subscription, window)}</span>
              <span>{t('subscriptions.remaining', { value: Math.round(window.remainingPercent) })}</span>
              {window.resetsAt ? <time title={formatDateTime(window.resetsAt, locale)}>
                {Date.parse(window.resetsAt) <= now ? t('dashboard.resetDue')
                  : `${t('dashboard.resetIn')} ${countdown(window)}`}</time> : null}
            </div>
          ))}
          {(subscription.resetCredits?.availableCount ?? 0) > 0 ? <p className="monitor-quota-extra"
            title={creditExpiry ? formatDateTime(creditExpiry, locale) : undefined}>
            {t('dashboard.resetCredits', { count: subscription.resetCredits!.availableCount })}</p> : null}
          {layout !== '1c' && primary?.resetsAt ? <div className="monitor-quota-reset"><span>{resetLabel}</span>
            <strong title={formatDateTime(primary.resetsAt, locale)}>
              {countdown(primary)}</strong></div> : null}
          {subscription.status !== 'ready' ? <p className="monitor-account-message">{
            subscription.source === 'sysmon' ? t('dashboard.grokSource', {
              computer: names,
            }) : t(subscription.status === 'signed_out' && subscription.account
              ? 'dashboard.accountReadFailed' : `subscriptions.status.${subscription.status}`, {
              program: t(`subscriptions.program.${subscription.provider}`), computer: names })}</p> : null}
          {now - Date.parse(subscription.checkedAt) > 90_000 && subscription.windows.length ? <p className="monitor-state">{
            t('dashboard.accountStale', { time: formatRelativeTime(subscription.checkedAt, locale) })}</p> : null}
        </article>
      })}
    </aside>
  )
}
