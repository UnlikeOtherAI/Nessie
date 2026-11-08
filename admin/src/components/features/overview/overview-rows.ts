import type { AdminOverviewItem, AdminOverviewUncheckable } from '@nessie/schemas'
import type { BillingOrganisationOverviewV1 } from '@unlikeotherai/billing-statement-protocol'

import { teamScopedPath } from '../../../lib/admin-scope'

export type OverviewTone = 'attention' | 'stopped'

export type OverviewCopy = {
  key: string
  values?: Record<string, string | number>
} | { text: string }

export type OverviewRow = {
  detail: OverviewCopy
  href: string
  id: string
  title: OverviewCopy
  tone: OverviewTone
}

const copy = (key: string, values?: Record<string, string | number>): OverviewCopy => ({
  key,
  ...(values ? { values } : {}),
})

/** A team's name, or "A team" when the list of teams has not said. */
export type TeamNames = (teamId: string) => string

export const overviewRow = (item: AdminOverviewItem, teamName: TeamNames): OverviewRow => {
  switch (item.kind) {
    case 'invitations_waiting':
      return {
        detail: item.awaitingApproval > 0
          ? copy('overview.invitations.approvalWaiting', { count: item.awaitingApproval })
          : copy('overview.invitations.manage'),
        href: '/admin/people?scope=organisation&tab=pending',
        id: 'invitations',
        title: copy(item.capped ? 'overview.invitations.capped' : 'overview.invitations.title', {
          count: item.count,
        }),
        tone: 'attention',
      }
    case 'schedules_stopped':
      return {
        detail: copy(item.needsSignIn === 0
          ? 'overview.schedules.runAgain'
          : 'overview.schedules.signIn', { count: item.needsSignIn || item.count }),
        href: item.triggerId
          ? `/admin/automations/triggers/${encodeURIComponent(item.triggerId)}`
          : item.needsSignIn === 0 ? '/admin/automations?status=error' : '/admin/automations',
        id: 'schedules',
        title: copy('overview.schedules.title', { count: item.count }),
        tone: 'stopped',
      }
    case 'work_waiting_for_computer':
      return {
        detail: copy('overview.computer.detail'),
        href: `/admin/automations/triggers/${encodeURIComponent(item.triggerId)}#machine-access`,
        id: `waiting:${item.triggerId}`,
        title: copy('overview.computer.title', { count: item.tickets, triggerName: item.triggerName }),
        tone: 'stopped',
      }
    case 'accounts_need_attention':
      return {
        detail: copy('overview.accounts.detail', { count: item.count }),
        href: item.teamId ? teamScopedPath('/admin/connections', item.teamId) : '/admin/connections',
        id: `accounts:${item.teamId ?? 'organisation'}`,
        title: copy(item.teamId ? 'overview.accounts.teamTitle' : 'overview.accounts.companyTitle', {
          count: item.count,
          ...(item.teamId ? { teamName: teamName(item.teamId) } : {}),
        }),
        tone: 'stopped',
      }
    case 'automatic_access_needs_reauthorization':
      return {
        detail: copy('overview.automaticAccess.detail'),
        href: item.ruleId
          ? `/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=${encodeURIComponent(item.ruleId)}`
          : '/admin/people?scope=organisation&tab=automatic',
        id: 'automatic-access',
        title: copy('overview.automaticAccess.title', { count: item.count }),
        tone: 'stopped',
      }
    case 'deep_crm_sync_needs_reauthorization':
      return {
        detail: copy('overview.deepCrm.detail'),
        href: '/admin/apps/deep-crm',
        id: 'deep-crm-sync',
        title: item.teamId
          ? copy('overview.deepCrm.teamTitle', { teamName: teamName(item.teamId) })
          : copy('overview.deepCrm.title', { count: item.count }),
        tone: 'stopped',
      }
    case 'models_disabled_in_use':
      return {
        detail: copy('overview.models.detail'),
        href: item.teamId ? teamScopedPath('/admin/models', item.teamId) : '/admin/models',
        id: `models:${item.teamId ?? 'organisation'}`,
        title: copy(item.teamId ? 'overview.models.teamTitle' : 'overview.models.title', {
          agentCount: item.agents,
          count: item.agents,
          modelCount: item.models,
          ...(item.teamId ? { teamName: teamName(item.teamId) } : {}),
        }),
        tone: 'attention',
      }
  }
}

/** What could not be checked, said — so an empty list is never mistaken for "all clear". */
export const uncheckedCopy = (unavailable: readonly AdminOverviewUncheckable[]): OverviewCopy | null => {
  if (unavailable.length === 0) return null
  const key = unavailable.length > 1
    ? 'overview.unchecked.multiple'
    : unavailable[0] === 'invitations'
      ? 'overview.unchecked.invitations'
      : 'overview.unchecked.automaticAccess'
  return copy(key)
}

/** Only UOA's current organisation attention creates a financial recovery doorway. */
export const creditsRow = (
  section: BillingOrganisationOverviewV1['sections']['attention'],
): OverviewRow | null => {
  if (section?.state !== 'confirmed') return null
  if (section.data.some((item) => item.kind === 'credits_exhausted')) return {
    detail: copy('overview.credits.zeroDetail'), href: '/admin/billing', id: 'credits',
    title: copy('overview.credits.zero'), tone: 'stopped',
  }
  if (section.data.some((item) => ['payment_action_required', 'card_expired', 'auto_top_up_paused'].includes(item.kind))) {
    return { detail: copy('overview.credits.topUpDetail'), href: '/admin/billing', id: 'credits',
      title: copy('overview.credits.topUp'), tone: 'attention' }
  }
  return null
}
