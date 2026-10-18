import type { PrismaClient } from '@prisma/client'
import type { AccountKind, AccountListScope, AccountRecord } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { UoaRosterUnavailableError } from '@nessie/team-admin'

import {
  readAiPlanAccounts,
  readAppAccounts,
  readBrowserAccounts,
  readCommsAccounts,
  readMailboxAccounts,
  readTicketsAccounts,
  type AccountViewer,
} from './account-sources.js'

/**
 * Whose accounts a list reads (plan §10.1):
 *
 * - `me` — the viewer's own: Google, Microsoft and Slack accounts, personal
 *   mailboxes, ticket tool accounts, AI plans, a personal cloud browser
 *   account and personal app connections;
 * - `team:<id>` — that team's shared mailboxes and cloud browser account;
 * - `organisation` — the company's cloud browser account.
 *
 * A team scope is only ever the selected team (the route refuses another).
 * The route decides who may read a team or the organisation; this only reads.
 */
export const listAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  scope: AccountListScope,
): Promise<AccountRecord[]> => {
  if (scope.kind === 'team') {
    const [mailboxes, browsers] = await Promise.all([
      readMailboxAccounts(prisma, viewer, { teamId: scope.teamId }),
      readBrowserAccounts(prisma, viewer, { scope: 'team', teamId: scope.teamId }),
    ])
    return [...mailboxes, ...browsers]
  }
  if (scope.kind === 'organisation') {
    return readBrowserAccounts(prisma, viewer, { scope: 'organization' })
  }
  const groups = await Promise.all([
    readCommsAccounts(prisma, viewer),
    readMailboxAccounts(prisma, viewer, { ownerUserId: viewer.userId }),
    readTicketsAccounts(prisma, viewer),
    readAiPlanAccounts(prisma, viewer),
    readBrowserAccounts(prisma, viewer, { scope: 'user', userId: viewer.userId }),
    readAppAccounts(prisma, viewer),
  ])
  return groups.flat()
}

/**
 * Every account the company holds rather than a person, in one pass: the rows
 * `listAccounts` returns for the selected team's `team:<id>` scope and for
 * `organisation` together — that team's shared mailboxes and cloud browser
 * account, and the company's own cloud browser account. Another team's are
 * never counted here (docs/standards/team-model.md). Admin › Overview counts
 * these, so the number it shows is the number Company connections lists. The
 * caller decides who may read them (Company connections' own gate, an owner
 * or admin); this only reads.
 */
export const listCompanyAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
): Promise<AccountRecord[]> => {
  const [mailboxes, browsers] = await Promise.all([
    readMailboxAccounts(prisma, viewer, { teamId: viewer.teamId }),
    readBrowserAccounts(prisma, viewer, {
      OR: [{ scope: 'team', teamId: viewer.teamId }, { scope: 'organization' }],
    }),
  ])
  return [...mailboxes, ...browsers]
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
      return only(await readBrowserAccounts(prisma, viewer, {
        OR: [
          { scope: 'user', userId: viewer.userId },
          ...(viewer.isManager
            ? [{ scope: 'team' as const, teamId: viewer.teamId }, { scope: 'organization' as const }]
            : []),
        ],
        id: target.id,
      }))
  }
}
