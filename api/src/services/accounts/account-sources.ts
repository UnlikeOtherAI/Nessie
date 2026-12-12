import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { isManagedIntegrationCatalogEntry } from '@nessie/mcp-manage'
import { requireSubscriptionAdapter, subscriptionProviderDisplayName } from '@nessie/model-subscriptions'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { type AccountRecord, type AuthorizedActionContext } from '@nessie/schemas'
import { boardConnectionInSelectedTeam, listOwnedCommsConnections, UoaRosterIdentityError } from '@nessie/team-admin'

import {
  projectAiPlanAccount,
  projectAppAccount,
  projectCommsAccount,
  projectMailboxAccount,
  projectTicketsAccount,
} from './account-projection.js'

/**
 * The reads behind the accounts projection, one per store. Each takes the
 * store's own visibility rule as a `where` the caller builds from the viewer,
 * and hands its rows to the matching row builder — so the list, an account's
 * page and Check access read an account through exactly the same query.
 *
 * Nothing here selects a credential column or joins a credential table.
 */

/** Who is reading. Roles are the request's live ones (`requireActorContext`). */
export type AccountViewer = {
  isManager: boolean
  isOrganizationAdmin: boolean
  organizationId: string
  /** The selected team: the agents named beside an account are its alone. */
  teamId: string
  userId: string
  actorContext?: AuthorizedActionContext
  /** Signs live UOA reads for a session that carries an assurance credential. */
  assuranceResolver?: UoaAssuranceResolver
  readTeamName?: (teamId: string) => Promise<string>
}


const accountTeam = async (
  viewer: AccountViewer,
  team: { id: string; name: string | null; externalOrgId?: string | null; externalTeamId?: string | null } | null,
): Promise<{ id: string; name: string } | null> => {
  if (!team) return null
  if (team.id !== viewer.teamId) throw new UoaRosterIdentityError('Choose this team to read its accounts.')
  if (viewer.readTeamName) return { id: team.id, name: await viewer.readTeamName(team.id) }
  if (team.externalOrgId || team.externalTeamId || !team.name) {
    throw new UoaRosterIdentityError('The application team name reader is unavailable.')
  }
  return { id: team.id, name: team.name }
}

const stringArray = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

// ─── Google, Microsoft, Slack — always the viewer's own ─────────────────────

export const readCommsAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  // The same listing the comms routes use, so a disconnected connection (whose
  // row is kept) appears here exactly as it does there.
  const rows = await listOwnedCommsConnections(prisma, {
    organizationId: viewer.organizationId,
    teamId: viewer.teamId,
    userId: viewer.userId,
  })
  const selected = onlyId ? rows.filter((row) => row.connection.id === onlyId) : rows
  const googleIds = selected.filter((row) => row.connection.provider === 'google').map((row) => row.connection.id)
  const grants = googleIds.length ? await prisma.operationReceipt.groupBy({
    by: ['scopeId'],
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.GMAIL_MAILBOX_AGENT_ACCESS,
      scopeId: { in: googleIds },
      inputHash: viewer.userId,
    },
    _count: { _all: true },
  }) : []
  const grantCounts = new Map(grants.map((row) => [row.scopeId, row._count._all]))
  return selected
    .map(({ connection }) => projectCommsAccount({
      mailboxAgentCount: grantCounts.get(connection.id) ?? 0,
      createdAt: connection.createdAt,
      disabledCapabilities: stringArray(connection.disabledCapabilities),
      externalTenantId: connection.externalTenantId,
      externalUserId: connection.externalUserId,
      grantedScopes: stringArray(connection.grantedScopes),
      id: connection.id,
      lastSuccessfulSyncAt: connection.lastSuccessfulSyncAt,
      ownerUserId: connection.ownerUserId,
      provider: connection.provider,
      status: connection.status,
    }))
}

// ─── Another email provider — personal or a team's shared mailbox ───────────

export const readMailboxAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  where: Prisma.MailboxConnectionWhereInput,
): Promise<AccountRecord[]> => {
  const rows = await prisma.mailboxConnection.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      address: true,
      agentAccess: { select: { agentId: true } },
      createdAt: true,
      id: true,
      label: true,
      lastVerifiedAt: true,
      ownerUserId: true,
      status: true,
      team: { select: { id: true, name: true, externalOrgId: true, externalTeamId: true } },
    },
    where: { organizationId: viewer.organizationId, AND: [where, { OR: [
      { clientsOnly: false },
      { teamId: viewer.teamId, commsEndpoint: null, createdByUserId: viewer.userId },
      { teamId: viewer.teamId, commsEndpoint: { grants: { some: { userId: viewer.userId } } } },
    ] }] },
  })
  return Promise.all(rows.map(async (row) => projectMailboxAccount(
    {
      address: row.address,
      agentIds: row.agentAccess.map((access) => access.agentId),
      createdAt: row.createdAt,
      id: row.id,
      label: row.label,
      lastVerifiedAt: row.lastVerifiedAt,
      ownerUserId: row.ownerUserId,
      status: row.status,
      team: await accountTeam(viewer, row.team),
    },
    {
      // The mailbox routes' own rule (`loadManageableMailboxConnection`): the
      // person who connected a personal one, or an owner or admin for a
      // shared one — never anyone else's personal mailbox.
      canManage: row.ownerUserId === viewer.userId || (row.team !== null && viewer.isManager),
      userId: viewer.userId,
    },
  )))
}

// ─── Ticket and code tools — always the viewer's own ────────────────────────

export const readTicketsAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const rows = await prisma.boardSourceConnection.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      authMethod: true,
      createdAt: true,
      externalAccountId: true,
      externalTenantId: true,
      id: true,
      lastVerifiedAt: true,
      ownerUserId: true, organizationId: true, selectedTeamId: true, currentAuthorityEpochId: true,
      provider: true,
      status: true,
    },
    where: {
      organizationId: viewer.organizationId,
      ownerUserId: viewer.userId,
      OR: [{ selectedTeamId: viewer.teamId }, { selectedTeamId: null }],
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  const visible = []
  for (const row of rows) {
    if (await boardConnectionInSelectedTeam(prisma, row, viewer)) visible.push(projectTicketsAccount({ ...row,
      status: row.currentAuthorityEpochId ? row.status : 'needs_reauthorization' }))
  }
  return visible
}

// ─── AI plans — always the viewer's own ─────────────────────────────────────

export const readAiPlanAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const rows = await prisma.modelSubscription.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      _count: { select: { agentGrants: true } },
      accountLabel: true,
      createdAt: true,
      healthReason: true,
      id: true,
      lastUsedAt: true,
      provider: true,
      status: true,
      userId: true,
    },
    // Disconnecting a plan keeps its row and tombstones its credential; it is
    // Ordinary disconnected plans are hidden; retired Codex rows remain visible
    // so an existing selection still has a computer-connection repair doorway.
    where: {
      organizationId: viewer.organizationId,
      OR: [{ status: { not: 'disconnected' } }, { provider: 'openai_codex' }],
      userId: viewer.userId,
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  return rows.map((row) => {
    const serviceName = subscriptionProviderDisplayName(row.provider)
      ?? requireSubscriptionAdapter(row.provider).displayName
    return projectAiPlanAccount({
      accountLabel: row.accountLabel,
      createdAt: row.createdAt,
      healthReason: row.healthReason,
      id: row.id,
      lastUsedAt: row.lastUsedAt,
      pinnedAgentCount: row._count.agentGrants,
      provider: row.provider,
      serviceName,
      status: row.status,
      userId: row.userId,
    })
  })
}

// ─── A person's own app connections ─────────────────────────────────────────

export const readAppAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const rows = await prisma.mcpServerInstance.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      _count: { select: { toolRegistryEntries: { where: { enabled: true } } } },
      accountLabel: true,
      catalogEntry: { select: { displayName: true, id: true, label: true, slug: true } },
      createdAt: true,
      healthLastCheckedAt: true,
      id: true,
      lifecycleState: true,
      scopeId: true,
    },
    where: {
      organizationId: viewer.organizationId,
      scopeId: viewer.userId,
      scopeType: 'user',
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  const duplicateOrdinalById = new Map<string, number>()
  if (onlyId) {
    const [row] = rows
    if (row) {
      const siblings = await prisma.mcpServerInstance.findMany({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
        where: {
          organizationId: viewer.organizationId,
          scopeId: viewer.userId,
          scopeType: 'user',
          catalogEntryId: row.catalogEntry.id,
          accountLabel: row.accountLabel,
        },
      })
      if (siblings.length > 1) {
        const idx = siblings.findIndex((sibling) => sibling.id === row.id)
        if (idx >= 0) duplicateOrdinalById.set(row.id, idx + 1)
      }
    }
  } else {
    const groups = new Map<string, string[]>()
    for (const row of rows) {
      const key = `${row.catalogEntry.id}\0${row.accountLabel}`
      const list = groups.get(key)
      if (list) list.push(row.id)
      else groups.set(key, [row.id])
    }
    for (const ids of groups.values()) {
      if (ids.length < 2) continue
      ids.forEach((id, index) => duplicateOrdinalById.set(id, index + 1))
    }
  }
  return Promise.all(rows.map(async (row) => projectAppAccount({
    accountLabel: row.accountLabel || null,
    appName: row.catalogEntry.displayName ?? row.catalogEntry.label,
    capabilityCount: row._count.toolRegistryEntries,
    createdAt: row.createdAt,
    duplicateOrdinal: duplicateOrdinalById.get(row.id),
    healthLastCheckedAt: row.healthLastCheckedAt,
    id: row.id,
    lifecycleState: row.lifecycleState,
    managed: await isManagedIntegrationCatalogEntry(prisma, row.catalogEntry.id),
    slug: row.catalogEntry.slug,
    userId: row.scopeId,
  })))
}
