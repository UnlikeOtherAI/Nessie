import { isAdminRole } from '@nessie/schemas'
import { type PrismaClient } from '@prisma/client'
import {
  type AuthorizedActionContext,
  type McpServerLifecycleState,
  type McpServerScopeType,
} from '@nessie/schemas'

import {
  getAccessibleCatalogEntry,
  isAdminUser,
  isSuperAdminUser,
} from './mcp-catalog.js'
import { findApplicableLock } from './mcp-catalog-endpoint-lock.js'
import {
  McpSecurityError,
  assertUserAuthoredMcpTransportSafe,
} from './mcp-security.js'
import {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
import {
  assertCatalogLifecycleIsUserManaged,
  isManagedIntegrationCatalogEntry,
} from './managed-products.js'
import { isOperatorEnvSecretRef } from './secret-resolver.js'
import { freshTeamAuthority } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

export {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
export {
  probeConnection,
  resolveInstanceTransport,
} from './mcp-instance-probe.js'
export type {
  ManagerFactory,
  McpProbeResult,
} from './mcp-instance-probe.js'
export {
  descriptorDiffersFromEntry,
} from './mcp-tool-registry-projection.js'
export {
  healthcheckInstance,
  refreshInstance,
  testInstance,
} from './mcp-instance-testing.js'
export type {
  HealthcheckResult,
  ProbeOptions,
} from './mcp-instance-testing.js'

/**
 * MCP server instance service.
 *
 * Spec: `docs/external-tool-integration.md` §2 (Installation Flow) + plan §6.
 *
 * One `McpServerInstance` row per `catalogEntryId × (scopeType, scopeId)`.
 * After install the row sits in `pending_setup` until a successful probe
 * (`testInstance`) runs `tools/list` and projects discovered tools into the
 * `ToolRegistryEntry` table at `status: 'pending_review'` (plan D9).
 */

export type McpInstanceRow = {
  id: string
  catalogEntryId: string
  organizationId: string
  teamId: string | null
  scopeType: McpServerScopeType
  scopeId: string
  credentialRef: string | null
  transportConfig: unknown
  discoveredTools: unknown
  lifecycleState: McpServerLifecycleState
  healthLastCheckedAt: Date | null
  healthFailureCount: number
  lastError: string | null
  installedBy: string
  createdAt: Date
  updatedAt: Date
}

export type CreateInstanceInput = {
  catalogEntryId: string
  scopeType: McpServerScopeType
  scopeId: string
  credentialRef?: string | null
  /** First-party provisioning only; user/API install surfaces must omit it. */
  managedProvision?: boolean
  transportConfig?: Record<string, unknown>
  /**
   * Project this connection's tools default-OFF, needing an explicit per-agent
   * grant. Set by the App Store connect flow, because installing an app and
   * letting an agent use it are two decisions.
   *
   * Like `managedProvision`, this is a SERVER-CHOSEN fact: the public instance
   * routes must never let a caller supply it. Accepting it from a request body
   * would let a member stamp somebody else's connector and take tools away from
   * agents already using them.
   */
  requiresExplicitToolGrant?: boolean
}

const toRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object'
  && error !== null
  && 'code' in error
  && (error as { code?: unknown }).code === 'P2002'

const mapSecurityError = (error: unknown): never => {
  if (error instanceof McpSecurityError) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      error.message,
    )
  }
  throw error
}

export const listInstances = async (
  prisma: PrismaClient,
  organizationId: string,
  filters: { scopeType?: McpServerScopeType; scopeId?: string } = {},
): Promise<McpInstanceRow[]> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId) throw new TeamScopeError()
  const instances = await prisma.mcpServerInstance.findMany({
    where: {
      organizationId, teamId: authority.scope.teamId,
      OR: [{ scopeType: { not: 'user' } }, ...(authority.scope.principalKind === 'user'
        ? [{ scopeType: 'user' as const, scopeId: authority.scope.principalId }] : [])],
      ...(filters.scopeType ? { scopeType: filters.scopeType } : {}),
      ...(filters.scopeId ? { scopeId: filters.scopeId } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })
  await freshTeamAuthority()
  return instances
}

export const getInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
): Promise<McpInstanceRow | null> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId) throw new TeamScopeError()
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id, organizationId, teamId: authority.scope.teamId,
      OR: [{ scopeType: { not: 'user' } }, ...(authority.scope.principalKind === 'user'
        ? [{ scopeType: 'user' as const, scopeId: authority.scope.principalId }] : [])] },
  })
  await freshTeamAuthority()
  return instance
}

/**
 * A user's connector access in the original admitted team: their live role
 * plus the product channel/project ids they belong to. Shared by the API's instance
 * visibility rules and the worker's personal-assistant connector tools so
 * "which connectors can this user see / manage" has exactly one definition.
 */
export type McpUserAccess = {
  role: 'owner' | 'admin' | 'member' | 'viewer' | null
  teamIds: string[]
  channelIds: string[]
  projectIds: string[]
}

export const resolveMcpUserAccess = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<McpUserAccess> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== userId) throw new TeamScopeError()
  // Each worker delegate renews the same receipt's admission. Keep those
  // renewals ordered before consuming the corresponding scoped query.
  const channels = await prisma.channelMember.findMany({
    where: { userId, channel: { organizationId, teamId: authority.scope.teamId } },
    select: { channelId: true },
  })
  const projects = await prisma.projectMember.findMany({
    where: { userId, project: { organizationId, teamId: authority.scope.teamId } },
    select: { projectId: true },
  })
  const current = await freshTeamAuthority()
  const originalRole = current.organizationRole
  const role = originalRole === 'owner' || originalRole === 'admin' || originalRole === 'member'
    || originalRole === 'viewer' ? originalRole : null
  return {
    role,
    teamIds: [authority.scope.teamId],
    channelIds: channels.map((c) => c.channelId),
    projectIds: projects.map((p) => p.projectId),
  }
}

/**
 * Owners and admins manage shared scopes. Every personal install requires
 * its own original person; organisation management never grants that access.
 */
export const canManageInstanceScope = (
  access: Pick<McpUserAccess, 'role'>,
  userId: string,
  scopeType: McpServerScopeType | string,
  scopeId: string,
): boolean => {
  if (
    isAdminRole(access.role)
    && ['organization', 'project', 'team', 'channel'].includes(scopeType)
  ) {
    return true
  }
  return scopeType === 'user' && scopeId === userId
}

/**
 * Instances whose tools a user can potentially reach: their own user-scope
 * installs plus every shared-scope install (org-/system-wide, and the
 * team/channel/project scopes they are a member of).
 */
export const listInstancesVisibleToUser = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  access?: McpUserAccess,
): Promise<McpInstanceRow[]> => {
  // Supplied presentation caches are not identity authority.
  void access
  const resolved = await resolveMcpUserAccess(prisma, organizationId, userId)
  const authority = await freshTeamAuthority()
  const instances = await prisma.mcpServerInstance.findMany({
    where: {
      organizationId, teamId: authority.scope.teamId,
      OR: [
        { scopeType: 'user', scopeId: userId },
        { scopeType: 'organization' },
        { scopeType: 'system' },
        { scopeType: 'team', scopeId: { in: resolved.teamIds } },
        { scopeType: 'channel', scopeId: { in: resolved.channelIds } },
        { scopeType: 'project', scopeId: { in: resolved.projectIds } },
      ],
    },
    orderBy: [{ createdAt: 'desc' }],
  })
  await freshTeamAuthority()
  return instances
}

/**
 * Reject installs whose scopeId does not point at the matching entity inside
 * this organisation — a typo'd or foreign uuid would otherwise mint a scope
 * key nothing can ever match (or, worse, collide with another org's ids).
 */
const assertScopeIdInOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
  scopeType: McpServerScopeType,
  scopeId: string,
): Promise<void> => {
  const fail = (): never => {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.SCOPE_INVALID,
      `scopeId ${scopeId} does not exist in this organization for scopeType ${scopeType}`,
    )
  }
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== organizationId || authority.scope.principalKind !== 'user') fail()
  switch (scopeType) {
    case 'system':
      return
    case 'organization':
      if (scopeId !== organizationId) fail()
      return
    case 'project': {
      const row = await prisma.project.findFirst({
        where: { id: scopeId, organizationId, teamId: authority.scope.teamId, deletedAt: null },
        select: { id: true },
      })
      if (!row) fail()
      return
    }
    case 'team': {
      if (scopeId !== authority.scope.teamId) fail()
      return
    }
    case 'channel': {
      const row = await prisma.channel.findFirst({
        where: { id: scopeId, organizationId, teamId: authority.scope.teamId, deletedAt: null },
        select: { id: true },
      })
      if (!row) fail()
      return
    }
    case 'user': {
      if (scopeId !== authority.scope.principalId) fail()
      return
    }
    default: {
      const _never: never = scopeType
      void _never
    }
  }
}

export const createInstance = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: CreateInstanceInput,
): Promise<McpInstanceRow> => {
  const organizationId = actorContext.tenant.organizationId
  const authority = await freshTeamAuthority()
  if (actorContext.actor.actorType !== 'user' || authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== actorContext.actor.actorId
    || authority.scope.organizationId !== organizationId) throw new TeamScopeError()
  const access = await resolveMcpUserAccess(prisma, organizationId, actorContext.actor.actorId)
  const permitted = input.scopeType === 'system'
    ? await isSuperAdminUser(prisma, actorContext)
    : canManageInstanceScope(access, actorContext.actor.actorId, input.scopeType, input.scopeId)
  if (!permitted) throw new TeamScopeError('This connector scope is outside the original person’s authority.')
  const catalogEntry = await getAccessibleCatalogEntry(
    prisma,
    actorContext,
    input.catalogEntryId,
  )
  if (!catalogEntry) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.CATALOG_ENTRY_NOT_FOUND,
      `Catalog entry ${input.catalogEntryId} not found in this scope`,
    )
  }
  if (catalogEntry.visibility === 'private' && input.scopeType !== 'user') {
    throw new TeamScopeError('Publish this connector before installing it into a shared Team scope.')
  }
  if (
    !input.managedProvision
    && await isManagedIntegrationCatalogEntry(prisma, input.catalogEntryId)
  ) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.MANAGED_BY_INTEGRATION,
      'This first-party connector is provisioned by its product and uses Nessie SSO.',
    )
  }
  if (
    input.credentialRef
    && (
      !input.managedProvision
      || !isOperatorEnvSecretRef(input.credentialRef)
    )
  ) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.CREDENTIAL_REF_FORBIDDEN,
      'Connector credentials must be stored through the encrypted secret endpoint.',
    )
  }

  // Admin lock: members cannot install a locked connector (or the same
  // endpoint re-registered under another name) — locked for this organisation
  // by the entry's flag or by the organisation's own row. Owners/admins are
  // exempt. The role check is DB-authoritative because worker-derived actor
  // contexts (the personal assistant) may carry no JWT roles.
  const lock = await findApplicableLock(prisma, organizationId, catalogEntry)
  if (lock) {
    const isAdmin =
      await isAdminUser(prisma, organizationId, actorContext.actor.actorId)
    if (!isAdmin) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.LOCKED,
        lock.scope === 'instance'
          ? `"${lock.label}" is locked for every organisation on this Nessie and cannot be installed`
          : `"${lock.label}" is locked by your organisation's admins and cannot be installed`,
      )
    }
  }

  await assertScopeIdInOrganization(prisma, organizationId, input.scopeType, input.scopeId)

  try {
    await assertUserAuthoredMcpTransportSafe(catalogEntry.defaultTransportConfig)
    await assertUserAuthoredMcpTransportSafe(input.transportConfig)
  } catch (error) {
    mapSecurityError(error)
  }

  try {
    const currentPermission = input.scopeType === 'system'
      ? await isSuperAdminUser(prisma, actorContext)
      : input.scopeType === 'user' ? input.scopeId === authority.scope.principalId
        : await isAdminUser(prisma, organizationId, actorContext.actor.actorId)
    if (!currentPermission) throw new TeamScopeError('The original connector management permission changed.')
    await freshTeamAuthority()
    const created = await prisma.mcpServerInstance.create({
      data: {
        catalogEntryId: input.catalogEntryId,
        organizationId, teamId: authority.scope.teamId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        credentialRef: input.credentialRef ?? null,
        transportConfig: toRecord(input.transportConfig) as object,
        discoveredTools: [] as object,
        lifecycleState: 'pending_setup',
        healthFailureCount: 0,
        requiresExplicitToolGrant: input.requiresExplicitToolGrant ?? false,
        installedBy: actorContext.actor.actorId,
      },
    })
    await freshTeamAuthority()
    return created
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.DUPLICATE_SCOPE,
        'An MCP server is already installed for this catalog entry at this scope',
      )
    }
    throw error
  }
}

export const deleteInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
): Promise<boolean> => {
  const existing = await getInstance(prisma, organizationId, id)
  if (!existing) return false
  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user') throw new TeamScopeError()
  const access = await resolveMcpUserAccess(prisma, organizationId, authority.scope.principalId)
  if (!canManageInstanceScope(access, authority.scope.principalId, existing.scopeType, existing.scopeId)) {
    throw new TeamScopeError('This connector belongs to another person or management scope.')
  }
  await assertCatalogLifecycleIsUserManaged(prisma, existing.catalogEntryId)
  const currentPermission = existing.scopeType === 'user' ? existing.scopeId === authority.scope.principalId
    : await isAdminUser(prisma, organizationId, authority.scope.principalId)
  if (!currentPermission) throw new TeamScopeError('The original connector management permission changed.')
  await freshTeamAuthority()
  await prisma.mcpServerInstance.delete({ where: { id } })
  await freshTeamAuthority()
  return true
}
