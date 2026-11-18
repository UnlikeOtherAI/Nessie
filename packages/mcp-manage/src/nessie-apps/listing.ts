import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * How the store reads Nessie's own apps (docs/standards/app-store.md →
 * "Nessie's apps"). Both answers are database clauses, so search, paging and
 * counts run in Postgres like every other store read.
 */

/** Every live row of Nessie's manifest. A retired one is already hidden by its moderation state. */
export const nessieAppWhere = (): Prisma.McpCatalogEntryWhereInput => ({ nessieAppKind: { not: null } })

/**
 * Instance-wide rows that reach the same remote endpoint as one of Nessie's
 * connectors, which listing and `app_search` leave out so Nessie's row is the
 * one offered. The comparison is the trigger-maintained `endpointKey`
 * (normalised scheme, host and path). An organisation's own app is never
 * hidden, and neither is any row a direct read asks for: a connection on a
 * hidden row keeps working and still shows on its owner's connections.
 *
 * Null when there is nothing to hide. The key list is bounded by Nessie's
 * connectors (tens), never by the catalogue.
 */
export const loadNessieDuplicateFilter = async (
  prisma: PrismaClient,
): Promise<Prisma.McpCatalogEntryWhereInput | null> => {
  const rows = await prisma.mcpCatalogEntry.findMany({
    where: { nessieAppKind: 'connector', nessieAppRetiredAt: null, endpointKey: { not: null } },
    select: { endpointKey: true },
    distinct: ['endpointKey'],
  })
  const keys = rows.flatMap((row) => row.endpointKey === null ? [] : [row.endpointKey])
  if (keys.length === 0) return null
  return {
    OR: [
      { organizationId: { not: null } },
      { nessieAppKind: { not: null } },
      { endpointKey: null },
      { endpointKey: { notIn: keys } },
    ],
  }
}
