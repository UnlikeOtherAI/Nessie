import { Skeleton } from '../../components/primitives/Skeleton'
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
import { useUoaBillingCapability } from '../../facades/billing/hooks'
import { useUoaOrganisationBilling } from '../../facades/billing/organisation'
import { useOrganizationAdministration } from '../../facades/organization/hooks'
import { useTeams } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../navigation/useOpenRoute'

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
  const { t: billingText } = useTranslation('billing')
  const open = useOpenRoute()
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const administration = useOrganizationAdministration()
  const isAdmin = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const allowed = isAdmin || administration === 'allowed'
  const overview = useAdminOverview(allowed)
  const teams = useTeams()
  const billing = useUoaBillingCapability()
  const credits = useUoaOrganisationBilling()

  const teamName = (teamId: string) => teams.data?.find((team) => team.id === teamId)?.name
    ?? t('overview.teamPlaceholder')
  const credit = billing.isSuccess && billing.data.canManageBilling && credits.isSuccess
    ? creditsRow(credits.data?.sections.attention) : null
  const rows: OverviewRow[] = [
    ...(overview.data?.items ?? []).map((item) => overviewRow(item, teamName)),
    ...(credit ? [credit] : []),
  ]
  const unchecked = uncheckedCopy(overview.data?.unavailable ?? [])
  const attention = credits.data?.sections.attention
  const canReadBilling = billing.isSuccess && billing.data.canManageBilling
  const billingPending = me?.auth.providerType === 'uoa'
    && (billing.isPending || (canReadBilling && credits.isPending))
  const billingUnchecked = me?.auth.providerType === 'uoa' && (billing.isError
    || (canReadBilling && !credits.isPending && (credits.isError || attention?.state !== 'confirmed')))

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
              {billingUnchecked && <Notice tone="warning">
                <p>{attention && attention.state !== 'confirmed' ? attention.message
                  : billingText('overview.attentionUnavailable')}</p>
                <button className="mt-2 min-h-11 text-[color:var(--lnk)] hover:underline" type="button"
                  onClick={() => { void open('/admin/billing') }}>{billingText('page.creditsAndBillingTitle')}</button>
              </Notice>}
              {billingPending && <Skeleton label={t('overview.loading')} variant="list" />}
              {rows.length === 0 && !billingPending && !billingUnchecked ? (
                <EmptyState title={t('overview.emptyTitle')}>
                  {t('overview.emptyDetail')}
                </EmptyState>
              ) : rows.length > 0 ? (
                <OverviewList rows={rows} />
              ) : null}
            </div>
          )}
        </QueryState>
      )}
    </SettingsPanel>
  )
}
