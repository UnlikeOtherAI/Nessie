import type { AuthorizedActionContext } from '@nessie/schemas'
import { canAccessInstanceScope, canManageInstanceScope, resolveMcpUserAccess } from './mcp-user-access.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { preparePurposeCandidate, purposeCatalogueRevision } from '@nessie/runtime'

import {
  ensureAuthConfigMatchesMethod,
  getCatalogEntry,
} from './mcp-catalog.js'
import { endpointMatchesCatalogDefault } from './mcp-catalog-endpoint-lock.js'
import { remoteAddressConfigOf } from './remote-address.js'
import { resolveCredentialRef } from './mcp-credentials.js'
import {
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from './mcp-instance-errors.js'
import {
  probeConnection,
  resolveInstanceTransport,
  resolveProbeTransport,
  type ManagerFactory,
  type McpProbeResult,
} from './mcp-instance-probe.js'
import type { McpInstanceRow } from './mcp-instances.js'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT } from './dev-t3-grant.js'
import { recordMcpCredentialFailure } from './mcp-credential-health.js'
import { projectMcpToolDescriptors } from './mcp-tool-registry-projection.js'
import { invalidateChangedAppCapabilities } from './apps/app-curation-invalidation.js'
import { EnvSecretResolver, type SecretResolver } from './secret-resolver.js'
import { assertCatalogLifecycleIsUserManaged } from './managed-products.js'
import {
  firstPartySourceOf,
  probeFirstPartyConnection,
  projectFirstPartyTools,
  type FirstPartyHttpOptions,
} from './first-party-providers.js'

/**
 * Probe options shared by test, refresh, and healthcheck operations.
 *
 * A probe user is REQUIRED: probes always resolve the credential through the
 * 7-level chain as a concrete user, and for a user-scoped instance that user
 * must be the installer — a privileged manager may test, refresh, or
 * healthcheck the instance but never drive it with the installer's stored
 * secret.
 */
export type ProbeOptions = {
  sourceActor?: AuthorizedActionContext
  managerFactory?: ManagerFactory
  secretResolver?: SecretResolver
  /**
   * Probe with this user's credential (their override, falling back to the
   * instance default via the 7-level chain, subject to the user-scope owner
   * rule in `resolveCredentialRef`). This is what makes shared OAuth
   * connectors testable: each user connects their own account, and their
   * probe runs with their own token.
   */
  probeUserId: string
  /** Admitted selected team; absence retains the existing credential chain. */
  probeTeamId?: string
  /** Callback-owned original authority, checked under the same lifecycle/registry write locks. */
  authorizeWrite?: (tx: Prisma.TransactionClient) => Promise<void>
  /** OAuth callback preconditions; absent for ordinary manual probes. */
  expectedCredentialRef?: string
  expectedTransportUrl?: string
  /** Test seam beneath a first-party provider's one sender. */
  firstPartyHttp?: FirstPartyHttpOptions
}

const consumeProbeSource = async (db: PrismaClient | Prisma.TransactionClient,
  organizationId: string, instanceId: string, options: ProbeOptions, write = false): Promise<void> => {
  const source = options.sourceActor
  if (!source) return
  const userId = source.actor.actorType === 'user' ? source.actor.actorId : source.actionContext.effectiveUserId
  const teamId = source.tenant.teamId ?? source.actionContext.teamId
  const refuse = (): never => { throw Object.assign(new Error('Your team access has changed.'),
    { statusCode: 403, authorityStatus: 'denied' }) }
  if (source.tenant.organizationId !== organizationId || userId !== options.probeUserId
    || !teamId || teamId !== options.probeTeamId) refuse()
  const access = await resolveMcpUserAccess(db as PrismaClient, organizationId, options.probeUserId,
    teamId, undefined, source)
  const instance = await db.mcpServerInstance.findFirst({ where: { id: instanceId, organizationId } })
  if (!instance || !(write ? canManageInstanceScope : canAccessInstanceScope)(access,
    options.probeUserId, instance.scopeType, instance.scopeId)) refuse()
}

const defaultSecretResolver = new EnvSecretResolver()

/**
 * One probe of a captured binding. A first-party connector is not dialled:
 * its probe resolves the credential the same way and calls the provider's
 * organisation read in-process (`probeFirstPartyConnection`).
 */
const probeBinding = async (
  instance: McpInstanceRow,
  catalogEntry: { authMethod: string; authConfig: unknown; defaultTransportConfig: unknown },
  options: ProbeOptions,
): Promise<McpProbeResult> => {
  const source = firstPartySourceOf(catalogEntry.defaultTransportConfig)
  if (source) {
    return probeFirstPartyConnection({
      source,
      instance,
      secretResolver: options.secretResolver ?? defaultSecretResolver,
      ...(options.firstPartyHttp ? { http: options.firstPartyHttp } : {}),
    })
  }
  const transport = await resolveProbeTransport(instance, catalogEntry, options.secretResolver)
  return probeConnection(transport, options.managerFactory)
}

export type HealthcheckResult = {
  healthy: boolean
  latencyMs: number
  lastError?: string
}

const getInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
): Promise<McpInstanceRow | null> =>
  prisma.mcpServerInstance.findFirst({
    where: { id, organizationId },
  })

const resolveProbeCredentialRef = async (
  prisma: Pick<PrismaClient, 'mcpServerInstance' | 'mcpServerCredentialOverride'>,
  organizationId: string,
  instance: McpInstanceRow,
  probeUserId: string,
  probeTeamId?: string,
): Promise<string | null> =>
  resolveCredentialRef(prisma, instance.id, {
    userId: probeUserId,
    teamId: probeTeamId,
    organizationId,
    expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId },
  })

/**
 * Synchronous health probe. Reuses the same probe path as `testInstance`, but
 * does not mutate lifecycle state or the failure counter.
 */
export const healthcheckInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
  options: ProbeOptions,
): Promise<HealthcheckResult> => {
  const instance = await getInstance(prisma, organizationId, id)
  if (!instance) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
      `MCP server instance ${id} not found`,
    )
  }
  await assertCatalogLifecycleIsUserManaged(prisma, instance.catalogEntryId)
  await consumeProbeSource(prisma, organizationId, id, options)
  const catalogEntry = await getCatalogEntry(prisma, organizationId, instance.catalogEntryId)
  if (!catalogEntry) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.CATALOG_ENTRY_NOT_FOUND,
      `Catalog entry ${instance.catalogEntryId} not found`,
    )
  }
  ensureAuthConfigMatchesMethod(catalogEntry.authMethod, catalogEntry.authConfig)
  const credentialRef = await resolveProbeCredentialRef(
    prisma,
    organizationId,
    instance,
    options.probeUserId,
    options.probeTeamId,
  )
  const probe = await probeBinding({ ...instance, credentialRef }, catalogEntry, options)
  await consumeProbeSource(prisma, organizationId, id, options)
  return {
    healthy: probe.ok,
    latencyMs: probe.latencyMs,
    ...(probe.ok ? {} : { lastError: probe.error ?? 'unknown error' }),
  }
}

/**
 * Re-probe an instance and return its updated row even when the connection
 * fails, allowing callers to render the persisted error lifecycle state.
 */
export const refreshInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
  options: ProbeOptions,
): Promise<McpInstanceRow> => {
  try {
    return await testInstance(prisma, organizationId, id, options)
  } catch (error) {
    if (error instanceof McpInstanceError && (
      error.code === MCP_INSTANCE_ERROR_CODES.PROBE_FAILED
      || error.code === MCP_INSTANCE_ERROR_CODES.PROBE_AUTH_REJECTED
      || error.code === MCP_INSTANCE_ERROR_CODES.PROBE_ACCESS_DENIED
    )) {
      const refreshed = await getInstance(prisma, organizationId, id)
      if (!refreshed) {
        throw new McpInstanceError(
          MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
          `MCP server instance ${id} not found`,
        )
      }
      return refreshed
    }
    throw error
  }
}

/**
 * Probe a freshly-installed instance, persist its lifecycle state, and project
 * successful `tools/list` descriptors into the tool registry.
 */
/**
 * Capability capture writes one registry row per tool. A full connector
 * catalogue (Stripe, Google Analytics) has hundreds, which outlasted Prisma's
 * default five-second interactive transaction, so the limit grows with the count.
 */
export const capabilityCaptureTransaction = (toolCount: number) =>
  ({ maxWait: 10_000, timeout: Math.min(180_000, 15_000 + toolCount * 100) })

export const testInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  id: string,
  options: ProbeOptions,
): Promise<McpInstanceRow> => {
  // Keep the managed-product lifecycle gate ahead of generic probe reads.
  // This preflight grants nothing; the binding used for the network is still
  // captured afresh under the instance row lock below.
  const candidate = await getInstance(prisma, organizationId, id)
  if (!candidate) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
      `MCP server instance ${id} not found`)
  }
  await assertCatalogLifecycleIsUserManaged(prisma, candidate.catalogEntryId)
  const readBinding = async (tx: Prisma.TransactionClient) => {
    const instance = await tx.mcpServerInstance.findFirst({ where: { id, organizationId } })
    if (!instance) {
      throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.NOT_FOUND,
        `MCP server instance ${id} not found`)
    }
    const catalogEntry = await tx.mcpCatalogEntry.findFirst({
      where: { id: instance.catalogEntryId,
        OR: [{ organizationId: null }, { organizationId }] },
    })
    if (!catalogEntry) {
      throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.CATALOG_ENTRY_NOT_FOUND,
        `Catalog entry ${instance.catalogEntryId} not found`)
    }
    ensureAuthConfigMatchesMethod(catalogEntry.authMethod, catalogEntry.authConfig)
    const credentialRef = await resolveProbeCredentialRef(
      tx, organizationId, instance, options.probeUserId, options.probeTeamId,
    )
    const endpoint = resolveInstanceTransport(instance, catalogEntry)
    // Updated timestamps catch reseed and other connection/catalog mutations
    // even when a transport override still resolves to the old URL.
    const signature = JSON.stringify({
      instanceId: instance.id, catalogEntryId: instance.catalogEntryId,
      organizationId: instance.organizationId, scopeType: instance.scopeType,
      scopeId: instance.scopeId, instanceUpdatedAt: instance.updatedAt,
      transportConfig: instance.transportConfig,
      catalogUpdatedAt: catalogEntry.updatedAt,
      defaultTransportConfig: catalogEntry.defaultTransportConfig,
      authMethod: catalogEntry.authMethod, authConfig: catalogEntry.authConfig,
      credentialRef,
    })
    return { instance, catalogEntry, credentialRef, endpoint, signature }
  }
  const lockedBinding = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${id}::uuid FOR UPDATE`
    return readBinding(tx)
  }

  // Capture one coherent connection binding while reseed is excluded. Never
  // hold the database lock while resolving a secret or opening the network.
  const binding = await prisma.$transaction(async tx => {
    await options.authorizeWrite?.(tx)
    await consumeProbeSource(tx, organizationId, id, options, true)
    return lockedBinding(tx)
  })
  if (binding.instance.catalogEntryId !== candidate.catalogEntryId) {
    await assertCatalogLifecycleIsUserManaged(prisma, binding.instance.catalogEntryId)
  }
  if (options.expectedTransportUrl
    && (binding.credentialRef !== options.expectedCredentialRef
      || (binding.endpoint.transport !== 'http' && binding.endpoint.transport !== 'sse')
      || binding.endpoint.url !== options.expectedTransportUrl)) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'Connector endpoint or credentials changed during sign-in')
  }
  const probe = await probeBinding(
    { ...binding.instance, credentialRef: binding.credentialRef }, binding.catalogEntry, options,
  )
  const now = new Date()

  const updated = await prisma.$transaction(async (tx) => {
    await options.authorizeWrite?.(tx)
    await consumeProbeSource(tx, organizationId, id, options, true)
    const live = await lockedBinding(tx)
    if (live.signature !== binding.signature) {
      throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
        'Connector changed while its connection was being tested')
    }
    if (!probe.ok) {
      return tx.mcpServerInstance.update({
        where: { id }, data: {
          lifecycleState: 'error', healthFailureCount: { increment: 1 },
          healthLastCheckedAt: now, lastError: probe.error ?? 'unknown error',
        },
      })
    }
    const ticketOnly = live.instance.catalogEntryId === DEV_T3_CATALOG_ID
    const descriptors = ticketOnly ? [DEV_T3_GRANT] : probe.descriptors ?? []
    const result = await tx.mcpServerInstance.update({
      where: { id }, data: {
        discoveredTools: descriptors as unknown as object,
        catalogueRevision: purposeCatalogueRevision(descriptors),
        lifecycleState: 'active', healthFailureCount: 0,
        healthLastCheckedAt: now, lastError: null,
      },
    })
    // A first-party connector's tools are its manifest, projected with their classes.
    const source = firstPartySourceOf(live.catalogEntry.defaultTransportConfig)
    const endpointUrl = live.endpoint.transport === 'http' || live.endpoint.transport === 'sse'
      ? live.endpoint.url
      : null
    const mayWriteCatalogState = live.catalogEntry.organizationId !== null
      || Boolean(source)
      || (!remoteAddressConfigOf(live.catalogEntry.defaultTransportConfig)
        && endpointMatchesCatalogDefault(live.catalogEntry, endpointUrl))
    // Imported integrations retain a factual candidate until a maintainer validates outcomes.
    if (descriptors.length && mayWriteCatalogState) await tx.mcpCatalogEntry.updateMany({
      where: { id: live.instance.catalogEntryId, purposeDescriptor: { equals: Prisma.DbNull } },
      data: { purposeDescriptor: preparePurposeCandidate(descriptors) as Prisma.InputJsonValue },
    })
    if (ticketOnly) {
      await projectMcpToolDescriptors(tx, {
        organizationId, instance: live.instance, descriptors: [DEV_T3_GRANT],
        classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }),
      })
    } else if (source) {
      await projectFirstPartyTools(tx, { organizationId, instance: live.instance, source })
    } else {
      await projectMcpToolDescriptors(tx, {
        organizationId, instance: live.instance, descriptors: probe.descriptors ?? [],
      })
    }
    if (mayWriteCatalogState) {
      await invalidateChangedAppCapabilities(tx, live.instance.catalogEntryId, {
        descriptors, resources: null, prompts: null,
      })
    }
    return result
  }, capabilityCaptureTransaction(probe.descriptors?.length ?? 0))
  if (!probe.ok) {
    if (probe.authStatusCode === 401) {
      if (binding.instance.catalogEntryId === DEV_T3_CATALOG_ID && binding.credentialRef) {
        await recordMcpCredentialFailure(prisma, { instanceId: id, credentialRef: binding.credentialRef })
      }
      throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.PROBE_AUTH_REJECTED,
        'The connected app rejected this sign-in')
    }
    if (probe.authStatusCode === 403) {
      throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.PROBE_ACCESS_DENIED,
        'The connected app denied access to this connection')
    }
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.PROBE_FAILED,
      `MCP probe failed: ${probe.error ?? 'unknown error'}`)
  }
  return updated
}
