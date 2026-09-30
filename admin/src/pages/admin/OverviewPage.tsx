import { OverviewList } from '../../components/features/overview/OverviewList'
import {
  creditsRow,
  overviewRow,
  uncheckedCopy,
  type OverviewRow,
} from '../../components/features/overview/overview-rows'
import { useOverviewCopy } from '../../components/features/overview/useOverviewCopy'
import { Notice } from '../../components/primitives/Notice'
import { EmptyState } from '../../components/shared/EmptyState'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useAdminOverview } from '../../facades/admin-overview/hooks'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useUoaBillingCapability, useUoaBillingCredits } from '../../facades/billing/hooks'
import { useOrganizationAdministration } from '../../facades/organization/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * Admin › Overview: only what needs a decision, each a doorway to the page that
 * acts on it — invitations nobody accepted, schedules that stopped, work
 * waiting for an offline computer, company accounts that need attention,
 * credits that ran out, models turned off that agents still run on. Empty
 * when nothing does. It is
 * the Organisation group's first row, never Admin's landing: Admin still opens
 * on Agents.
 */
export const OverviewPage = () => {
  const { text, t } = useOverviewCopy()
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const administration = useOrganizationAdministration()
  const isAdmin = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const allowed = isAdmin || administration === 'allowed'
  const overview = useAdminOverview(allowed)
  const teams = useTeams()
  const billing = useUoaBillingCapability()
  const credits = useUoaBillingCredits()

  const teamName = (teamId: string) => teams.data?.find((team) => team.id === teamId)?.name
    ?? t('overview.teamPlaceholder')
  const credit = billing.data?.canManageBilling ? creditsRow(credits.data) : null
  const rows: OverviewRow[] = [
    ...(overview.data?.items ?? []).map((item) => overviewRow(item, teamName)),
    ...(credit ? [credit] : []),
  ]
  const unchecked = uncheckedCopy(overview.data?.unavailable ?? [])

  return (
    <SettingsPanel
      eyebrow={t('overview.organisation')}
      subtitle={t('overview.subtitle')}
      title={t('overview.title')}
    >
      {!allowed ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {administration === undefined
            ? t('overview.checkingAccess')
            : t('overview.accessDenied')}
        </p>
      ) : (
        <QueryState
          errorLabel={t('overview.loadFailed')}
          loadingLabel={t('overview.loading')}
          query={overview}
        >
          {() => (
            <div className="grid gap-4">
              {unchecked ? <Notice tone="warning">{text(unchecked)}</Notice> : null}
              {rows.length === 0 ? (
                <EmptyState title={t('overview.emptyTitle')}>
                  {t('overview.emptyDetail')}
                </EmptyState>
              ) : (
                <OverviewList rows={rows} />
              )}
            </div>
          )}
        </QueryState>
      )}
    </SettingsPanel>
  )
}
