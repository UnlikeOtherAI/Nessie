import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type {
  ProjectDashboardActionItem,
  ProjectDashboardCorrectionItem,
  ProjectDashboardPressureItem,
  ProjectDashboardPulseItem,
} from '@nessie/schemas'
import {
  useProjectQualityReadiness,
  useResolveProjectCorrection,
} from '../../../facades/projects/quality-readiness'
import { DashboardSectionCard, dashboardRowClass } from './DashboardSectionCard'
import { formatRelativeAge } from './project-dashboard-data'

type ProjectOperationalSignalsSectionProps = {
  className?: string
  projectId: string
}

const dotClass = (tone: 'danger' | 'warning' | 'active'): string => {
  if (tone === 'danger') return 'bg-[color:var(--danger-text)]'
  if (tone === 'warning') return 'bg-[color:var(--warning-text)]'
  return 'bg-[color:var(--accent)]'
}

/** Why the row is here: a stalled ticket says what it waits for and for how long. */
const actionItemReason = (t: TFunction<'projects'>, item: ProjectDashboardActionItem): string => [
  t(item.reason
    ? `operationalSignals.needsAction.stalls.${item.reason}`
    : `operationalSignals.needsAction.kinds.${item.kind}`),
  item.detail,
  formatRelativeAge(item.since, Date.now(), t),
].filter(Boolean).join(' · ')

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
                  className={[
                    'mt-1.5 block h-2 w-2 shrink-0 rounded-full',
                    dotClass(item.tone === 'stopped' ? 'danger' : 'warning'),
                  ].join(' ')}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[color:var(--tx)]">{item.title}</span>
                  <span className="block truncate text-xs text-[color:var(--tx2)]">
                    {actionItemReason(t, item)}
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

const codingSessionStateKey = (state: string | undefined): string => {
  if (state === 'starting') return 'operationalSignals.pulse.sessionStates.starting'
  if (state === 'waiting' || state === 'approval' || state === 'input' || state === 'question' || state === 'secret'
    || state === 'paused') {
    return 'operationalSignals.pulse.sessionStates.waiting'
  }
  if (state === 'unknown') return 'operationalSignals.pulse.sessionStates.active'
  return 'operationalSignals.pulse.kinds.coding_session'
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
          const isWaitingSession = item.kind === 'coding_session'
            && codingSessionStateKey(item.state) === 'operationalSignals.pulse.sessionStates.waiting'
          const tone = item.kind === 'failed_verification'
            ? 'danger'
            : item.kind === 'coding_session' && !isWaitingSession
              ? 'active'
              : 'warning'
          const label = item.kind === 'coding_session'
            ? t(codingSessionStateKey(item.state))
            : t(`operationalSignals.pulse.kinds.${item.kind}`)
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
                      {label}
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

const RegressedCorrectionsCard = ({
  canManage,
  items,
  projectId,
}: {
  canManage: boolean
  items: readonly ProjectDashboardCorrectionItem[]
  projectId: string
}) => {
  const { t } = useTranslation('projects')
  const resolveCorrection = useResolveProjectCorrection(projectId)

  return (
    <DashboardSectionCard count={items.length} title={t('operationalSignals.corrections.title')}>
      {resolveCorrection.isError ? (
        <p className="px-3 pt-2 text-xs text-[color:var(--danger-text)]" role="alert">
          {t('operationalSignals.corrections.actionError')}
        </p>
      ) : null}
      <ul
        aria-label={t('operationalSignals.corrections.title')}
        className="divide-y divide-[color:var(--sep)]"
        data-operational-card="regressed-corrections"
      >
        {items.map((item) => (
          <li
            className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5"
            key={item.id}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                aria-hidden="true"
                className={['mt-1.5 block h-2 w-2 shrink-0 rounded-full', dotClass('danger')].join(' ')}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-[color:var(--tx)]">{item.rule}</p>
                <p className="text-xs text-[color:var(--tx2)]">
                  {t('operationalSignals.corrections.recurred', { count: item.recurrenceCount })}
                  {item.lastNotes ? ` · ${item.lastNotes}` : ''}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canManage ? (
                <>
                  <button
                    className="min-h-11 rounded px-2 py-1 text-xs font-medium text-[color:var(--lnk)] hover:bg-[color:var(--bg-hover)] disabled:opacity-50 sm:min-h-0"
                    data-correction-action="kept"
                    disabled={resolveCorrection.isPending}
                    onClick={() => resolveCorrection.mutate({ thoughtId: item.id, action: 'kept' })}
                    type="button"
                  >
                    {t('operationalSignals.corrections.markKept')}
                  </button>
                  <button
                    className="min-h-11 rounded px-2 py-1 text-xs font-medium text-[color:var(--tx2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--tx)] disabled:opacity-50 sm:min-h-0"
                    data-correction-action="retire"
                    disabled={resolveCorrection.isPending}
                    onClick={() => resolveCorrection.mutate({ thoughtId: item.id, action: 'retire' })}
                    type="button"
                  >
                    {t('operationalSignals.corrections.retire')}
                  </button>
                </>
              ) : (
                <Link
                  className="text-xs font-medium text-[color:var(--lnk)] hover:underline"
                  to={item.href}
                >
                  {t('operationalSignals.corrections.review')}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </DashboardSectionCard>
  )
}

/**
 * Live operational signals on a project Overview:
 * - Needs your action (broken triggers, offline-computer holds, actionable approvals, tickets that
 *   stopped moving: docs/standards/ticket-stalls.md)
 * - Live engineering pulse (live coding sessions, failed live verifications, Review)
 * - Customer & production pressure (open Sentry crashes, Clients-linked tickets)
 * - Repeated agent mistakes (regressed project corrections with inline Kept/Retire)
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
      ? (
        <RegressedCorrectionsCard
          canManage={data.canManage}
          items={data.regressedCorrections}
          key="corrections"
          projectId={projectId}
        />
      )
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
