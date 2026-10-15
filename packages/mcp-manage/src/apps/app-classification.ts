import type { PrismaClient } from '@prisma/client'
import type { CatalogClassification } from '@nessie/schemas'
import { appClassification } from './app-curation-snapshot.js'

/** Configuration is server-only digest input. Return no configuration, review findings or private discovery data. */
export const loadAppClassifications = async (
  prisma: PrismaClient, ids: string[],
): Promise<Map<string, CatalogClassification>> => {
  if (ids.length === 0) return new Map()
  const rows = await prisma.mcpCatalogEntry.findMany({ where: { id: { in: ids } } })
  const reviewIds = rows.flatMap((row) => row.activeContentReviewId ? [row.activeContentReviewId] : [])
  const reviews = reviewIds.length ? await prisma.catalogContentReview.findMany({ where: { id: { in: reviewIds } },
    select: { id: true, digest: true, subjectId: true, subjectKind: true, state: true,
      scannerVersion: true, rubricVersion: true } }) : []
  const evidence = new Map(reviews.map((review) => [review.id, review]))
  return new Map(rows.map((row) => [row.id,
    appClassification(row, row.activeContentReviewId ? evidence.get(row.activeContentReviewId) ?? null : null),
  ]))
}
