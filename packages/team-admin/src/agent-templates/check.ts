import type { Prisma, PrismaClient } from '@prisma/client'
import { catalogContentDigest, CatalogContentReviewError, requestCatalogContentReview } from '@nessie/runtime'
import {
  CATALOG_CONTENT_RUBRIC_VERSION,
  CATALOG_CONTENT_SCANNER_VERSION,
  CatalogContentReviewSchema,
  type AuthorizedActionContext,
  type CatalogContentReviewRecord,
} from '@nessie/schemas'
import { type AgentPackage } from '@nessie/schemas/agent-packages'

import { agentPackageDigest, agentPackageParts, checkedTextPath, type AgentPackagePart } from './review.js'

/*
 * The safety check of a whole package, over the parts it is checked as
 * (`review.ts`). Each part is an ordinary content review of the template, so
 * a part an edit did not touch keeps the clean check it already has. A
 * package is checked when every part has a review, and clean only when every
 * part's is.
 */

type Db = PrismaClient | Prisma.TransactionClient
type Review = Prisma.CatalogContentReviewGetPayload<Record<string, never>>

const SUBJECT_KIND = 'agent_package'

/** The newest review of each part, by the part's id; a part nobody asked about is absent. */
const latestReviews = async (
  db: Db,
  templateId: string,
  parts: readonly AgentPackagePart[],
): Promise<Map<string, Review>> => {
  const digests = new Map(parts.map((part) => [catalogContentDigest(part.snapshot), part.id]))
  const rows = await db.catalogContentReview.findMany({
    orderBy: { createdAt: 'desc' },
    where: { digest: { in: [...digests.keys()] }, subjectId: templateId, subjectKind: SUBJECT_KIND },
  })
  const latest = new Map<string, Review>()
  for (const row of rows) {
    const part = digests.get(row.digest)
    if (part && !latest.has(part)) latest.set(part, row)
  }
  return latest
}

const isCurrentClean = (review: Review | undefined): boolean => review?.state === 'clean'
  && review.scannerVersion === CATALOG_CONTENT_SCANNER_VERSION
  && review.rubricVersion === CATALOG_CONTENT_RUBRIC_VERSION

/**
 * Asks for the check of every part that has no clean one. The caller holds
 * the template's row lock; each request and its wake commit with it.
 */
export const requestPackageCheck = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  templateId: string,
  pkg: AgentPackage,
): Promise<void> => {
  const parts = agentPackageParts(pkg)
  const latest = await latestReviews(tx, templateId, parts)
  for (const part of parts) {
    if (isCurrentClean(latest.get(part.id))) continue
    await requestCatalogContentReview(tx, actor, { snapshot: part.snapshot, subjectId: templateId })
  }
}

/** The clean check of every part, read again where the package is published; refuses when any part lacks one. */
export const requireCleanPackageCheck = async (
  tx: Prisma.TransactionClient,
  templateId: string,
  pkg: AgentPackage,
): Promise<{ reviewId: string }> => {
  const parts = agentPackageParts(pkg)
  const latest = await latestReviews(tx, templateId, parts)
  const clean = parts.map((part) => latest.get(part.id))
  if (!clean.every(isCurrentClean)) {
    throw new CatalogContentReviewError(409, 'This version needs a complete successful check before it can be applied')
  }
  return { reviewId: (clean[0] as Review).id }
}

/** The worst first: what the page says about the package as a whole. */
const STATE_ORDER = ['blocked', 'oversized', 'uncertain', 'unavailable', 'checking', 'pending', 'clean'] as const

type Unit = CatalogContentReviewRecord['units'][number]

/**
 * The check of a package as one record: its state is its worst part's, and
 * every finding is named by the text it is in. Null until every part has been
 * asked about, which is what "needs a check" means.
 */
export const readPackageCheck = async (
  db: Db,
  templateId: string,
  pkg: AgentPackage,
): Promise<CatalogContentReviewRecord | null> => {
  const parts = agentPackageParts(pkg)
  const latest = await latestReviews(db, templateId, parts)
  const reviews = parts.map((part) => latest.get(part.id))
  if (reviews.length === 0 || reviews.some((review) => !review)) return null
  const found = reviews as Review[]
  const state = STATE_ORDER.find((candidate) => found.some((review) => review.state === candidate)) ?? 'pending'
  const units = new Map<string, Unit>()
  for (const [index, review] of found.entries()) {
    const part = parts[index] as AgentPackagePart
    for (const unit of CatalogContentReviewSchema.shape.units.parse(review.units)) {
      // A part's own verdict is named by the part; a piece of a long text answers for the whole text.
      const path = unit.path === 'bundle' ? part.id : checkedTextPath(unit.path)
      const known = units.get(path)
      const worse = !known || STATE_ORDER.indexOf(unit.state as never) < STATE_ORDER.indexOf(known.state as never)
      if (worse) {
        units.set(path, {
          path, state: unit.state, ...(unit.criterion ? { criterion: unit.criterion } : {}),
          // An offset into a piece is not an offset into the text.
          ...(path === unit.path && unit.start !== undefined && unit.end !== undefined
            ? { end: unit.end, start: unit.start } : {}),
        })
      }
    }
  }
  const complete = found.every((review) => review.completedAt)
  const first = found[0] as Review
  return CatalogContentReviewSchema.parse({
    completedAt: complete
      ? new Date(Math.max(...found.map((review) => (review.completedAt as Date).getTime()))).toISOString() : null,
    createdAt: new Date(Math.min(...found.map((review) => review.createdAt.getTime()))).toISOString(),
    digest: agentPackageDigest(pkg),
    id: first.id,
    model: found.find((review) => review.model)?.model ?? null,
    rubricVersion: first.rubricVersion,
    scannerVersion: first.scannerVersion,
    state,
    subjectId: templateId,
    subjectKind: SUBJECT_KIND,
    units: [...units.values()],
  })
}
