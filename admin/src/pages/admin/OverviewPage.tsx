import { OverviewList } from '../../components/features/overview/OverviewList'
import {
  creditsRow,
  overviewRow,
  uncheckedSentence,
  type OverviewRow,
} from '../../components/features/overview/overview-rows'
import { Notice } from '../../components/primitives/Notice'
import { EmptyState } from '../../components/shared/EmptyState'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useAdminOverview } from '../../facades/admin-overview/hooks'
import { useIsOwner } from '../../facades/auth/hooks'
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
  const { me } = useAuthSession()
  const isOwner = useIsOwner()
  const administration = useOrganizationAdministration()
  const isAdmin = isOwner || (me?.user.roleIds.includes('admin') ?? false)
  const allowed = isAdmin || administration === 'allowed'
  const overview = useAdminOverview(allowed)
  const teams = useTeams()
  const billing = useUoaBillingCapability()
  const credits = useUoaBillingCredits()

  const teamName = (teamId: string) => teams.data?.find((team) => team.id === teamId)?.name ?? 'A team'
  const credit = billing.data?.canManageBilling ? creditsRow(credits.data) : null
  const rows: OverviewRow[] = [
    ...(overview.data?.items ?? []).map((item) => overviewRow(item, teamName)),
    ...(credit ? [credit] : []),
  ]
  const unchecked = uncheckedSentence(overview.data?.unavailable ?? [])

  return (
    <SettingsPanel
      eyebrow="Organisation"
      subtitle="Only what needs a decision. Each row opens the page where it’s decided."
      title="Overview"
    >
      {!allowed ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {administration === undefined
            ? 'Checking your organisation access…'
            : 'Only organisation owners and admins see what needs deciding.'}
        </p>
      ) : (
        <QueryState
          errorLabel="What needs deciding couldn’t be loaded."
          loadingLabel="Checking what needs a decision…"
          query={overview}
        >
          {() => (
            <div className="grid gap-4">
              {unchecked ? <Notice tone="warning">{unchecked}</Notice> : null}
              {rows.length === 0 ? (
                <EmptyState title="Nothing needs a decision">
                  When something does — an invitation nobody accepted, a schedule that stopped, a model
                  turned off that agents still run on — it shows up here.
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
