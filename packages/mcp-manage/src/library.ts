import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { storeCatalogWhere } from './apps/app-store-visibility.js'
import { effectiveNessieApproval, effectiveNessieAuthorship } from './owned-catalog/material.js'

export type McpLibraryTransport = 'http' | 'sse'
export type McpLibraryAuthMethod = 'none' | 'bearer' | 'api_key' | 'oauth2'
export type McpLibraryEntry = {
  source: 'catalog' | 'registry'
  key: string
  catalogEntryId?: string
  name: string
  label: string
  description: string
  vendor: string | null
  sourceUrl: string | null
  url: string
  transport: McpLibraryTransport
  authMethod: McpLibraryAuthMethod
  authHint: string | null
  nessieApproved?: boolean
  madeByNessie?: boolean
}

/** Apps and Library use the same authorized operational projection; search makes no external request. */
export const searchMcpLibrary = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, query: string,
  options: { curatedOnly?: boolean } = {},
): Promise<{ entries: McpLibraryEntry[]; registryError: null }> => {
  const rows = await prisma.mcpCatalogEntry.findMany({
    where: { AND: [
      storeCatalogWhere(actor), { ownedCatalogId: { not: null }, ownedCatalogLifecycle: 'active' },
      ...(options.curatedOnly ? [{ nessieApproved: true }] : []),
      ...(query.trim() ? [{ OR: [
        { label: { contains: query.trim(), mode: 'insensitive' as const } },
        { description: { contains: query.trim(), mode: 'insensitive' as const } },
        { name: { contains: query.trim(), mode: 'insensitive' as const } },
      ] }] : []),
    ] },
    orderBy: { label: 'asc' }, take: 50,
  })
  const entries: McpLibraryEntry[] = []
  for (const row of rows) {
    if (row.protocol !== 'http' && row.protocol !== 'sse') continue
    if (!['none', 'bearer', 'api_key', 'oauth2'].includes(row.authMethod)) continue
    const config = row.defaultTransportConfig as { url?: unknown }
    if (typeof config.url !== 'string') continue
    const approved = Boolean(effectiveNessieApproval(row))
    if (options.curatedOnly && !approved) continue
    entries.push({
      source: 'catalog', key: row.ownedCatalogId!, catalogEntryId: row.id,
      name: row.name, label: row.displayName ?? row.label, description: row.shortDescription ?? row.description,
      vendor: row.vendor, sourceUrl: row.sourceUrl, url: config.url, transport: row.protocol,
      authMethod: row.authMethod as McpLibraryAuthMethod,
      authHint: (row.ownedCatalogEvidence as { authDeclared?: boolean }).authDeclared === false
        ? 'Authentication was not declared by the source; Nessie checks it when connecting.' : null,
      nessieApproved: approved, madeByNessie: effectiveNessieAuthorship(row),
    })
  }
  return { entries, registryError: null }
}

/** Custom URL discovery uses this same auth mapping; it never receives public approval. */
export const libraryEntryToCatalogInput = (entry: McpLibraryEntry) => ({
  name: entry.name,
  label: entry.label,
  description: entry.description,
  protocol: entry.transport,
  authMethod: entry.authMethod,
  authConfig: entry.authMethod === 'api_key'
    ? { method: 'api_key', headerName: 'Authorization', valuePrefix: '' }
    : { method: entry.authMethod },
  defaultTransportConfig: { transport: entry.transport, url: entry.url },
  vendor: entry.vendor,
  sourceUrl: entry.sourceUrl,
})
