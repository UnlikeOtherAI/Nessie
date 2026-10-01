import type { Prisma, PrismaClient } from '@prisma/client'
import { isManagedIntegrationCatalogEntry } from '@nessie/mcp-manage'
import { requireSubscriptionAdapter } from '@nessie/model-subscriptions'
import { GoogleCapabilityIdSchema, isAdminRole, type AccountRecord, type GoogleCapabilityId } from '@nessie/schemas'
import { freshTeamAuthority, readCurrentTeamDescriptor } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import { listOwnedCommsConnections } from '@nessie/team-admin'

import {
  projectAiPlanAccount,
  projectAppAccount,
  projectBrowserAccount,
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
  userId: string
}

/** Caller viewer fields are comparisons; the retained original source decides management. */
export const resolveOriginalAccountViewer = async (
  viewer: AccountViewer,
): Promise<AccountViewer & { teamId: string }> => {
  const authority = await freshTeamAuthority()
  const { scope } = authority
  if (scope.principalKind !== 'user' || scope.principalId !== viewer.userId
    || scope.organizationId !== viewer.organizationId) throw new TeamScopeError()
  const management = isAdminRole(authority.organizationRole)
  return { organizationId: scope.organizationId, userId: scope.principalId, teamId: scope.teamId,
    isManager: management, isOrganizationAdmin: management }
}

const stringArray = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const capabilityIds = (value: Prisma.JsonValue): GoogleCapabilityId[] =>
  stringArray(value).filter(
    (entry): entry is GoogleCapabilityId => GoogleCapabilityIdSchema.safeParse(entry).success,
  )

// ─── Google, Microsoft, Slack — always the viewer's own ─────────────────────

export const readCommsAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  viewer = await resolveOriginalAccountViewer(viewer)
  // The same listing the comms routes use, so a disconnected connection (whose
  // row is kept) appears here exactly as it does there.
  const rows = await listOwnedCommsConnections(prisma, {
    organizationId: viewer.organizationId,
    userId: viewer.userId,
  })
  await resolveOriginalAccountViewer(viewer)
  return rows
    .filter((row) => !onlyId || row.connection.id === onlyId)
    .map(({ connection }) => projectCommsAccount({
      createdAt: connection.createdAt,
      disabledCapabilities: capabilityIds(connection.disabledCapabilities),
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
  const current = await resolveOriginalAccountViewer(viewer)
  const descriptor = await readCurrentTeamDescriptor()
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
      teamId: true,
    },
    where: { AND: [where, { organizationId: current.organizationId, teamId: current.teamId,
      OR: [{ ownerUserId: current.userId }, { ownerUserId: null }] }] },
  })
  viewer = await resolveOriginalAccountViewer(viewer)
  return rows.map((row) => projectMailboxAccount(
    {
      address: row.address,
      agentIds: row.agentAccess.map((access) => access.agentId),
      createdAt: row.createdAt,
      id: row.id,
      label: row.label,
      lastVerifiedAt: row.lastVerifiedAt,
      ownerUserId: row.ownerUserId,
      status: row.status,
      team: row.ownerUserId === null ? { id: descriptor.id, name: descriptor.name } : null,
    },
    {
      // The mailbox routes' own rule (`loadManageableMailboxConnection`): the
      // person who connected a personal one, or an owner or admin for a
      // shared one — never anyone else's personal mailbox.
      canManage: row.ownerUserId === viewer.userId || (row.ownerUserId === null && viewer.isManager),
      userId: viewer.userId,
    },
  ))
}

// ─── Ticket and code tools — always the viewer's own ────────────────────────

export const readTicketsAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
  const rows = await prisma.boardSourceConnection.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      authMethod: true,
      createdAt: true,
      externalAccountId: true,
      externalTenantId: true,
      id: true,
      lastVerifiedAt: true,
      ownerUserId: true,
      provider: true,
      status: true,
    },
    where: {
      organizationId: viewer.organizationId,
      teamId: current.teamId,
      ownerUserId: viewer.userId,
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  await resolveOriginalAccountViewer(viewer)
  return rows.map((row) => projectTicketsAccount(row))
}

// ─── AI plans — always the viewer's own ─────────────────────────────────────

export const readAiPlanAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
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
    // no longer an account, and the AI plans section never listed it.
    where: {
      organizationId: viewer.organizationId,
      teamId: current.teamId,
      status: { not: 'disconnected' },
      userId: viewer.userId,
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  await resolveOriginalAccountViewer(viewer)
  return rows.map((row) => {
    const adapter = requireSubscriptionAdapter(row.provider)
    return projectAiPlanAccount({
      accountLabel: row.accountLabel,
      createdAt: row.createdAt,
      healthReason: row.healthReason,
      id: row.id,
      lastUsedAt: row.lastUsedAt,
      pinnedAgentCount: row._count.agentGrants,
      provider: adapter.key,
      serviceName: adapter.displayName,
      status: row.status,
      userId: row.userId,
    })
  })
}

// ─── Cloud browser accounts, at every level ─────────────────────────────────

export const readBrowserAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  where: Prisma.CloudBrowserConnectionWhereInput,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
  const rows = await prisma.cloudBrowserConnection.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      createdAt: true,
      healthCheckedAt: true,
      healthReason: true,
      id: true,
      scope: true,
      status: true,
      teamId: true,
      userId: true,
    },
    where: { AND: [where, { organizationId: current.organizationId, teamId: current.teamId,
      OR: [{ scope: 'user', userId: current.userId },
        ...(current.isManager ? [{ scope: { not: 'user' as const } }] : [])] }] },
  })
  const descriptor = rows.some((row) => row.scope === 'team') ? await readCurrentTeamDescriptor() : null
  viewer = await resolveOriginalAccountViewer(viewer)
  return rows.filter((row) => row.scope === 'user' || viewer.isManager).map((row) => projectBrowserAccount(
    {
      createdAt: row.createdAt,
      healthCheckedAt: row.healthCheckedAt,
      healthReason: row.healthReason,
      id: row.id,
      scope: row.scope,
      status: row.status,
      team: row.scope === 'team' && descriptor ? { id: descriptor.id, name: descriptor.name } : null,
      userId: row.userId,
    },
    { isOrganizationAdmin: viewer.isOrganizationAdmin, userId: viewer.userId },
  ))
}

// ─── A person's own app connections ─────────────────────────────────────────

export const readAppAccounts = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  onlyId?: string,
): Promise<AccountRecord[]> => {
  const current = await resolveOriginalAccountViewer(viewer)
  const rows = await prisma.mcpServerInstance.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      _count: { select: { toolRegistryEntries: { where: { enabled: true } } } },
      catalogEntry: { select: { displayName: true, id: true, label: true, slug: true } },
      createdAt: true,
      healthLastCheckedAt: true,
      id: true,
      lifecycleState: true,
      scopeId: true,
    },
    where: {
      organizationId: viewer.organizationId,
      teamId: current.teamId,
      scopeId: viewer.userId,
      scopeType: 'user',
      ...(onlyId ? { id: onlyId } : {}),
    },
  })
  const accounts = await Promise.all(rows.map(async (row) => projectAppAccount({
    appName: row.catalogEntry.displayName ?? row.catalogEntry.label,
    capabilityCount: row._count.toolRegistryEntries,
    createdAt: row.createdAt,
    healthLastCheckedAt: row.healthLastCheckedAt,
    id: row.id,
    lifecycleState: row.lifecycleState,
    managed: await isManagedIntegrationCatalogEntry(prisma, row.catalogEntry.id),
    slug: row.catalogEntry.slug,
    userId: row.scopeId,
  })))
  await resolveOriginalAccountViewer(viewer)
  return accounts
}
