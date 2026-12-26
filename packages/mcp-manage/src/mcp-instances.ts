import { resolveMcpUserAccess, type McpUserAccess } from './mcp-user-access.js'
import { customAudienceFields } from './apps/app-custom-audience.js'
import { isAdminActor, type AppCustomAudience } from '@nessie/schemas'
import { mcpInstanceReachWhere, selectedTeamIdOf } from '@nessie/db'

import { type PrismaClient } from '@prisma/client'
import {
  type AuthorizedActionContext,
  type McpServerLifecycleState,
  type McpServerScopeType,
} from '@nessie/schemas'

import {
  getAccessibleCatalogEntry,
} from './mcp-catalog.js'
import { endpointMatchesCatalogDefault, findApplicableLock } from './mcp-catalog-endpoint-lock.js'
import {
  McpSecurityError,
  assertFirstPartyInstanceTransport,
  assertUserAuthoredMcpTransportSafe,
} from './mcp-security.js'
import { firstPartyProviderOf } from './first-party-providers.js'
import { builtinIntegrationOf } from './apps/app-builtin-integration.js'
import {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
import {
  assertCatalogLifecycleIsUserManaged,
  isManagedIntegrationCatalogEntry,
} from './managed-products.js'
import { isOperatorEnvSecretRef } from './secret-resolver.js'
import { admitRemoteAddress, remoteAddressConfigOf, remoteAddressTransport } from './remote-address.js'
import type { McpUrlSafetyOptions } from './mcp-security.js'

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
 * Multiple `McpServerInstance` rows may exist per `catalogEntryId × (scopeType, scopeId)`.
 * After install the row sits in `pending_setup` until a successful probe
 * (`testInstance`) runs `tools/list` and projects discovered tools into the
 * `ToolRegistryEntry` table at `status: 'pending_review'` (plan D9).
 */

export type McpInstanceRow = {
  audienceUserIds?: string[]
  audienceProjectIds?: string[]
  audienceAllProjects?: boolean
  audienceTeamId?: string | null
  accountLabel?: string
  fullToolset?: boolean
  id: string
  catalogEntryId: string
  organizationId: string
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
  customAudience?: AppCustomAudience
  accountLabel?: string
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
  /**
   * A person's values for a templated remote's fields (`remote-address.ts`):
   * its connection's address is built from them and from nothing else, so a
   * supplied `transportConfig` is refused for such a row. Refused on any
   * other row.
   */
  connectionFields?: unknown
  /** Test seam for the address check; request bodies never supply it. */
  urlSafety?: McpUrlSafetyOptions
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
  actor: AuthorizedActionContext,
  scopeType: McpServerScopeType,
  scopeId: string,
): Promise<void> => {
  const organizationId = actor.tenant.organizationId
  const fail = (): never => {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.SCOPE_INVALID,
      `scopeId ${scopeId} does not exist in this organization for scopeType ${scopeType}`,
    )
  }
  switch (scopeType) {
    case 'custom': // The audience and its instance are created in one row below.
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
      const access = await resolveMcpUserAccess(prisma, organizationId, scopeId,
        selectedTeamIdOf(actor.tenant), undefined, actor)
      if (!access.organizationAuthorized) fail()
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
  if (builtinIntegrationOf(catalogEntry.defaultTransportConfig)) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.BUILTIN_APP,
      'This app connects on its own page in Nessie, not as a connector.')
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

  const audience = input.scopeType === 'custom'
    ? await customAudienceFields(prisma, actorContext, input.customAudience) : null
  if (input.scopeType !== 'custom' && input.customAudience) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.SCOPE_INVALID, 'Choose the Custom audience to specify recipients.')
  }
  await assertScopeIdInOrganization(prisma, actorContext, input.scopeType, input.scopeId)

  const remote = remoteAddressConfigOf(catalogEntry.defaultTransportConfig)
  if (!remote && input.connectionFields !== undefined) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'This app takes no connection details here.')
  }
  if (remote && input.transportConfig && Object.keys(input.transportConfig).length > 0) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'This app\'s address comes from its connection details.')
  }
  // A templated remote's connection holds the address its fields fill, checked by the URL guard.
  const transportConfig = remote
    ? remoteAddressTransport(remote, (await admitRemoteAddress(remote, input.connectionFields, input.urlSafety)).url)
    : input.transportConfig
  const resolvedUrl = transportConfig && typeof transportConfig === 'object' && !Array.isArray(transportConfig)
    && typeof (transportConfig as Record<string, unknown>).url === 'string'
    ? String((transportConfig as Record<string, unknown>).url).trim()
    : null
  if (!remote && catalogEntry.organizationId === null && !input.managedProvision && resolvedUrl) {
    if (!endpointMatchesCatalogDefault(catalogEntry, resolvedUrl)) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
        'Global catalog apps cannot override their server endpoint.',
      )
    }
  }
  if (resolvedUrl && !isAdminActor(actorContext)) {
    const endpointLock = await findApplicableLock(prisma, organizationId, null, resolvedUrl)
    if (endpointLock) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.LOCKED,
        endpointLock.scope === 'instance'
          ? `"${endpointLock.label}" is locked for every organisation on this Nessie and cannot be installed`
          : `"${endpointLock.label}" is locked by your organisation's admins and cannot be installed`,
      )
    }
  }
  try {
    // A first-party entry's transport is Nessie's own seed, not a person's,
    // and its connection may not carry one of its own.
    if (firstPartyProviderOf(catalogEntry.defaultTransportConfig)) {
      assertFirstPartyInstanceTransport(transportConfig)
    } else if (!remote) {
      await assertUserAuthoredMcpTransportSafe(catalogEntry.defaultTransportConfig)
    }
    await assertUserAuthoredMcpTransportSafe(transportConfig, input.urlSafety)
  } catch (error) {
    mapSecurityError(error)
  }

  try {
    return await prisma.mcpServerInstance.create({
      data: {
        catalogEntryId: input.catalogEntryId,
        ...(audience ? { id: input.scopeId, ...audience } : {}),
        ...(input.accountLabel ? { accountLabel: input.accountLabel } : {}),
        organizationId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        credentialRef: input.credentialRef ?? null,
        transportConfig: toRecord(transportConfig) as object,
        discoveredTools: [] as object,
        lifecycleState: 'pending_setup',
        healthFailureCount: 0,
        requiresExplicitToolGrant: input.requiresExplicitToolGrant ?? false,
        installedBy: actorContext.actor.actorId,
      },
    })
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new McpInstanceError(
        MCP_INSTANCE_ERROR_CODES.DUPLICATE_SCOPE,
        'An MCP server instance with this id already exists',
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
