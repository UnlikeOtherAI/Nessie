import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type {
  ProjectDashboardActionItem,
  ProjectDashboardCorrectionItem,
  ProjectDashboardPressureItem,
  ProjectDashboardPulseItem,
} from '@nessie/schemas'
import { useProjectQualityReadiness } from '../../../facades/projects/quality-readiness'
import { DashboardSectionCard, dashboardRowClass } from './DashboardSectionCard'

type ProjectOperationalSignalsSectionProps = {
  className?: string
  projectId: string
}

const dotClass = (tone: 'danger' | 'warning' | 'active'): string => {
  if (tone === 'danger') return 'bg-[color:var(--danger-text)]'
  if (tone === 'warning') return 'bg-[color:var(--warning-text)]'
  return 'bg-[color:var(--accent)]'
}

const ActionCard = ({ items }: { items: readonly ProjectDashboardActionItem[] }) => {
  const { t } = useTranslation('projects')
  return (
    <DashboardSectionCard count={items.length} title={t('operationalSignals.needsAction.title')}>
      <ul
        aria-label={t('operationalSignals.needsAction.title')}
        className="divide-y divide-[color:var(--sep)]"
        data-operational-card="needs-action"
      >
        {items.map((item) => (
          <li key={item.id}>
            <Link className={[dashboardRowClass, 'min-h-11 justify-between py-2 sm:min-h-0'].join(' ')} to={item.href}>
              <span className="flex min-w-0 flex-1 items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={['mt-1.5 block h-2 w-2 shrink-0 rounded-full', dotClass(item.tone === 'stopped' ? 'danger' : 'warning')].join(' ')}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[color:var(--tx)]">{item.title}</span>
                  <span className="block text-xs text-[color:var(--tx2)]">
                    {t(`operationalSignals.needsAction.kinds.${item.kind}`)}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-xs font-medium text-[color:var(--lnk)]">
                {t(`operationalSignals.needsAction.actions.${item.kind}`)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardSectionCard>
  )
}

const PulseCard = ({ items }: { items: readonly ProjectDashboardPulseItem[] }) => {
  const { t } = useTranslation('projects')
  return (
    <DashboardSectionCard count={items.length} title={t('operationalSignals.pulse.title')}>
      <ul
        aria-label={t('operationalSignals.pulse.title')}
        className="divide-y divide-[color:var(--sep)]"
        data-operational-card="engineering-pulse"
      >
        {items.map((item) => {
          const tone = item.kind === 'failed_verification'
            ? 'danger'
            : item.kind === 'coding_session'
              ? 'active'
              : 'warning'
          return (
            <li key={item.id}>
              <Link className={[dashboardRowClass, 'min-h-11 justify-between py-2 sm:min-h-0'].join(' ')} to={item.href}>
                <span className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className={['mt-1.5 block h-2 w-2 shrink-0 rounded-full', dotClass(tone)].join(' ')}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[color:var(--tx)]">{item.title}</span>
                    <span className="block text-xs text-[color:var(--tx2)]">
                      {t(`operationalSignals.pulse.kinds.${item.kind}`)}
                      {item.model ? ` · ${item.model}` : ''}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-xs font-medium text-[color:var(--lnk)]">
                  {t('operationalSignals.open')}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </DashboardSectionCard>
  )
}

const PressureCard = ({ items }: { items: readonly ProjectDashboardPressureItem[] }) => {
  const { t } = useTranslation('projects')
  return (
    <DashboardSectionCard count={items.length} title={t('operationalSignals.pressure.title')}>
      <ul
        aria-label={t('operationalSignals.pressure.title')}
        className="divide-y divide-[color:var(--sep)]"
        data-operational-card="pressure"
      >
        {items.map((item) => (
          <li key={item.id}>
            <Link className={[dashboardRowClass, 'min-h-11 justify-between py-2 sm:min-h-0'].join(' ')} to={item.href}>
              <span className="flex min-w-0 flex-1 items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={[
                    'mt-1.5 block h-2 w-2 shrink-0 rounded-full',
                    dotClass(item.kind === 'sentry_crash' ? 'danger' : 'warning'),
                  ].join(' ')}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[color:var(--tx)]">{item.title}</span>
                  <span className="block text-xs text-[color:var(--tx2)]">
                    {t(`operationalSignals.pressure.kinds.${item.kind}`)}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-xs font-medium text-[color:var(--lnk)]">
                {t('operationalSignals.open')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardSectionCard>
  )
}

const RegressedCorrectionsCard = ({ items }: { items: readonly ProjectDashboardCorrectionItem[] }) => {
  const { t } = useTranslation('projects')
  return (
    <DashboardSectionCard count={items.length} title={t('operationalSignals.corrections.title')}>
      <ul
        aria-label={t('operationalSignals.corrections.title')}
        className="divide-y divide-[color:var(--sep)]"
        data-operational-card="regressed-corrections"
      >
        {items.map((item) => (
          <li key={item.id}>
            <Link className={[dashboardRowClass, 'min-h-11 justify-between py-2 sm:min-h-0'].join(' ')} to={item.href}>
              <span className="flex min-w-0 flex-1 items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={['mt-1.5 block h-2 w-2 shrink-0 rounded-full', dotClass('danger')].join(' ')}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-[color:var(--tx)]">{item.rule}</span>
                  <span className="block text-xs text-[color:var(--tx2)]">
                    {t('operationalSignals.corrections.recurred', { count: item.recurrenceCount })}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-xs font-medium text-[color:var(--lnk)]">
                {t('operationalSignals.corrections.review')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </DashboardSectionCard>
  )
}

/**
 * Live operational signals on a project Overview:
 * - Needs your action (broken triggers, offline-computer holds, pending approvals)
 * - Live engineering pulse (active coding sessions, failed live verifications, Review)
 * - Customer & production pressure (unclaimed Sentry crashes, open Clients tickets)
 * - Repeated agent mistakes (regressed project corrections)
 *
 * Each card appears only when it carries live items and disappears completely when healthy.
 */
export const ProjectOperationalSignalsSection = ({
  className,
  projectId,
}: ProjectOperationalSignalsSectionProps) => {
  const { data } = useProjectQualityReadiness(projectId)
  if (!data) return null

  const cards = [
    data.needsAction.length > 0 ? <ActionCard items={data.needsAction} key="needs-action" /> : null,
    data.engineeringPulse.length > 0 ? <PulseCard items={data.engineeringPulse} key="pulse" /> : null,
    data.pressure.length > 0 ? <PressureCard items={data.pressure} key="pressure" /> : null,
    data.regressedCorrections.length > 0
      ? <RegressedCorrectionsCard items={data.regressedCorrections} key="corrections" />
      : null,
  ].filter(Boolean)

  if (cards.length === 0) return null

  if (cards.length === 1) {
    return <div className={className}>{cards[0]}</div>
  }

  return (
    <div className={['grid gap-4 md:grid-cols-2', className ?? ''].join(' ')}>
      {cards}
    </div>
  )
}
