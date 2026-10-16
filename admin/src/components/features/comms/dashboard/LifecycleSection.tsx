import type { UseQueryResult } from '@tanstack/react-query'
import type { CommsOverviewLifecycle } from '@nessie/schemas'
import { Settings } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { CommsTeam } from '../../../../facades/comms/teams'
import { QueryState } from '../../../shared/QueryState'
import { formatShare } from './dashboard-format'

const PROVIDER_NAMES = { deepcrm: 'DeepCRM', hubspot: 'HubSpot' } as const

const Notice = ({ children }: { children: ReactNode }) => (
  <div className="admin-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-[color:var(--tx2)]">
    {children}
  </div>
)

/**
 * The Lifecycle row: customers per stage from the team's CRM, in the CRM's
 * own order, or the one doorway that makes the row possible. Each stage tile
 * opens that stage's people in Contacts (docs/plans/2026-10-16-clients-people-list.md §1).
 */
export const LifecycleSection = ({
  canConfigureCrm, lifecycle, onTeam, single, teams,
}: {
  canConfigureCrm: boolean
  lifecycle: UseQueryResult<CommsOverviewLifecycle>
  onTeam: (teamId: string) => void
  single: boolean
  teams: CommsTeam[]
}) => {
  const { t, i18n } = useTranslation('comms')
  const data = lifecycle.data
  return (
    <section aria-labelledby="comms-dashboard-lifecycle" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="comms-dashboard-lifecycle">
          {t('dashboard.lifecycle.title')}
        </h2>
        {canConfigureCrm ? (
          <Link
            aria-label={t('dashboard.lifecycle.settings')}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]"
            title={t('dashboard.lifecycle.settings')}
            to="/comms/crm-settings"
          >
            <Settings aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </Link>
        ) : null}
      </div>
      <QueryState
        className="py-4"
        errorLabel={t('dashboard.lifecycle.error')}
        loadingLabel={t('dashboard.lifecycle.loading')}
        query={lifecycle}
      >
        {() => {
          if (!data) return null
          if (data.state === 'ready') {
            return (
              <div className={single ? 'grid grid-cols-2 gap-3' : 'flex flex-wrap gap-3'}>
                {data.stages.map((stage) => (
                  <Link
                    className="admin-card min-w-[150px] p-3 hover:bg-[color:var(--overlay-weak)]"
                    key={stage.key}
                    to={`/comms/customers?${new URLSearchParams({ view: 'people', stage: stage.key, team: data.teamId })}`}
                  >
                    <div className="truncate text-[13px] font-semibold text-[color:var(--tx)]" title={stage.label}>
                      {stage.label}
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-[22px] font-semibold leading-tight tabular-nums text-[color:var(--tx)]">
                        {new Intl.NumberFormat(i18n.language).format(stage.count)}
                      </span>
                      <span className="text-xs tabular-nums text-[color:var(--tx3)]">
                        {formatShare(stage.count, data.total, i18n.language)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )
          }
          if (data.state === 'needs_team') {
            return (
              <Notice>
                <span>{t('dashboard.lifecycle.needsTeam')}</span>
                <select
                  aria-label={t('dashboard.teamLabel')}
                  className="admin-input admin-input-compact"
                  onChange={(event) => onTeam(event.target.value)}
                  value=""
                >
                  <option disabled value="">{t('dashboard.chooseTeam')}</option>
                  {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                </select>
              </Notice>
            )
          }
          if (data.state === 'unavailable') {
            return (
              <Notice>
                <span>{t('dashboard.lifecycle.unavailable', { provider: PROVIDER_NAMES[data.provider] })}</span>
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  onClick={() => void lifecycle.refetch()}
                  type="button"
                >
                  {t('dashboard.lifecycle.retry')}
                </button>
              </Notice>
            )
          }
          return (
            <Notice>
              <span>{t('dashboard.lifecycle.notConfigured')}</span>
              {canConfigureCrm ? (
                <Link className="admin-button admin-button-primary admin-button-compact" to="/comms/crm-settings">
                  {t('dashboard.lifecycle.setUp')}
                </Link>
              ) : (
                <span className="text-[color:var(--tx3)]">{t('dashboard.lifecycle.askAdmin')}</span>
              )}
            </Notice>
          )
        }}
      </QueryState>
    </section>
  )
}
