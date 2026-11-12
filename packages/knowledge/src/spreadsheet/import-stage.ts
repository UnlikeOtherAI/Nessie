import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { enqueueQueueJob, resolveKnowledgeSpaceTeamId } from '@nessie/db'
import { knowledgeCreationHashes, knowledgeTransformationKey, lockKnowledgeCreation } from '../creation-receipt.js'
import { fetchPage } from '../native-page-read.js'
import { lockKnowledgeTransformationSource, type KnowledgeTransformationSource } from '../transformation-source.js'
import type { KnowledgePageRecord } from '../types.js'
import { createEmptyWorkbook } from './engine.js'
import { writeSpreadsheetHead } from './create.js'
import { captureSpreadsheetInferenceOrigin, spreadsheetInferenceScope } from './inference-origin.js'
import { invalidRequest, tooLarge } from './errors.js'
import { inspectUpload, type ImportSpreadsheetInput, type XlsxImportWarning } from './import.js'
import { readSpreadsheetImportBytes } from './import-bytes.js'
import type { SpreadsheetServiceDeps, SpreadsheetWriteActor } from './deps.js'
import type { LedgerAttribution } from '@nessie/runtime'

type Staged = { page: KnowledgePageRecord; attachmentId: string; warnings: XlsxImportWarning[] }
class ReplayedImport extends Error {
  constructor(readonly result: Staged) { super('Import already committed') }
}

/** Upload, page, head, creation receipt and parse intent commit together. No visible headless intermediate state. */
export const stageSpreadsheetImport = async (
  deps: SpreadsheetServiceDeps, input: ImportSpreadsheetInput,
): Promise<Staged> => {
  const { warnings } = inspectUpload(input.filename, input.bytes)
  const createPage = deps.createPageInTransaction
  if (!createPage) throw new Error('Spreadsheet import requires the transactional knowledge writer')
  const teamId = await resolveKnowledgeSpaceTeamId(deps.prisma, input)
  if (!teamId) throw invalidRequest('The destination has no selected team')
  const body = { operation: 'spreadsheet-import', title: input.title, filename: input.filename,
    parentPageId: input.parentPageId ?? null, taskId: input.taskId ?? null,
    digest: createHash('sha256').update(input.bytes).digest('hex'), source: input.source ?? null }
  const hashes = knowledgeCreationHashes(body)
  const scope = { organizationId: input.organizationId.toLowerCase(), teamId: teamId.toLowerCase(),
    spaceId: input.spaceId.toLowerCase(),
    actorType: input.actor.type, actorId: input.actor.id,
    key: input.creationKey?.toLowerCase() ?? knowledgeTransformationKey(body) }
  let result: Staged | undefined
  try {
    await deps.fileService.store({
      attribution: input.attribution, body: Readable.from([input.bytes]), filename: input.filename,
      mime: 'application/octet-stream', organizationId: input.organizationId,
      scope: { projectId: input.projectId, teamId, spaceId: input.spaceId },
      uploaderId: input.actor.type === 'user' ? input.actor.id : null,
      onStored: async (tx, attachment) => {
        await lockKnowledgeCreation(tx, scope)
        if (input.source) await lockKnowledgeTransformationSource(tx, input.organizationId, input.source)
        await input.revalidate?.()
        const existing = await tx.knowledgePageCreationReceipt.findFirst({ where: scope })
        if (existing) {
          if (existing.inputHash !== hashes.inputHash) throw invalidRequest('This import key belongs to another upload')
          const page = existing.pageId ? await fetchPage(tx, input.organizationId, existing.pageId) : null
          const job = page ? await tx.attachment.findFirst({ where: { knowledgePageId: page.id,
            organizationId: input.organizationId, mime: 'application/octet-stream' }, orderBy: { createdAt: 'asc' } }) : null
          if (!page || page.status === 'archived' || !job) throw invalidRequest('The imported spreadsheet is no longer available')
          throw new ReplayedImport({ page, attachmentId: job.id, warnings })
        }
        const disclosure = input.source?.disclosure ?? input.disclosure
        const page = await createPage(tx, {
          organizationId: input.organizationId, projectId: input.projectId, spaceId: input.spaceId,
          title: input.title, kind: 'spreadsheet', authorId: input.actor.id, authorType: input.actor.type,
          createdBy: input.createdBy, origin: 'import', trust: 'unverified_import',
          parentPageId: input.parentPageId ?? null, taskId: input.taskId ?? null,
          ...disclosure, metadataDisclosure: disclosure,
        })
        await writeSpreadsheetHead(tx, {
          pageId: page.id, organizationId: input.organizationId, workbook: createEmptyWorkbook('Sheet1'),
          inferenceOrigin: captureSpreadsheetInferenceOrigin({ attribution: input.attribution, actor: input.actor,
            page: await spreadsheetInferenceScope(tx, page), seq: 0 }),
        })
        await tx.attachment.update({ where: { id: attachment.id }, data: { knowledgePageId: page.id } })
        await tx.knowledgePageCreationReceipt.create({ data: { ...scope, ...hashes,
          pageId: page.id, parentPageId: page.parentPageId, createdRevision: page.revision,
          createdVersionId: page.latestVersion?.id ?? null } })
        await enqueueQueueJob(tx, {
          idempotencyKey: `sheet-import:${page.id}:${attachment.id}`, topic: 'spreadsheet.import',
          payload: { organizationId: input.organizationId, pageId: page.id, attachmentId: attachment.id,
            filename: input.filename, actorId: input.actor.id, actorType: input.actor.type },
        })
        result = { page, attachmentId: attachment.id, warnings }
      },
    })
  } catch (error) {
    if (error instanceof ReplayedImport) return error.result
    throw error
  }
  if (!result) throw new Error('Import creation did not commit')
  return result
}

export type ConvertFileInput = {
  organizationId: string; pageId: string; actor: SpreadsheetWriteActor; attribution: LedgerAttribution; title?: string
  source: KnowledgeTransformationSource; revalidate: () => Promise<void>; creationKey?: string
}

/** Conversion reads exactly the version admitted by the caller, never a newly selected latest version. */
export const stageFileConversion = async (deps: SpreadsheetServiceDeps, input: ConvertFileInput): Promise<Staged & {
  filename: string
}> => {
  const page = await fetchPage(deps.prisma, input.organizationId, input.pageId)
  if (!page || page.kind !== 'file' || page.id !== input.source.pageId || page.revision !== input.source.revision) {
    throw invalidRequest('Source file changed; open it again before converting')
  }
  const attachment = await deps.prisma.attachment.findFirst({ where: {
    id: input.source.attachmentId, organizationId: input.organizationId,
  }, select: { filename: true, mime: true, sizeBytes: true } })
  if (!attachment) throw invalidRequest('That file has no stored bytes')
  // Refuse known oversized metadata before storage is opened; the reader also bounds dishonest metadata.
  const { SPREADSHEET_IMPORT_LIMITS } = await import('./import.js')
  const declaredXlsx = /\.xlsx$/iu.test(attachment.filename)
    || attachment.mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const metadataCap = declaredXlsx ? SPREADSHEET_IMPORT_LIMITS.maxImportBytes : SPREADSHEET_IMPORT_LIMITS.maxCsvBytes
  if (attachment.sizeBytes > BigInt(metadataCap)) {
    throw tooLarge('That workbook is too large to import')
  }
  const opened = await deps.fileService.openStream(input.source.attachmentId, input.organizationId)
  if (!opened) throw invalidRequest('That file could not be read')
  const bytes = await readSpreadsheetImportBytes(opened.stream, attachment.sizeBytes)
  const staged = await stageSpreadsheetImport(deps, {
    ...input, spaceId: page.spaceId, projectId: page.projectId, title: input.title ?? page.title,
    filename: attachment.filename, bytes, parentPageId: page.parentPageId, taskId: page.taskId,
    createdBy: input.actor.id,
  })
  return { ...staged, filename: attachment.filename }
}
