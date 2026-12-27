import { JEV_MODEL_ID } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  attributionFromActorContext, catalogContentDigest, evaluateCatalogContent, QueueRetryAfterError,
  type ContentCheckUnit, type DecisionModelClient, type QueueJob,
} from '@nessie/runtime'
import {
  CatalogContentReviewJobSchema, CatalogContentSnapshotSchema,
  CATALOG_CONTENT_RUBRIC_VERSION, CATALOG_CONTENT_SCANNER_VERSION,
} from '@nessie/schemas'

const CHECK_LEASE_MS = 90_000
const MAX_CHECK_ATTEMPTS = 3
const FINAL_STATES = new Set(['clean', 'blocked', 'uncertain', 'oversized'])

export const executeCatalogContentReview = async (
  deps: { prisma: PrismaClient; client?: DecisionModelClient }, job: QueueJob, signal?: AbortSignal,
): Promise<void> => {
  const payload = CatalogContentReviewJobSchema.parse(job.payload)
  const row = await deps.prisma.catalogContentReview.findUnique({ where: { id: payload.reviewId } })
  if (!row || FINAL_STATES.has(row.state) || (row.state === 'unavailable' && row.completedAt)) return
  if (row.scannerVersion !== CATALOG_CONTENT_SCANNER_VERSION || row.rubricVersion !== CATALOG_CONTENT_RUBRIC_VERSION) {
    await deps.prisma.catalogContentReview.updateMany({ where: { id: row.id, state: { notIn: [...FINAL_STATES] } },
      data: { state: 'unavailable', completedAt: new Date(), result: { reason: 'scanner_changed' } } })
    return
  }
  const actor = payload.actorContext
  const operator = actor.actor.actorType === 'user' && row.requestedBy === actor.actor.actorId
    && await deps.prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { superAdmin: true } })
  if (!operator || !operator.superAdmin) {
    await deps.prisma.catalogContentReview.updateMany({ where: { id: row.id, state: { notIn: [...FINAL_STATES] } },
      data: { state: 'unavailable', completedAt: new Date(), result: { reason: 'authority_revoked' } } })
    return
  }
  const token = randomUUID(), now = new Date()
  const claim = await deps.prisma.catalogContentReview.updateMany({ where: { id: row.id,
    state: { in: ['pending', 'checking', 'unavailable'] },
    OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
  }, data: { state: 'checking', leaseToken: token, leaseUntil: new Date(now.getTime() + CHECK_LEASE_MS),
    attempts: { increment: 1 }, completedAt: null } })
  if (!claim.count) throw new QueueRetryAfterError('This content check is already running', CHECK_LEASE_MS,
    { expiresAt: new Date(row.createdAt.getTime() + 60 * 60_000), reason: 'catalog_check_leased' })
  const write = async (data: Prisma.CatalogContentReviewUpdateManyMutationInput): Promise<void> => {
    const result = await deps.prisma.catalogContentReview.updateMany({ where: { id: row.id, leaseToken: token }, data })
    if (!result.count) throw new Error('The content check lease was lost')
  }
  try {
    signal?.throwIfAborted()
    if (!deps.client) throw new Error('The content check service is unavailable')
    const snapshot = CatalogContentSnapshotSchema.parse(row.snapshot)
    if (catalogContentDigest(snapshot) !== row.digest) throw new Error('The content check snapshot changed')
    const usage = attributionFromActorContext({ ...actor, actionContext: { ...actor.actionContext,
      requestId: `catalog-content-review:${row.id}:${row.attempts + 1}` } }, { systemComponent: 'catalog-content-review' })
    const previous = Array.isArray(row.units) ? row.units as ContentCheckUnit[] : []
    const result = await evaluateCatalogContent(snapshot, deps.client, usage, { signal, previous,
      onUnit: async (units) => write({ units: units as Prisma.InputJsonValue,
        leaseUntil: new Date(Date.now() + CHECK_LEASE_MS) }),
    })
    await write({ state: result.state, units: result.units as Prisma.InputJsonValue,
      model: JEV_MODEL_ID, completedAt: new Date(), leaseToken: null, leaseUntil: null,
      result: { complete: result.state === 'clean', digest: row.digest } })
  } catch (error) {
    if (signal?.aborted) {
      await write({ state: 'pending', leaseToken: null, leaseUntil: null, attempts: { decrement: 1 } })
      throw error
    }
    const exhausted = row.attempts + 1 >= MAX_CHECK_ATTEMPTS
    console.warn('[catalog-content-review] check could not finish', {
      reviewId: row.id, attempt: row.attempts + 1, exhausted, error: String(error).slice(0, 500) })
    await write({ state: exhausted ? 'unavailable' : 'pending', leaseToken: null, leaseUntil: null,
      completedAt: exhausted ? new Date() : null, result: { reason: 'service_unavailable' } })
    if (!exhausted) throw new QueueRetryAfterError('The content check will retry', 5000 * 2 ** row.attempts,
      { expiresAt: new Date(row.createdAt.getTime() + 60 * 60_000), reason: 'catalog_check_unavailable' })
  }
}
