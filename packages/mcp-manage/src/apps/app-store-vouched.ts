import type { Prisma, PrismaClient } from '@prisma/client'
import { appTrustState, INTEGRATION_SLUGS } from '@nessie/schemas'

import { loadAppClassifications } from './app-classification.js'
import { presentAppSummary, STORE_CATALOG_SELECT, type StoreCatalogRow } from './app-presenter.js'

/**
 * The catalogue apps Nessie vouches for that the Integrations shelf does not
 * already carry: Apps › Verified by Nessie lists them under its hand-written
 * groups (docs/standards/app-store.md).
 *
 * "Vouches for" is the shared trust state — `made` or `reviewed`, decided by
 * `appTrustState` over the presented row, the same function the card's chip
 * reads — so this list and the chips on it can never disagree. A built-in row
 * is excluded because it lists one of Nessie's own connectors, and an
 * Integrations slug because that service already has its card on the shelf.
 *
 * Part of that decision (a curator endorsement's digest, a content review's
 * evidence, an owned-catalog approval's validity) is not expressible as a
 * Prisma clause, so the database narrows to every row that could be vouched
 * for and the exact state is applied here, still on the server. The candidates
 * are what Nessie authored or a curator looked at, a curated set, so one bounded
 * read holds them.
 */
export const VOUCHED_CANDIDATE_LIMIT = 100

const vouchedCandidateWhere = (where: Prisma.McpCatalogEntryWhereInput): Prisma.McpCatalogEntryWhereInput => ({
  AND: [
    where,
    { distribution: { not: 'builtin' } },
    // `NOT IN` alone would also drop every row without a slug.
    { OR: [{ slug: null }, { slug: { notIn: [...INTEGRATION_SLUGS] } }] },
    {
      OR: [
        { madeByNessie: true },
        { nessieApproved: true },
        { trustLevel: 'nessie' },
        { contentOrigin: 'nessie' },
        { endorsedDigest: { not: null } },
        { activeContentReviewId: { not: null } },
      ],
    },
  ],
})

export const loadVouchedRows = async (
  prisma: PrismaClient,
  where: Prisma.McpCatalogEntryWhereInput,
  orderBy: Prisma.McpCatalogEntryOrderByWithRelationInput[],
): Promise<StoreCatalogRow[]> => {
  const candidates = await prisma.mcpCatalogEntry.findMany({
    where: vouchedCandidateWhere(where),
    orderBy,
    take: VOUCHED_CANDIDATE_LIMIT,
    select: STORE_CATALOG_SELECT,
  })
  const classifications = await loadAppClassifications(prisma, candidates.map((row) => row.id))
  return candidates.filter((row) => {
    const state = appTrustState(presentAppSummary(row, {
      classification: classifications.get(row.id),
      connectionStatuses: [],
      locks: [],
      serverUnreachable: false,
    }))
    return state === 'made' || state === 'reviewed'
  })
}
