import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AgentStoreDocumentRoleSchema,
  AgentStoreMemoryKindSchema,
  type AgentListingItemSummary,
} from '@nessie/schemas'

/**
 * One item's index entry, as every reader of a version lists it — an
 * installer, a manager and a reviewer alike. It carries no text: a text is
 * fetched one item at a time, through the read the reader is allowed.
 */
export const ITEM_SUMMARY_SELECT = {
  documentRole: true,
  folder: true,
  id: true,
  kind: true,
  memoryKind: true,
  position: true,
  title: true,
} satisfies Prisma.AgentListingItemSelect

export type ItemSummaryRow = Prisma.AgentListingItemGetPayload<{ select: typeof ITEM_SUMMARY_SELECT }>

/** Each item's length, counted by Postgres, so an index never carries the texts it describes. */
export const loadItemLengths = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  itemIds: readonly string[],
): Promise<Map<string, number>> => {
  if (itemIds.length === 0) return new Map()
  const rows = await prisma.$queryRaw<Array<{ chars: number; id: string }>>(Prisma.sql`
    SELECT i."id"::text AS id, char_length(i."prepared_text")::int AS chars
    FROM "agent_listing_items" i
    WHERE i."id" IN (${Prisma.join(itemIds.map((id) => Prisma.sql`${id}::uuid`))})
  `)
  return new Map(rows.map((row) => [row.id, row.chars]))
}

export const presentItemSummary = (row: ItemSummaryRow, chars: number): AgentListingItemSummary => ({
  chars,
  documentRole: row.documentRole === null ? null : AgentStoreDocumentRoleSchema.parse(row.documentRole),
  folder: row.folder,
  id: row.id,
  kind: row.kind,
  memoryKind: row.memoryKind === null ? null : AgentStoreMemoryKindSchema.parse(row.memoryKind),
  position: row.position,
  title: row.title,
})
