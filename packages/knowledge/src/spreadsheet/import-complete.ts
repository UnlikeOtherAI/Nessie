import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { Prisma } from '@prisma/client'
import type { LedgerAttribution } from '@nessie/runtime'
import { canonicalHash, projectWorkbook } from '@nessie/spreadsheet'
import { spreadsheetClientOpId } from './agent-tools.js'
import { engineVersion, exportXlsxBytes } from './engine.js'
import { invalidRequest } from './errors.js'
import { lockSpreadsheetPage, loadHead } from './head.js'
import { SPREADSHEET_XLSX_MIME } from './snapshot.js'
import { toSpreadsheetActor, type SpreadsheetServiceDeps, type SpreadsheetWriteActor } from './deps.js'
import { readSpreadsheetInferenceOrigin, spreadsheetInferenceScope } from './inference-origin.js'
import { readSpreadsheetImportBytes } from './import-bytes.js'
import { ensureImportEngineRendition, hasImportEngineRendition } from './import-rendition.js'
import { workbookFromUpload, type XlsxImportWarning } from './import.js'

class ImportedAlready extends Error {
  constructor(readonly versionId: string) { super('Import already committed') }
}

/** Worker-only parse; the batch, rendition version and head commit with the rendition's storage ownership. */
export const completeSpreadsheetImport = async (deps: SpreadsheetServiceDeps, input: {
  organizationId: string; pageId: string; attachmentId: string; filename: string
  actor: SpreadsheetWriteActor; attribution: LedgerAttribution
}): Promise<{ versionId: string; warnings: XlsxImportWarning[] }> => {
  const writeVersion = deps.addSpreadsheetVersionInTransaction
  if (!writeVersion) throw new Error('Spreadsheet import requires the transactional version writer')
  const clientOpId = spreadsheetClientOpId(`import:${input.attachmentId}`)
  // The exact import receipt is the journal batch and its original snapshot pointer.
  const previous = await deps.prisma.spreadsheetOpBatch.findFirst({ where: {
    pageId: input.pageId, organizationId: input.organizationId, clientOpId, actorId: input.actor.id,
  }, select: { summary: true } })
  const priorVersion = previous?.summary && typeof previous.summary === 'object' && !Array.isArray(previous.summary)
    ? previous.summary['importVersionId'] : null
  if (typeof priorVersion === 'string' && await hasImportEngineRendition(deps, { ...input, versionId: priorVersion })) {
    return { versionId: priorVersion, warnings: [] }
  }
  const opened = await deps.fileService.openStream(input.attachmentId, input.organizationId)
  if (!opened) throw invalidRequest('The uploaded file could not be read', { pageId: input.pageId })
  const bytesIn = await readSpreadsheetImportBytes(opened.stream, opened.attachment.sizeBytes)
  const { workbook, warnings } = workbookFromUpload(input.filename, bytesIn)
  const bytes = Buffer.from(workbook.model.toBytes())
  if (typeof priorVersion === 'string') {
    await ensureImportEngineRendition(deps, { ...input, versionId: priorVersion, bytes })
    return { versionId: priorVersion, warnings }
  }
  const xlsx = exportXlsxBytes(workbook)
  const body = projectWorkbook(workbook.model)
  const sourceContentHash = canonicalHash(workbook.model)
  const sheetNames = workbook.model.sheets().map(sheet => sheet.name)
  const page = await deps.prisma.knowledgePage.findFirstOrThrow({ where: {
    id: input.pageId, organizationId: input.organizationId, deletedAt: null, status: { not: 'archived' },
  } })
  if (previous) {
    // Older workers saved the rendition separately. Its canonical content hash
    // identifies an already finished snapshot without creating another version.
    const recovered = await deps.prisma.$transaction(async tx => {
      await lockSpreadsheetPage(tx as never, input.pageId)
      const batch = await tx.spreadsheetOpBatch.findFirst({ where: {
        pageId: input.pageId, clientOpId, actorId: input.actor.id, seq: 1n, structuralKind: 'restore',
      } })
      if (!batch) return null
      const saved = await tx.knowledgePageVersion.findFirst({ where: {
        pageId: input.pageId, sourceContentHash, attachmentId: { not: null }, authorId: input.actor.id,
      }, orderBy: { versionNumber: 'asc' }, select: { id: true } })
      if (!saved) return null
      const summary = batch.summary
      await tx.spreadsheetOpBatch.update({ where: { id: batch.id }, data: { summary: {
        ...(summary && typeof summary === 'object' && !Array.isArray(summary) ? summary : {}), importVersionId: saved.id,
      } } })
      return saved.id
    })
    if (recovered) {
      await ensureImportEngineRendition(deps, { ...input, versionId: recovered, bytes })
      return { versionId: recovered, warnings }
    }
  }
  let versionId: string | undefined
  try {
    await deps.fileService.store({ organizationId: input.organizationId, attribution: input.attribution,
      uploaderId: input.actor.type === 'user' ? input.actor.id : null, filename: `${page.title}.xlsx`,
      mime: SPREADSHEET_XLSX_MIME, body: Readable.from([xlsx]),
      scope: { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
      onStored: async (tx, attachment) => {
        await lockSpreadsheetPage(tx as never, input.pageId)
        const head = await loadHead(tx as never, input.organizationId, input.pageId)
        const existing = await tx.spreadsheetOpBatch.findFirst({ where: {
          pageId: input.pageId, clientOpId, actorId: input.actor.id,
        } })
        const value = existing?.summary
        const saved = value && typeof value === 'object' && !Array.isArray(value) ? value['importVersionId'] : null
        if (typeof saved === 'string') throw new ImportedAlready(saved)
        // Old queued parses may have committed the restore marker before their snapshot.
        // Complete that exact marker without replaying it or overwriting later edits.
        const recovering = existing?.seq === 1n && existing.structuralKind === 'restore'
        if (head.headSeq !== 0n && !recovering) {
          throw invalidRequest('The staged spreadsheet changed before its import was parsed')
        }
        const current = await tx.knowledgePage.findFirstOrThrow({ where: {
          id: input.pageId, organizationId: input.organizationId, deletedAt: null, status: { not: 'archived' },
        } })
        const origin = head.headSeq <= 1n ? readSpreadsheetInferenceOrigin(head.inferenceOrigin,
          await spreadsheetInferenceScope(tx, current), Number(head.headSeq)) : undefined
        if (origin && (input.actor.type === 'user' ? origin.userId !== input.actor.id : origin.agentId !== input.actor.id)) {
          throw new Error('Spreadsheet import origin does not match its admitted author')
        }
        const version = await writeVersion(tx, {
          organizationId: input.organizationId, pageId: input.pageId, attachmentId: attachment.id,
          authorId: input.actor.id, authorType: input.actor.type, changeComment: `import: ${input.filename}`,
          origin: 'import', trust: 'unverified_import', body, sourceContentHash, inferenceOrigin: origin ?? null,
        })
        if (!version) throw invalidRequest('The imported spreadsheet is no longer available')
        versionId = version.id
        if (existing) await tx.spreadsheetOpBatch.update({ where: { id: existing.id }, data: {
          summary: { ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}),
            importVersionId: version.id },
        } })
        else await tx.spreadsheetOpBatch.create({ data: {
          pageId: input.pageId, organizationId: input.organizationId, seq: 1n, baseSeq: 0n, clientOpId,
          actorType: input.actor.type, actorId: input.actor.id, agentId: input.actor.agentId ?? null,
          engineVersion: engineVersion(), diffs: Buffer.alloc(0), structuralKind: 'restore', sheetIndexes: [], cellCount: 0,
          summary: { structuralKind: 'restore', sheetIndexes: [], cellCount: 0, touched: [], importVersionId: version.id },
        } })
        if (existing) {
          if (head.snapshotSeq < 1n) await tx.spreadsheetHead.update({ where: { pageId: input.pageId }, data: {
            snapshotSeq: 1n, snapshotVersionId: version.id,
          } })
        } else await tx.spreadsheetHead.update({ where: { pageId: input.pageId }, data: {
          headSeq: 1n, hotSnapshot: bytes, hotSnapshotSeq: 1n, snapshotSeq: 1n, snapshotVersionId: version.id,
          inferenceOrigin: origin
            ? { organizationId: input.organizationId, seq: 1, origin } as Prisma.InputJsonValue : Prisma.DbNull,
          engineVersion: engineVersion(), sheetNames, batchesSinceSnapshot: 0, lastOpAt: new Date(),
        } })
      },
    })
  } catch (error) {
    if (error instanceof ImportedAlready) {
      await ensureImportEngineRendition(deps, { ...input, versionId: error.versionId, bytes })
      return { versionId: error.versionId, warnings }
    }
    throw error
  }
  if (!versionId) throw new Error('Import did not commit its version')
  await ensureImportEngineRendition(deps, { ...input, versionId, bytes })
  deps.cache.set(input.pageId, { workbook, seq: 1, engineVersion: engineVersion(), bytes: bytes.length })
  await deps.publish?.('sheet.ops', { pageId: input.pageId, organizationId: input.organizationId, data: {
    batchId: randomUUID(), pageId: input.pageId, seq: 1, baseSeq: 0, clientOpId,
    actor: toSpreadsheetActor(input.actor), engineVersion: engineVersion(), diffs: null,
    structuralKind: 'restore', sheetIndexes: [], cellCount: 0, createdAt: new Date().toISOString(),
  } })
  return { versionId, warnings }
}
