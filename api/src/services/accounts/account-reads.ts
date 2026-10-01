import type { PrismaClient } from '@prisma/client'
import type { AccountKind, AccountListScope, AccountRecord } from '@nessie/schemas'

import {
  readAiPlanAccounts,
  readAppAccounts,
  readBrowserAccounts,
  readCommsAccounts,
  readMailboxAccounts,
  readTicketsAccounts,
  resolveOriginalAccountViewer,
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
 * The address may narrow the original admitted Team. Another Team requires
 * an explicit switch and independently admitted source; inherited org policy
 * does not expose its connection content.
 */
export const listAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  scope: AccountListScope,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
  if (scope.kind !== 'me' && !current.isManager) return []
  if (scope.kind === 'team') {
    if (scope.teamId !== current.teamId) return []
    const [mailboxes, browsers] = await Promise.all([
      readMailboxAccounts(prisma, viewer, { teamId: scope.teamId, ownerUserId: null }),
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
 * Shared accounts in the original Team are the same rows that Company
 * connections lists. Inherited organisation policy does not widen this count.
 */
export const listCompanyAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
  if (!current.isManager) return []
  const [mailboxes, browsers] = await Promise.all([
    readMailboxAccounts(prisma, viewer, { ownerUserId: null }),
    readBrowserAccounts(prisma, viewer, { scope: { in: ['team', 'organization'] } }),
  ])
  return [...mailboxes, ...browsers]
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
  viewer = await resolveOriginalAccountViewer(viewer)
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
    case 'mailbox': {
      return only(await readMailboxAccounts(prisma, viewer, {
        OR: [{ ownerUserId: viewer.userId }, { ownerUserId: null }],
        id: target.id,
      }))
    }
    case 'browser':
      return only(await readBrowserAccounts(prisma, viewer, {
        OR: [
          { scope: 'user', userId: viewer.userId },
          ...(viewer.isManager ? [{ scope: { not: 'user' as const } }] : []),
        ],
        id: target.id,
      }))
  }
}
