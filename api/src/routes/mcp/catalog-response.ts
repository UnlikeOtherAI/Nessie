import type { PrismaClient } from '@prisma/client'
import {
  isManagedIntegrationCatalogRecord,
  loadCatalogLocks,
  redactConfigSecrets,
  effectiveNessieApproval,
  effectiveNessieAuthorship,
  type CatalogLockScope,
  type McpCatalogEntryRow,
} from '@nessie/mcp-manage'

export type McpCatalogApiEntry = Omit<
  McpCatalogEntryRow,
  'authConfig' | 'defaultTransportConfig'
> & {
  authConfig: unknown
  defaultTransportConfig: unknown
  managedByIntegration: boolean
  /**
   * How far the lock in force reaches (`instance`: every organisation on this
   * Nessie; `organization`: the caller's alone), or null when the entry is
   * open for the caller's organisation.
   */
  lockScope: CatalogLockScope | null
}

export const redactCatalogAuthConfig = (authConfig: unknown): unknown => {
  if (
    !authConfig
    || typeof authConfig !== 'object'
    || Array.isArray(authConfig)
  ) {
    return authConfig
  }
  const safe = { ...authConfig } as Record<string, unknown>
  delete safe.clientSecret
  return safe
}

/**
 * `locked`, `lockedAt` and `lockedBy` say whether the entry is locked for the
 * caller's organisation (`organizationId`), not what one column holds: an
 * organisation's own lock on a shared entry is a row of its own, which the
 * flag never shows. With two locks in force the one reaching every
 * organisation is reported.
 */
export const presentCatalogEntries = async (
  prisma: PrismaClient,
  entries: McpCatalogEntryRow[],
  organizationId: string,
): Promise<McpCatalogApiEntry[]> => {
  if (entries.length === 0) {
    return []
  }

  const [products, locks] = await Promise.all([
    prisma.integratedProduct.findMany({
      where: {
        mcpCatalogEntryId: { in: entries.map((entry) => entry.id) },
      },
      select: {
        mcpCatalogEntryId: true,
        slug: true,
      },
    }),
    loadCatalogLocks(prisma, organizationId, entries),
  ])
  const slugsByCatalogId = new Map<string, string[]>()
  for (const product of products) {
    if (!product.mcpCatalogEntryId) continue
    const slugs = slugsByCatalogId.get(product.mcpCatalogEntryId) ?? []
    slugs.push(product.slug)
    slugsByCatalogId.set(product.mcpCatalogEntryId, slugs)
  }

  return entries.map((entry) => {
    const inForce = locks.get(entry.id)?.[0] ?? null
    // Internal projection fields contain bigint watermarks and are never part of the connector wire.
    const safeEntry = { ...entry } as McpCatalogEntryRow & Record<string, unknown>
    for (const key of ['ownedCatalogSequence', 'ownedCatalogEvidence', 'catalogFieldOwnership', 'upstream']) {
      delete safeEntry[key]
    }
    return {
      ...safeEntry,
      nessieApproved: Boolean(effectiveNessieApproval(entry)),
      madeByNessie: effectiveNessieAuthorship(entry),
      locked: inForce !== null,
      lockedAt: inForce?.lockedAt ?? null,
      lockedBy: inForce?.lockedBy ?? null,
      lockScope: inForce?.scope ?? null,
      authConfig: redactCatalogAuthConfig(entry.authConfig),
      // The published store is readable by every member of the instance, so an
      // API key or Authorization header parked in the entry's default transport
      // config is just as exposed as an OAuth client secret.
      defaultTransportConfig: redactConfigSecrets(entry.defaultTransportConfig),
      managedByIntegration: isManagedIntegrationCatalogRecord(
        entry,
        slugsByCatalogId.get(entry.id) ?? [],
      ),
    }
  })
}

export const presentCatalogEntry = async (
  prisma: PrismaClient,
  entry: McpCatalogEntryRow,
  organizationId: string,
): Promise<McpCatalogApiEntry> => {
  const [presented] = await presentCatalogEntries(prisma, [entry], organizationId)
  if (!presented) {
    throw new Error('Catalog response mapping failed')
  }
  return presented
}
