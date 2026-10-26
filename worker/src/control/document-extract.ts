import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerIdentityService } from '@nessie/runtime'
import { documentSourceKey, documentTextSections } from '@nessie/knowledge'
import { DOCUMENT_MAX_CHARACTERS, DOCUMENT_READER_REVISION, DOCUMENT_SOURCE_MAX_BYTES, type DocumentExtractJobPayload } from '@nessie/schemas'
import { withDocumentFile } from '../documents/source.js'
import { readDocumentInSections } from '../documents/section-reader.js'
import { isStreamingSpreadsheet } from '../documents/spreadsheet-xml.js'
import { assertDocumentRequestActive, DocumentRequestStopped, documentSectionOcr } from '../documents/section-source-access.js'
import { recoverPreparedDocumentIndexes } from '../documents/index-recovery.js'

type Dependencies = { prisma: PrismaClient; fileService: FileService;
  ledgerIdentity?: LedgerIdentityService | null; signal?: AbortSignal }

/** Queue leases own retries; acknowledged pages/batches survive crashes and are never thrown away. */
export const executeDocumentExtractJob = async (
  deps: Dependencies, payload: DocumentExtractJobPayload,
): Promise<void> => {
  const { prisma } = deps
  const extraction = await prisma.documentExtraction.findFirst({
    where: { id: payload.extractionId, organizationId: payload.organizationId }, include: { attachment: true },
  })
  if (!extraction) return
  if (extraction.status === 'ready') {
    await recoverPreparedDocumentIndexes(prisma, payload, extraction.attachmentId)
    return
  }
  const file = extraction.attachment
  const claimToken = randomUUID()
  await prisma.documentExtraction.update({ where: { id: extraction.id }, data: { claimToken, status: 'processing', error: null } })
  const fence = async (): Promise<void> => {
    await assertDocumentRequestActive(prisma, payload)
    const current = await prisma.documentExtraction.count({ where: { id: extraction.id, claimToken } })
    if (!current) throw new Error('Document preparation continued on another worker.')
  }
  let count = extraction.totalSections
  let offset = (await prisma.documentSection.findFirst({ where: { extractionId: extraction.id },
    orderBy: { sectionIndex: 'desc' }, select: { endOffset: true } }))?.endOffset ?? 0
  const save = async (
    sections: Array<{ sectionIndex: number; pageNumber: number | null; startOffset: number;
      endOffset: number; content: string; contentHash: string }>, processedPages?: number,
  ): Promise<void> => {
    await prisma.$transaction(async tx => {
      const updated = await tx.documentExtraction.updateMany({ where: { id: extraction.id, claimToken },
        data: { totalSections: count, ...(processedPages === undefined ? {} : { processedPages }) } })
      if (!updated.count) throw new Error('Document preparation continued on another worker.')
      if (sections.length) await tx.documentSection.createMany({
        data: sections.map(section => ({ ...section, extractionId: extraction.id })), skipDuplicates: true,
      })
    })
  }
  try {
    if (file.organizationId !== payload.organizationId || documentSourceKey(file) !== extraction.sourceKey) {
      throw new Error('Document source changed; prepare its current version.')
    }
    if (isStreamingSpreadsheet(file.filename, file.mime) && extraction.revision !== DOCUMENT_READER_REVISION) {
      throw new Error('This spreadsheet preview uses an older reader. Reopen the document to prepare its current preview.')
    }
    const opened = await deps.fileService.openStream(file.id, file.organizationId)
    if (!opened) throw new Error('Stored document bytes are unavailable.')
    const recognize = documentSectionOcr(prisma, payload, file.id, deps.ledgerIdentity, deps.signal)
    await withDocumentFile(opened.stream, DOCUMENT_SOURCE_MAX_BYTES, path => readDocumentInSections({
      path, filename: file.filename, mime: file.mime,
      startPage: extraction.processedPages, skipSections: extraction.totalSections }, async message => {
      await fence()
      if (message.kind === 'info') {
        await prisma.documentExtraction.updateMany({ where: { id: extraction.id, claimToken },
          data: { totalPages: message.pages } })
      } else if (message.kind === 'page') {
        let text = message.text
        if (message.ocrBytes) {
          const recognized = await recognize(message.page, message.ocrBytes)
          text = text.trim() && recognized.trim() !== text.trim()
            ? `${text}\n\n[Optically recognized content]\n${recognized}` : recognized || text
        }
        const sections = [...documentTextSections(text, count, offset, message.page)]
        offset = sections.at(-1)?.endOffset ?? offset
        if (offset > DOCUMENT_MAX_CHARACTERS) throw new Error('Document text exceeds the processing limit.')
        count += sections.length
        await save(sections, message.page)
      } else if (message.kind === 'sections') {
        const sections = message.sections.map(section => ({ ...[...documentTextSections(section.text,
          section.index, section.start)][0]!, pageNumber: null }))
        count = Math.max(count, (sections.at(-1)?.sectionIndex ?? -1) + 1)
        await save(sections)
      } else if (message.kind === 'done') {
        await prisma.documentExtraction.updateMany({ where: { id: extraction.id, claimToken },
          data: { status: 'ready', error: null, claimToken: null } })
      }
    }, deps.signal), deps.signal)
    await recoverPreparedDocumentIndexes(prisma, payload, file.id)
  } catch (error) {
    await prisma.documentExtraction.updateMany({ where: { id: extraction.id, claimToken }, data: {
      status: 'failed', error: error instanceof Error ? error.message.slice(0, 400) : 'Document preparation failed.',
      claimToken: null,
    } })
    if (!(error instanceof DocumentRequestStopped)) throw error
  }
}
