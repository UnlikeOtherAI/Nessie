import {
  creditsRow,
  overviewRow,
  uncheckedCopy,
  type OverviewRow,
} from './overview-rows'
import { useOverviewCopy } from './useOverviewCopy'
import { useAdminOverview } from '../../../facades/admin-overview/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { useUoaOrganisationBilling } from '../../../facades/billing/organisation'
import { useOrganizationAdministration } from '../../../facades/organization/hooks'
import { useTeams } from '../../../facades/projects/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTranslation } from 'react-i18next'

export const useOverview = () => {
  const { text, t } = useOverviewCopy()
  const { t: billingText } = useTranslation('billing')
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

  return {
    text, t, billingText, allowed, administration, overview, unchecked, billingUnchecked,
    attention, billingPending, rows,
  }
}
