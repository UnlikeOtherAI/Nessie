import { randomUUID } from 'node:crypto'
import { Prisma, type McpCatalogEntry, type PrismaClient } from '@prisma/client'
import { parseMcpAppCurationRevisions, serializeMcpAppCurationRevisions } from '@nessie/db'
import {
  AppCurationFieldsSchema, AppCurationWriteSchema, CatalogContentSnapshotSchema,
  type AppCurationRecord, type AppCurationWrite, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  catalogContentDigest, requestCatalogContentReview, requireCleanCatalogContentReview,
  presentCatalogContentReview,
  catalogStructuralFindings,
} from '@nessie/runtime'
import { isManagedIntegrationCatalogRecord } from '../managed-products.js'
import { capturePublicAppContent, sameCapturedContent } from './app-curation-capture.js'
import {
  appClassification, appContentSnapshot, appCurationFields, appReviewMatches, snapshotJson,
} from './app-curation-snapshot.js'

export class AppCurationError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

type Db = Prisma.TransactionClient | PrismaClient

const requireOperator = async (db: Db, actor: AuthorizedActionContext): Promise<void> => {
  const user = actor.actor.actorType === 'user' && await db.user.findUnique({
    where: { id: actor.actor.actorId }, select: { superAdmin: true },
  })
  if (!user || !user.superAdmin) throw new AppCurationError(403, 'Platform superuser access required')
}

/** Curation has no route to private tenant rows, even for a platform superuser. */
const loadApp = async (db: Db, id: string): Promise<McpCatalogEntry> => {
  const row = await db.mcpCatalogEntry.findFirst({ where: { id, organizationId: null, visibility: 'public' },
    include: { integratedProducts: { select: { slug: true } } } })
  if (!row) throw new AppCurationError(404, 'App not found')
  if (isManagedIntegrationCatalogRecord(row, row.integratedProducts.map((product) => product.slug))) {
    throw new AppCurationError(403, 'This app is maintained by its product')
  }
  return row
}

const lockApp = async (tx: Prisma.TransactionClient, id: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM mcp_catalog_entries WHERE id = ${id}::uuid FOR UPDATE`
}

const requireRevision = (row: McpCatalogEntry, revision: number): void => {
  if (row.curationRevision !== revision) throw new AppCurationError(409, 'Someone changed this since you opened it.')
}

const readRecord = async (db: Db, row: McpCatalogEntry): Promise<AppCurationRecord> => {
  const review = row.activeContentReviewId
    ? await db.catalogContentReview.findUnique({ where: { id: row.activeContentReviewId } }) : null
  const pending = parseMcpAppCurationRevisions(row.curationRevisions)
    .filter((entry) => entry.state === 'draft')
    .sort((a, b) => b.revision - a.revision)[0] ?? null
  const checked = pending?.reviewId
    ? await db.catalogContentReview.findUnique({ where: { id: pending.reviewId } }) : null
  const candidateFields = pending ? AppCurationFieldsSchema.parse(
    CatalogContentSnapshotSchema.parse(pending.snapshot).metadata.fields,
  ) : null
  const candidateSnapshot = candidateFields ? appContentSnapshot(row, candidateFields) : null
  const reviewCurrent = checked && candidateSnapshot
    ? appReviewMatches(row, checked, candidateSnapshot) : false
  const contentUnchanged = candidateSnapshot
    ? catalogContentDigest(candidateSnapshot) === catalogContentDigest(appContentSnapshot(row)) : false
  const currentCandidate = pending?.revision === row.curationRevision
  return {
    appId: row.id, revision: row.curationRevision, fields: appCurationFields(row),
    classification: appClassification(row, review), review: review ? presentCatalogContentReview(review) : null,
    reviewCurrent: appReviewMatches(row, review),
    candidate: pending && candidateFields ? {
      id: pending.id, revision: pending.revision, fields: candidateFields,
      classification: pending.classification as AppCurationRecord['classification'],
      review: checked ? presentCatalogContentReview(checked) : null, reviewCurrent: Boolean(reviewCurrent),
      canApply: currentCandidate && (contentUnchanged && pending.classification !== 'checked'
        || Boolean(reviewCurrent && checked?.state === 'clean')),
    } : null,
  }
}

export const getAppCuration = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
): Promise<AppCurationRecord> => {
  await requireOperator(prisma, actor)
  return readRecord(prisma, await loadApp(prisma, id))
}

/** Immutable candidates keep live content intact. A changed description cannot be applied without a check. */
export const saveAppCuration = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string, raw: AppCurationWrite, check = false,
): Promise<AppCurationRecord> => {
  const input = AppCurationWriteSchema.parse(raw)
  await requireOperator(prisma, actor)
  const before = await loadApp(prisma, id)
  requireRevision(before, input.revision)
  const requestedCheck = check || input.classification === 'checked'
  const captured = requestedCheck
    ? await capturePublicAppContent(prisma, actor, before) : null
  return prisma.$transaction(async (tx) => {
    await lockApp(tx, id)
    await requireOperator(tx, actor)
    let row = await loadApp(tx, id)
    requireRevision(row, input.revision)
    // Discovery happened outside the transaction; refuse applying its evidence after concurrent configuration edits.
    if (captured && !sameCapturedContent(appContentSnapshot(before).metadata.configuration,
      appContentSnapshot(row).metadata.configuration)) throw new AppCurationError(409, 'App configuration changed. Reload it.')
    // A failed explicit refresh must never check new edits against an older complete advertisement.
    if (requestedCheck) row = await tx.mcpCatalogEntry.update({ where: { id }, data: {
      contentCapabilitySnapshot: captured ? captured as Prisma.InputJsonValue : Prisma.DbNull,
      ...(!captured ? { activeContentReviewId: null, endorsedDigest: null } : {}),
    } })
    const fields = AppCurationFieldsSchema.strip().parse(input)
    const snapshot = appContentSnapshot(row, fields)
    if (catalogStructuralFindings(snapshot).some((finding) => finding.criterion === 'secret.material')) {
      throw new AppCurationError(400, 'Remove credential contents before saving these changes.')
    }
    const digest = catalogContentDigest(snapshot)
    const review = requestedCheck
      ? await requestCatalogContentReview(tx, actor, { subjectId: id, snapshot }) : null
    const candidate = {
      id: randomUUID(),
      revision: row.curationRevision + 1,
      snapshot: snapshotJson(snapshot) as Prisma.JsonValue,
      digest,
      classification: input.classification,
      reviewId: review?.id ?? null,
      state: 'draft',
      createdBy: actor.actor.actorId,
      createdAt: new Date().toISOString(),
      appliedAt: null,
    }
    const nextRevisions = [
      ...parseMcpAppCurationRevisions(row.curationRevisions).map((entry) =>
        entry.state === 'draft' ? { ...entry, state: 'superseded' } : entry,
      ),
      candidate,
    ]
    row = await tx.mcpCatalogEntry.update({
      where: { id },
      data: {
        curationRevision: candidate.revision,
        curationRevisions: serializeMcpAppCurationRevisions(nextRevisions),
      },
    })
    await tx.catalogCurationAudit.create({ data: { subjectKind: 'mcp_app', subjectId: id,
      actorId: actor.actor.actorId, action: review ? 'save_and_check' : 'save',
      details: { candidateId: candidate.id, digest, classification: input.classification },
    } })
    return readRecord(tx, row)
  })
}

/** Matching candidates, configuration and scanner evidence are locked and applied together. */
export const applyAppCuration = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string, candidateId: string, revision: number,
): Promise<AppCurationRecord> => prisma.$transaction(async (tx) => {
  await lockApp(tx, id)
  await requireOperator(tx, actor)
  let row = await loadApp(tx, id)
  requireRevision(row, revision)
  const existingRevisions = parseMcpAppCurationRevisions(row.curationRevisions)
  const candidate = existingRevisions.find(
    (entry) => entry.id === candidateId && entry.revision === revision && entry.state === 'draft',
  ) ?? null
  if (!candidate) throw new AppCurationError(409, 'These changes are no longer current. Reload the app.')
  const saved = CatalogContentSnapshotSchema.parse(candidate.snapshot)
  const fields = AppCurationFieldsSchema.parse(saved.metadata.fields)
  const snapshot = appContentSnapshot(row, fields)
  const digest = catalogContentDigest(snapshot)
  if (digest !== candidate.digest) throw new AppCurationError(409, 'The app changed after these changes were checked.')
  const contentUnchanged = digest === catalogContentDigest(appContentSnapshot(row))
  if ((!contentUnchanged || candidate.classification === 'checked') && !snapshot.dependenciesComplete) {
    throw new AppCurationError(409, 'Complete app instructions are not available to check.')
  }
  const review = contentUnchanged && candidate.classification !== 'checked'
    ? null : await requireCleanCatalogContentReview(tx, { subjectId: id, snapshot, reviewId: candidate.reviewId })
  if (!contentUnchanged && !review) throw new AppCurationError(409, 'Check these changes before applying them.')
  const appliedAt = new Date().toISOString()
  const nextRevisions = existingRevisions.map((entry) =>
    entry.id === candidate.id ? { ...entry, state: 'applied', appliedAt } : entry,
  )
  row = await tx.mcpCatalogEntry.update({ where: { id }, data: {
    ...fields, label: fields.displayName,
    curatedFields: [...new Set([...row.curatedFields, ...Object.keys(fields), 'label'])],
    contentOrigin: candidate.classification === 'nessie_made' ? 'nessie' : 'community',
    endorsedDigest: candidate.classification === 'nessie_approved' ? digest : null,
    activeContentReviewId: candidate.classification === 'public_unverified'
      ? null : review?.id ?? row.activeContentReviewId, curationRevision: { increment: 1 },
    curationRevisions: serializeMcpAppCurationRevisions(nextRevisions),
  } })
  await tx.catalogCurationAudit.create({ data: { subjectKind: 'mcp_app', subjectId: id,
    actorId: actor.actor.actorId, action: 'apply', details: { candidateId, digest, classification: candidate.classification },
  } })
  return readRecord(tx, row)
})
