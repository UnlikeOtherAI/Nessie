import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import {
  DEEP_CRM_PRODUCT_SLUG,
  type AdminOverviewItem,
  type AdminOverviewResponse,
  type AdminOverviewUncheckable,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import {
  automaticAccessNeedingReauthorization,
  companyAccountsNeedingAttention,
  organisationModelsDisabledInUse,
  stoppedSchedules,
  teamModelsDisabledInUse,
  workWaitingForComputers,
} from './admin-overview-counts.js'
import { listOrganizationTriggers } from './trigger-crud.js'
import {
  listOrganisationMemberInvitations,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaOrgRosterSubjectAssertion,
  type UoaRosterDeps,
} from './uoa-org-roster.js'

/**
 * Admin › Overview's read (`GET /api/v1/billing-platform/admin/overview`): only what needs a
 * decision, each item under the gate of the page it opens, so an item is never
 * shown to somebody that page would refuse:
 *
 * - invitations not yet accepted, and automatic team access rules to
 *   re-authorise — the sign-in provider's administration standing, as People;
 * - schedules that stopped, and work waiting for an offline computer with
 *   standing access — the owner, as the trigger list;
 * - accounts the company holds that need attention, per team and the
 *   organisation's own — an owner or admin, as Company connections;
 * - models turned off but still in use — the organisation's for its owner, a
 *   team's for any owner or admin, as AI models at each scope;
 * - teams whose DeepCRM tool list stopped refreshing because its sync identity
 *   no longer verifies — an owner or admin, who may press Sync as me on the
 *   DeepCRM app page it opens.
 */

export type AdminOverviewViewer = {
  /** The provider's live answer on a bound organisation; the local owner or admin role otherwise. */
  administration: 'allowed' | 'forbidden' | 'unavailable'
  automaticMembershipEnabled: boolean
  bound: boolean
  /** Owner or admin by the request's own role. */
  isAdmin: boolean
  isOrganizationAdmin: boolean
  organizationId: string
  /** The selected team, inside which company accounts name their agents. */
  teamId: string | null
  userId: string
  readTeamName?: (teamId: string) => Promise<string>
}

export type PendingInvitations = { awaitingApproval: number; capped: boolean; count: number }

// The provider's feed is paged; ten pages is a thousand invitations, far past
// the point where the exact number changes what anybody decides.
const MAX_INVITATION_PAGES = 10
const INVITATION_PAGE_SIZE = 100

/** Every invitation still waiting to be accepted, read from the provider's actionable feed. */
export const readPendingInvitations = async (
  externalOrgId: string,
  identity: UoaSessionIdentity | undefined,
  rosterDeps: UoaRosterDeps,
): Promise<PendingInvitations> => {
  const deps = await withUoaOrgRosterSubjectAssertion(externalOrgId, identity, rosterDeps)
  let count = 0
  let awaitingApproval = 0
  let cursor: string | undefined
  for (let page = 0; page < MAX_INVITATION_PAGES; page += 1) {
    const result = await listOrganisationMemberInvitations(
      externalOrgId,
      { limit: INVITATION_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
      deps,
    )
    for (const invitation of result.items) {
      if ((invitation.status ?? 'pending') !== 'pending') continue
      count += 1
      if (invitation.approvalStatus === 'pending') awaitingApproval += 1
    }
    if (!result.meta.hasMore || !result.meta.nextCursor) return { awaitingApproval, capped: false, count }
    cursor = result.meta.nextCursor
  }
  return { awaitingApproval, capped: true, count }
}

/**
 * Teams whose DeepCRM sync is `needs_reauthorization`: their agents keep the
 * tools they have, but DeepCRM's changes stop arriving until a person presses
 * Sync as me (capability-health-alerts.md). One names its team.
 */
export const deepCrmSyncNeedingReauthorization = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<Extract<AdminOverviewItem, { kind: 'deep_crm_sync_needs_reauthorization' }> | null> => {
  const teams = await prisma.productTeamEnablement.findMany({
    where: {
      organizationId,
      productSlug: DEEP_CRM_PRODUCT_SLUG,
      enabled: true,
      metadata: { path: ['sync', 'health'], equals: 'needs_reauthorization' },
    },
    select: { teamId: true },
  })
  const [only] = teams
  if (!only) return null
  return {
    count: teams.length,
    kind: 'deep_crm_sync_needs_reauthorization',
    ...(teams.length === 1 ? { teamId: only.teamId } : {}),
  }
}

/** A provider answer that did not arrive is "could not be checked", never "nothing". */
const isProviderMiss = (error: unknown): boolean =>
  error instanceof UoaRosterUnavailableError
  || error instanceof UoaRosterRejectedError
  || error instanceof UoaRosterIdentityError

export const readAdminOverview = async (
  prisma: PrismaClient,
  viewer: AdminOverviewViewer,
  readInvitations: (() => Promise<PendingInvitations>) | null,
): Promise<AdminOverviewResponse> => {
  const { organizationId } = viewer
  const teamId = viewer.teamId ?? NO_SELECTED_TEAM_ID
  const administers = viewer.administration === 'allowed'

  const [
    invitationsResult,
    triggerItems,
    automaticAccessResult,
    companyAccountItems,
    organisationModelItem,
    teamModelItems,
    deepCrmItem,
  ] = await Promise.all([
    viewer.bound && readInvitations
      ? viewer.administration === 'unavailable'
        ? Promise.resolve({ unavailable: 'invitations' as const, item: null })
        : administers
          ? readInvitations()
              .then((invitations) => ({
                unavailable: null,
                item: invitations.count > 0 ? ({ ...invitations, kind: 'invitations_waiting' as const }) : null,
              }))
              .catch((error) => {
                if (!isProviderMiss(error)) throw error
                return { unavailable: 'invitations' as const, item: null }
              })
          : Promise.resolve({ unavailable: null, item: null })
      : Promise.resolve({ unavailable: null, item: null }),
    viewer.isOrganizationAdmin
      ? (async (): Promise<AdminOverviewItem[]> => {
          const triggers = await listOrganizationTriggers(prisma, organizationId, viewer.userId, teamId)
          const stopped = stoppedSchedules(triggers)
          const waiting = await workWaitingForComputers(prisma, organizationId, triggers)
          return [...(stopped ? [stopped] : []), ...waiting]
        })()
      : Promise.resolve<AdminOverviewItem[]>([]),
    viewer.bound && viewer.automaticMembershipEnabled
      ? viewer.administration === 'unavailable'
        ? Promise.resolve({ unavailable: 'automatic_access' as const, item: null })
        : administers
          ? automaticAccessNeedingReauthorization(prisma, organizationId).then((item) => ({ unavailable: null, item }))
          : Promise.resolve({ unavailable: null, item: null })
      : Promise.resolve({ unavailable: null, item: null }),
    viewer.isAdmin
      ? companyAccountsNeedingAttention(prisma, {
          isManager: viewer.isAdmin,
          teamId,
          isOrganizationAdmin: viewer.isOrganizationAdmin,
          organizationId,
          userId: viewer.userId,
          readTeamName: viewer.readTeamName,
        })
      : Promise.resolve<AdminOverviewItem[]>([]),
    viewer.isAdmin && viewer.isOrganizationAdmin
      ? organisationModelsDisabledInUse(prisma, organizationId, teamId)
      : Promise.resolve(null),
    viewer.isAdmin
      ? teamModelsDisabledInUse(prisma, organizationId, teamId)
      : Promise.resolve<AdminOverviewItem[]>([]),
    viewer.isAdmin
      ? deepCrmSyncNeedingReauthorization(prisma, organizationId)
      : Promise.resolve(null),
  ])

  const items: AdminOverviewItem[] = [
    ...(invitationsResult.item ? [invitationsResult.item] : []),
    ...triggerItems,
    ...(automaticAccessResult.item ? [automaticAccessResult.item] : []),
    ...companyAccountItems,
    ...(organisationModelItem ? [organisationModelItem] : []),
    ...teamModelItems,
    ...(deepCrmItem ? [deepCrmItem] : []),
  ]
  const unavailable: AdminOverviewUncheckable[] = [
    ...(invitationsResult.unavailable ? [invitationsResult.unavailable] : []),
    ...(automaticAccessResult.unavailable ? [automaticAccessResult.unavailable] : []),
  ]

  return { items, unavailable }
}
