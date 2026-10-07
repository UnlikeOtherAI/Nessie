import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { requireManageable, type McpCatalogEntryRow } from './mcp-catalog.js'
import { MCP_CATALOG_ERROR_CODES, McpCatalogError } from './mcp-catalog-errors.js'
import { assertCatalogSecurity, toJsonRecord, transportConfigError } from './mcp-catalog-guards.js'

/**
 * `addCustomApp` used to leave Prisma's `nessie` source default in place.
 * Its existing owner-and-tenant rows remain editable after new custom rows
 * are correctly tagged; registry and instance-owned entries are excluded.
 */
export const isEditableCustomTransportSource = (source: {
  appSource: string
  organizationId: string | null
  ownerUserId: string | null
}): boolean => source.appSource === 'custom' || (
  source.appSource === 'nessie'
  && source.organizationId !== null
  && source.ownerUserId !== null
)

/** Correct a custom app's transport without changing where existing credentials go. */
export const updateCustomCatalogTransport = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  id: string,
  transport: 'http' | 'sse',
): Promise<McpCatalogEntryRow | null> => {
  const existing = await requireManageable(prisma, actorContext, id)
  if (!existing) return null
  if (existing.status === 'pending_approval') {
    throw new McpCatalogError(
      MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
      'Cannot edit a catalog entry while it is under review; retract the submission first',
    )
  }
  const source = await prisma.mcpCatalogEntry.findUnique({
    select: { appSource: true, organizationId: true, ownerUserId: true },
    where: { id },
  })
  if (!source || !isEditableCustomTransportSource(source)) {
    throw new McpCatalogError(
      MCP_CATALOG_ERROR_CODES.FORBIDDEN,
      'Only a custom app can change its transport here',
    )
  }
  const current = toJsonRecord(existing.defaultTransportConfig)
  if (
    (current.transport !== 'http' && current.transport !== 'sse')
    || typeof current.url !== 'string'
  ) {
    throw transportConfigError('This app has no editable remote transport')
  }
  const next = { ...current, transport }
  await assertCatalogSecurity({ protocol: transport, defaultTransportConfig: next })
  // The URL and credential headers were read before the DNS check. Compare
  // the observed row at write time so a concurrent edit cannot be overwritten
  // by this old copy of its config.
  const changed = await prisma.mcpCatalogEntry.updateMany({
    data: { protocol: transport, defaultTransportConfig: next },
    where: {
      id,
      appSource: source.appSource,
      organizationId: existing.organizationId,
      ownerUserId: existing.ownerUserId,
      status: existing.status,
      protocol: existing.protocol,
      updatedAt: existing.updatedAt,
      defaultTransportConfig: { equals: existing.defaultTransportConfig as Prisma.InputJsonValue },
    },
  })
  if (changed.count !== 1) {
    throw new McpCatalogError(
      MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
      'This app changed while you were editing. Reload it and try again.',
    )
  }
  return prisma.mcpCatalogEntry.findUnique({ where: { id } })
}

