import type { PrismaClient } from '@prisma/client'

import type { McpCatalogEntryRow } from './mcp-catalog.js'
import {
  catalogLockedForOrganizationWhere,
  effectiveCatalogLocks,
  matchedCatalogLockScope,
  type CatalogLockScope,
} from './mcp-catalog-effective-lock.js'
import { normalizeEndpoint } from './registry/registry-mapper.js'

export const catalogDefaultEndpointUrl = (
  entry: { defaultTransportConfig?: unknown },
): string | null => endpointUrlOf({ defaultTransportConfig: entry.defaultTransportConfig })

export const normalizedEndpointUrl = (url: string | null | undefined): string | null => {
  if (!url || url.trim().length === 0) return null
  return normalizeEndpoint(url) ?? url.replace(/\/+$/, '')
}

/**
 * True when an instance's effective HTTP/SSE endpoint matches its catalog
 * entry's fixed default URL. Returns false for overridden or templated
 * endpoints so per-tenant endpoints never write back to global catalog state.
 */
export const endpointMatchesCatalogDefault = (
  catalogEntry: { defaultTransportConfig?: unknown },
  resolvedUrl: string | null | undefined,
): boolean => {
  const defaultUrl = catalogDefaultEndpointUrl(catalogEntry)
  const actualUrl = normalizedEndpointUrl(resolvedUrl)
  return defaultUrl !== null && actualUrl !== null && defaultUrl === actualUrl
}

const endpointUrlOf = (
  entry: { defaultTransportConfig: unknown },
): string | null => {
  const config = entry.defaultTransportConfig
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const url = (config as Record<string, unknown>).url
    if (typeof url === 'string' && url.length > 0) {
      // Canonical on BOTH sides. Stripping trailing slashes and comparing the
      // raw strings let a semantically identical URL slip a lock: a member
      // could install `https://API.Example.com:443/mcp` past a lock recorded
      // on `https://api.example.com/mcp`. Registry ingestion made that routine
      // rather than hypothetical, since it creates rows from URLs the
      // publisher wrote however they liked.
      return normalizeEndpoint(url) ?? url.replace(/\/+$/, '')
    }
  }
  return null
}

/** A lock that refuses a member, named for the refusal: the app and its reach. */
export type ApplicableLock = { label: string; scope: CatalogLockScope }

/**
 * The lock that stops a member of `organizationId` installing `entry`, or
 * registering `endpointUrl` again under a fresh name: the entry's own lock, or
 * the lock on any entry this organisation sees that serves the same
 * normalized endpoint. "Locked" is the effective lock for this organisation —
 * the entry's flag or the organisation's own row (`catalogLockedForOrganizationWhere`).
 */
export const findApplicableLock = async (
  prisma: PrismaClient,
  organizationId: string,
  entry: Pick<
    McpCatalogEntryRow,
    'id' | 'organizationId' | 'locked' | 'lockedAt' | 'lockedBy' | 'label' | 'defaultTransportConfig'
  > | null,
  endpointUrl?: string | null,
): Promise<ApplicableLock | null> => {
  // The entry's own flag answers without a read; its row, and the endpoint
  // match, need the one below.
  const [flagLock] = entry ? effectiveCatalogLocks(entry, null) : []
  if (entry && flagLock) return { label: entry.label, scope: flagLock.scope }
  const url = endpointUrl
    ? (normalizeEndpoint(endpointUrl) ?? endpointUrl.replace(/\/+$/, ''))
    : (entry ? endpointUrlOf(entry) : null)
  // Read even without an endpoint: an entry with no flag may still carry this
  // organisation's own row, which only this read sees.
  const lockedEntries = await prisma.mcpCatalogEntry.findMany({
    where: catalogLockedForOrganizationWhere(organizationId),
    select: {
      id: true,
      label: true,
      defaultTransportConfig: true,
      locked: true,
      organizationId: true,
    },
  })
  for (const candidate of lockedEntries) {
    if (
      (entry !== null && candidate.id === entry.id)
      || (url !== null && endpointUrlOf(candidate) === url)
    ) {
      return { label: candidate.label, scope: matchedCatalogLockScope(candidate) }
    }
  }
  return null
}
