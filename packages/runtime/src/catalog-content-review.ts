import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  CatalogContentReviewJobSchema, CatalogContentReviewSchema, CatalogContentSnapshotSchema,
  CATALOG_CONTENT_REVIEW_TOPIC, CATALOG_CONTENT_RUBRIC_VERSION, CATALOG_CONTENT_SCANNER_VERSION,
  type AuthorizedActionContext, type CatalogContentSnapshot,
} from '@nessie/schemas'
import { hashJsonValue } from './json-fingerprint.js'
import { catalogContentFitsOneCheck, catalogStructuralFindings } from './catalog-content-evaluation.js'

export class CatalogContentReviewError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export const catalogContentDigest = (raw: CatalogContentSnapshot): string => {
  const snapshot = CatalogContentSnapshotSchema.parse(raw)
  return hashJsonValue({ ...snapshot, documents: [...snapshot.documents].sort((a, b) =>
    a.path === b.path ? 0 : a.path < b.path ? -1 : 1) })
}

export const presentCatalogContentReview = (row: {
  id: string; subjectKind: string; subjectId: string; digest: string; scannerVersion: number;
  rubricVersion: number; state: string; model: string | null; units: unknown;
  createdAt: Date; completedAt: Date | null;
}) => CatalogContentReviewSchema.parse({ ...row,
  createdAt: row.createdAt.toISOString(), completedAt: row.completedAt?.toISOString() ?? null,
})

/** The caller holds its subject lock; requesting the check and its durable wake commit together. */
export const requestCatalogContentReview = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  input: { subjectId: string; snapshot: CatalogContentSnapshot },
) => {
  const operator = actor.actor.actorType === 'user' && await tx.user.findUnique({
    where: { id: actor.actor.actorId }, select: { superAdmin: true },
  })
  if (!operator || !operator.superAdmin) throw new CatalogContentReviewError(403, 'Platform superuser access required')
  const snapshot = CatalogContentSnapshotSchema.parse(input.snapshot)
  if (catalogStructuralFindings(snapshot).some((finding) => finding.criterion === 'secret.material')) {
    throw new CatalogContentReviewError(400, 'Remove credential contents before checking this material')
  }
  const digest = catalogContentDigest(snapshot)
  const requestKey = `${input.subjectId}:${digest}:${actor.actionContext.requestId}`
  const review = await tx.catalogContentReview.upsert({ where: { requestKey }, update: {}, create: {
    requestKey, subjectId: input.subjectId, subjectKind: snapshot.subjectKind, digest,
    snapshot: snapshot as Prisma.InputJsonValue, requestedBy: actor.actor.actorId,
    scannerVersion: CATALOG_CONTENT_SCANNER_VERSION, rubricVersion: CATALOG_CONTENT_RUBRIC_VERSION,
  } })
  await enqueueQueueJob(tx, { topic: CATALOG_CONTENT_REVIEW_TOPIC, idempotencyKey: `catalog-check:${review.id}`,
    payload: CatalogContentReviewJobSchema.parse({ reviewId: review.id, actorContext: actor }) })
  return presentCatalogContentReview(review)
}

/** Publication and application recheck the current complete content inside their write transaction. */
export const requireCleanCatalogContentReview = async (
  tx: Prisma.TransactionClient | PrismaClient,
  input: { subjectId: string; snapshot: CatalogContentSnapshot; reviewId?: string | null },
) => {
  const digest = catalogContentDigest(input.snapshot)
  const review = await tx.catalogContentReview.findFirst({ where: {
    ...(input.reviewId ? { id: input.reviewId } : {}), subjectId: input.subjectId,
    subjectKind: input.snapshot.subjectKind, digest, state: 'clean',
    scannerVersion: CATALOG_CONTENT_SCANNER_VERSION, rubricVersion: CATALOG_CONTENT_RUBRIC_VERSION,
  }, orderBy: { createdAt: 'desc' } })
  if (!review) throw new CatalogContentReviewError(409, 'This version needs a complete successful check before it can be applied')
  return review
}

/**
 * A superuser approved this exact content after a finished check could not
 * decide. Approval settles doubt or an outage. It never overrides a hazard: a
 * blocked check, a structural finding or a bundle too large to check refuses it.
 */
export const requireApprovedCatalogContentReview = async (
  tx: Prisma.TransactionClient | PrismaClient,
  input: { subjectId: string; snapshot: CatalogContentSnapshot; reviewId?: string | null },
) => {
  const subject = { subjectId: input.subjectId, subjectKind: input.snapshot.subjectKind,
    digest: catalogContentDigest(input.snapshot), scannerVersion: CATALOG_CONTENT_SCANNER_VERSION,
    rubricVersion: CATALOG_CONTENT_RUBRIC_VERSION }
  const refused = catalogStructuralFindings(input.snapshot).length > 0 || !catalogContentFitsOneCheck(input.snapshot)
    || await tx.catalogContentReview.findFirst({ where: { ...subject, state: { in: ['blocked', 'oversized'] } } })
  if (refused) {
    throw new CatalogContentReviewError(409, 'The check found a problem in this version. Approval cannot override it')
  }
  const review = await tx.catalogContentReview.findFirst({ where: { ...subject,
    ...(input.reviewId ? { id: input.reviewId } : {}), completedAt: { not: null },
    state: { in: ['clean', 'uncertain', 'unavailable'] },
  }, orderBy: { createdAt: 'desc' } })
  if (!review) throw new CatalogContentReviewError(409, 'Check this version before publishing it on approval')
  return review
}
