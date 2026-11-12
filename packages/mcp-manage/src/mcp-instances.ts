import { randomUUID } from 'node:crypto'
import { protectInstanceTransport } from './instance-transport-storage.js'
import type { SecretStore } from './mcp-oauth.js'
export { publicInstanceTransport, protectInstanceTransport, protectLegacyInstanceTransports,
  readInstanceTransportConfig } from './instance-transport-storage.js'
export { connectionAuth } from './connection-auth.js'
import { resolveMcpUserAccess, type McpUserAccess } from './mcp-user-access.js'
import { isAdminActor } from '@nessie/schemas'
import { mcpInstanceReachWhere } from '@nessie/db'

import { type Prisma, type PrismaClient } from '@prisma/client'
import {
  type AuthorizedActionContext,
  type McpServerLifecycleState,
  type McpServerScopeType,
} from '@nessie/schemas'

import {
  getAccessibleCatalogEntry,
} from './mcp-catalog.js'
import { findApplicableLock } from './mcp-catalog-endpoint-lock.js'
import {
  McpSecurityError,
  assertFirstPartyInstanceTransport,
  assertUserAuthoredMcpTransportSafe,
} from './mcp-security.js'
import { firstPartyProviderOf } from './first-party-providers.js'
import {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
import {
  assertCatalogLifecycleIsUserManaged,
  isManagedIntegrationCatalogEntry,
} from './managed-products.js'
import { isOperatorEnvSecretRef } from './secret-resolver.js'

export {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
export {
  probeConnection,
  resolveInstanceTransport,
  resolvePrivateInstanceTransport,
  buildStoredInstanceTransport,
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
  scopeType: McpServerScopeType
  scopeId: string
  credentialRef: string | null
  transportSecretRef?: string | null
  discoveredAuth?: unknown
  transportConfig: unknown
  catalogueRevision?: string | null
  requiresExplicitToolGrant?: boolean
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
  return prisma.mcpServerInstance.findMany({
    where: {
      organizationId,
      ...(filters.scopeType ? { scopeType: filters.scopeType } : {}),
      ...(filters.scopeId ? { scopeId: filters.scopeId } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })
}

export const getInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
): Promise<McpInstanceRow | null> => {
  return prisma.mcpServerInstance.findFirst({
    where: { id, organizationId },
  })
}

/**
 * A user's connector-relevant access in one organisation: their org role plus
 * the team/channel/project ids they belong to. Shared by the API's instance
 * visibility rules and the worker's personal-assistant connector tools so
 * "which connectors can this user see / manage" has exactly one definition.
 */
export { resolveMcpUserAccess, mcpRoleFromRoles, canAccessInstanceScope, canManageInstanceScope, type McpUserAccess } from './mcp-user-access.js'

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
  const resolved = access ?? (await resolveMcpUserAccess(prisma, organizationId, userId))
  if (resolved.organizationAuthorized === false) return []
  return prisma.mcpServerInstance.findMany({
    where: {
      organizationId,
      ...mcpInstanceReachWhere({ userId, ...resolved }),
    },
    orderBy: [{ createdAt: 'desc' }],
  })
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
  actorContext: AuthorizedActionContext,
): Promise<void> => {
  const fail = (): never => {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.SCOPE_INVALID,
      `scopeId ${scopeId} does not exist in this organization for scopeType ${scopeType}`,
    )
  }
  switch (scopeType) {
    case 'system':
      return
    case 'organization':
      if (scopeId !== organizationId) fail()
      return
    case 'project': {
      const row = await prisma.project.findFirst({
        where: { id: scopeId, organizationId },
        select: { id: true },
      })
      if (!row) fail()
      return
    }
    case 'team': {
      const row = await prisma.team.findFirst({
        where: { id: scopeId, project: { organizationId } },
        select: { id: true },
      })
      if (!row) fail()
      return
    }
    case 'channel': {
      const row = await prisma.channel.findFirst({
        where: { id: scopeId, organizationId },
        select: { id: true },
      })
      if (!row) fail()
      return
    }
    case 'user': {
      const organization = await prisma.organization.findUnique({
        where: { id: organizationId }, select: { externalOrgId: true },
      })
      if (organization?.externalOrgId) {
        const userId = actorContext.actor.actorType === 'user'
          ? actorContext.actor.actorId : actorContext.actionContext.effectiveUserId
        if (scopeId !== userId) fail()
        const access = await resolveMcpUserAccess(prisma, organizationId, scopeId,
          actorContext.tenant.teamId ?? actorContext.actionContext.teamId, undefined, actorContext)
        if (!access.organizationAuthorized) fail()
        return
      }
      const row = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: scopeId } },
        select: { id: true },
      })
      if (!row) fail()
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
  secretStore?: SecretStore,
): Promise<McpInstanceRow> => {
  const organizationId = actorContext.tenant.organizationId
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
  if (
    !input.managedProvision
    && await isManagedIntegrationCatalogEntry(prisma, input.catalogEntryId)
  ) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.MANAGED_BY_INTEGRATION,
      'This first-party connector is provisioned by its product and uses Nessie SSO.',
    )
  }
  if (catalogEntry.ownedCatalogId && (catalogEntry.ownedCatalogLifecycle !== 'active'
    || catalogEntry.trustLevel === 'blocked' || catalogEntry.moderationState === 'hidden')) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.CATALOG_ENTRY_NOT_FOUND,
      'This catalog entry is no longer available for new connections')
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
  // exempt. Interactive callers supply their admitted role, and the personal
  // assistant resolves a live member before constructing this actor context.
  const lock = await findApplicableLock(prisma, organizationId, catalogEntry)
  if (lock) {
    const isAdmin = isAdminActor(actorContext)
    if (!isAdmin) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.LOCKED,
        lock.scope === 'instance'
          ? `"${lock.label}" is locked for every organisation on this Nessie and cannot be installed`
          : `"${lock.label}" is locked by your organisation's admins and cannot be installed`,
      )
    }
  }

  await assertScopeIdInOrganization(prisma, organizationId, input.scopeType, input.scopeId, actorContext)

  try {
    // A first-party entry's transport is Nessie's own seed, not a person's,
    // and its connection may not carry one of its own.
    if (firstPartyProviderOf(catalogEntry.defaultTransportConfig)) {
      assertFirstPartyInstanceTransport(input.transportConfig)
    } else {
      await assertUserAuthoredMcpTransportSafe(catalogEntry.defaultTransportConfig)
    }
    await assertUserAuthoredMcpTransportSafe(input.transportConfig)
  } catch (error) {
    mapSecurityError(error)
  }

  try {
    const id = randomUUID()
    const create = async (tx: Prisma.TransactionClient) => {
      const transport = await protectInstanceTransport(tx, { id, organizationId },
        toRecord(input.transportConfig), secretStore)
      return tx.mcpServerInstance.create({
        data: {
          id,
          catalogEntryId: input.catalogEntryId,
          organizationId,
          scopeType: input.scopeType,
          scopeId: input.scopeId,
          credentialRef: input.credentialRef ?? null,
          ...transport,
          discoveredTools: [] as object,
          lifecycleState: 'pending_setup',
          healthFailureCount: 0,
          requiresExplicitToolGrant: input.requiresExplicitToolGrant ?? false,
          installedBy: actorContext.actor.actorId,
        },
      })
    }
    return await (Object.keys(toRecord(input.transportConfig)).length ? prisma.$transaction(create) : create(prisma))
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
  await assertCatalogLifecycleIsUserManaged(prisma, existing.catalogEntryId)
  await prisma.mcpServerInstance.delete({ where: { id } })
  return true
}
