import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import {
  isManagedIntegrationCatalogRecord,
  loadCatalogLocks,
  managedIntegrationCatalogSelect,
  redactConfigSecrets,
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

  const locks = await loadCatalogLocks(prisma, organizationId, entries)
  await freshTeamAuthority()
  const descriptors = await prisma.mcpCatalogEntry.findMany({
    where: { id: { in: entries.map((entry) => entry.id) } },
    select: { id: true, ...managedIntegrationCatalogSelect },
  })
  await freshTeamAuthority()
  const actual = new Map(descriptors.map((entry) => [entry.id, entry]))

  return entries.map((entry) => {
    const descriptor = actual.get(entry.id)
    if (!descriptor) throw new TeamScopeError()
    const inForce = locks.get(entry.id)?.[0] ?? null
    return {
      ...entry,
      locked: inForce !== null,
      lockedAt: inForce?.lockedAt ?? null,
      lockedBy: inForce?.lockedBy ?? null,
      lockScope: inForce?.scope ?? null,
      authConfig: redactCatalogAuthConfig(entry.authConfig),
      // The published store is readable by every member of the instance, so an
      // API key or Authorization header parked in the entry's default transport
      // config is just as exposed as an OAuth client secret.
      defaultTransportConfig: redactConfigSecrets(entry.defaultTransportConfig),
      managedByIntegration: isManagedIntegrationCatalogRecord(descriptor),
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
