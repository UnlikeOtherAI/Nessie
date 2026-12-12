import type { PrismaClient } from '@prisma/client'
import type { AccountKind, AccountListScope, AccountRecord } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { UoaRosterUnavailableError } from '@nessie/team-admin'

import {
  readAiPlanAccounts,
  readAppAccounts,
  readCommsAccounts,
  readMailboxAccounts,
  readTicketsAccounts,
  type AccountViewer,
} from './account-sources.js'

/** Personal accounts and the selected team's mailboxes; provider credentials are instance infrastructure. */
export const listAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  scope: AccountListScope,
): Promise<AccountRecord[]> => {
  if (scope.kind === 'team') return readMailboxAccounts(prisma, viewer, { teamId: scope.teamId })
  if (scope.kind === 'organisation') return []
  const groups = await Promise.all([
    readCommsAccounts(prisma, viewer),
    readMailboxAccounts(prisma, viewer, { ownerUserId: viewer.userId }),
    readTicketsAccounts(prisma, viewer),
    readAiPlanAccounts(prisma, viewer),
    readAppAccounts(prisma, viewer),
  ])
  return groups.flat()
}

/** The selected team's shared accounts, also counted on Company connections. */
export const listCompanyAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
): Promise<AccountRecord[]> => {
  return readMailboxAccounts(prisma, viewer, { teamId: viewer.teamId })
}

/**
 * The teams whose shared accounts the viewer reads: the selected team, for an
 * owner or admin (who manage it) or a member of it (as
 * `listMailboxConnectionsForUser` has it). Never another team's, whatever
 * else the person belongs to.
 */
export const viewerTeamIds = async (prisma: PrismaClient, viewer: AccountViewer): Promise<string[]> => {
  const organization = await prisma.organization.findUnique({ where: { id: viewer.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return []
  if (organization.externalOrgId) {
    if (!viewer.actorContext) throw new UoaRosterUnavailableError('The original request admission is unavailable.')
    const decision = await consumeActorHumanAuthority(prisma, viewer.actorContext)
    if (decision.status === 'unavailable' || decision.status === 'expired') {
      throw new UoaRosterUnavailableError('The original request admission needs to be refreshed.')
    }
    return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      && decision.entitlements.teamIds.includes(viewer.teamId) ? [viewer.teamId] : []
  }
  if (viewer.isManager) return [viewer.teamId]
  const membership = await prisma.teamMember.findFirst({
    select: { teamId: true },
    where: {
      teamId: viewer.teamId,
      team: { project: { organizationId: viewer.organizationId } },
      userId: viewer.userId,
    },
  })
  return membership ? [membership.teamId] : []
}

/**
 * One account, or null when the viewer may not see it — a refusal the route
 * answers exactly as it answers an id that does not exist, so a guessed id
 * learns nothing about somebody else's accounts.
 */
export const loadAccount = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  target: { id: string; kind: AccountKind },
): Promise<AccountRecord | null> => {
  const only = (rows: AccountRecord[]): AccountRecord | null => rows[0] ?? null
  switch (target.kind) {
    case 'comms':
      return only(await readCommsAccounts(prisma, viewer, target.id))
    case 'tickets':
      return only(await readTicketsAccounts(prisma, viewer, target.id))
    case 'ai-plan':
      return only(await readAiPlanAccounts(prisma, viewer, target.id))
    case 'app':
      return only(await readAppAccounts(prisma, viewer, target.id))
    case 'mailbox':
      return only(await readMailboxAccounts(prisma, viewer, {
        OR: [{ ownerUserId: viewer.userId }, { teamId: { in: await viewerTeamIds(prisma, viewer) } }],
        id: target.id,
      }))
    case 'browser':
      return null
  }
}
