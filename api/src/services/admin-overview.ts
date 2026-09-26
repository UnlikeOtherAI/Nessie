import type { PrismaClient } from '@prisma/client'
import type {
  AdminOverviewItem,
  AdminOverviewResponse,
  AdminOverviewUncheckable,
  UoaSessionIdentity,
} from '@nessie/schemas'

import {
  automaticAccessNeedingReauthorization,
  companyCloudBrowserNeedsAttention,
  organisationModelsDisabledInUse,
  signedOutSharedMailboxes,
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
 * Admin › Overview's read (`GET /api/admin/overview`): only what needs a
 * decision, each item under the gate of the page it opens, so an item is never
 * shown to somebody that page would refuse:
 *
 * - invitations not yet accepted, and automatic team access rules to
 *   re-authorise — the sign-in provider's administration standing, as People;
 * - schedules that stopped, and work waiting for an offline computer with
 *   standing access — the owner, as the trigger list;
 * - shared mailboxes signed out and the company cloud browser needing
 *   attention — an owner or admin, as Company connections;
 * - models turned off but still in use — the organisation's for its owner, a
 *   team's for any owner or admin, as AI models at each scope.
 */

export type AdminOverviewViewer = {
  /** The provider's live answer on a bound organisation; the local owner or admin role otherwise. */
  administration: 'allowed' | 'forbidden' | 'unavailable'
  automaticMembershipEnabled: boolean
  bound: boolean
  /** Owner or admin by the request's own role. */
  isAdmin: boolean
  isOwner: boolean
  organizationId: string
  userId: string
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
  const deps = withUoaOrgRosterSubjectAssertion(externalOrgId, identity, rosterDeps)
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
  const items: AdminOverviewItem[] = []
  const unavailable: AdminOverviewUncheckable[] = []
  const administers = viewer.administration === 'allowed'

  if (viewer.bound && readInvitations) {
    if (viewer.administration === 'unavailable') unavailable.push('invitations')
    else if (administers) {
      try {
        const invitations = await readInvitations()
        if (invitations.count > 0) items.push({ ...invitations, kind: 'invitations_waiting' })
      } catch (error) {
        if (!isProviderMiss(error)) throw error
        unavailable.push('invitations')
      }
    }
  }

  if (viewer.isOwner) {
    const triggers = await listOrganizationTriggers(prisma, organizationId, viewer.userId)
    const stopped = stoppedSchedules(triggers)
    if (stopped) items.push(stopped)
    items.push(...await workWaitingForComputers(prisma, organizationId, triggers))
  }

  if (viewer.bound && viewer.automaticMembershipEnabled) {
    if (viewer.administration === 'unavailable') unavailable.push('automatic_access')
    else if (administers) {
      const rules = await automaticAccessNeedingReauthorization(prisma, organizationId)
      if (rules) items.push(rules)
    }
  }

  if (viewer.isAdmin) {
    items.push(...await signedOutSharedMailboxes(prisma, organizationId))
    const browser = await companyCloudBrowserNeedsAttention(prisma, organizationId)
    if (browser) items.push(browser)
    if (viewer.isOwner) {
      const organisationModels = await organisationModelsDisabledInUse(prisma, organizationId)
      if (organisationModels) items.push(organisationModels)
    }
    items.push(...await teamModelsDisabledInUse(prisma, organizationId))
  }

  return { items, unavailable }
}
