import { searchDocumentSections, type DocumentSectionHit } from './document-search.js'
import { createHash } from 'node:crypto'
import type { Attachment, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  classifyUpload, DOCUMENT_EXTRACT_TOPIC, documentReaderRevision, DOCUMENT_SECTION_CHARACTERS,
  DOCUMENT_SOURCE_MAX_BYTES, DocumentContentsSchema,
  type DocumentSource, type DocumentContents,
} from '@nessie/schemas'

export const documentSourceKey = (file: Pick<Attachment, 'storageKey' | 'sizeBytes' | 'filename' | 'mime'>): string =>
  createHash('sha256').update(JSON.stringify([file.storageKey, String(file.sizeBytes), file.filename, file.mime])).digest('hex')

/** Caller must admit the source and exact version before preparing or returning its derivatives. */
export const prepareDocumentSections = async (
  prisma: PrismaClient, file: Attachment, source: DocumentSource, retry = false,
) => {
  if (classifyUpload(file.filename, file.mime) === 'unsupported') throw new Error('This file has no document reader.')
  if (file.sizeBytes > BigInt(DOCUMENT_SOURCE_MAX_BYTES)) {
    throw new Error('This document exceeds the 128 MiB processing limit. Split it into smaller files.')
  }
  const revision = documentReaderRevision(file.filename, file.mime)
  return prisma.$transaction(async tx => {
    let extraction = await tx.documentExtraction.upsert({
      where: { attachmentId_sourceKey_revision: { attachmentId: file.id,
        sourceKey: documentSourceKey(file), revision } },
      create: { organizationId: file.organizationId, attachmentId: file.id,
        sourceKey: documentSourceKey(file), revision }, update: {},
    })
    const pending = extraction.status !== 'ready' ? await tx.queueJob.count({ where: {
      topic: DOCUMENT_EXTRACT_TOPIC, idempotencyKey: { startsWith: `document-extract:${extraction.id}` },
      status: { in: ['pending', 'processing'] },
    } }) : 0
    if (!pending && (extraction.status === 'processing' || extraction.status === 'queued')) {
      const previous = await tx.queueJob.findFirst({ where: { topic: DOCUMENT_EXTRACT_TOPIC,
        idempotencyKey: { startsWith: `document-extract:${extraction.id}` } }, select: { id: true } })
      if (previous || extraction.status === 'processing') {
        // A final lease can die without reaching the handler's catch. Preserve its prefix and expose recovery.
        await tx.documentExtraction.updateMany({ where: { id: extraction.id, updatedAt: extraction.updatedAt,
          status: extraction.status }, data: { status: 'failed', claimToken: null,
          error: 'Document preparation stopped before completion. Retry to continue from the saved parts.' } })
        extraction = await tx.documentExtraction.findUniqueOrThrow({ where: { id: extraction.id } })
      }
    }
    const recovery = retry && extraction.status === 'failed' && !pending
      ? await tx.documentExtraction.updateMany({ where: { id: extraction.id, status: 'failed',
        updatedAt: extraction.updatedAt }, data: { status: 'queued', error: null } }) : null
    if (extraction.status === 'queued' || recovery?.count) {
      await enqueueQueueJob(tx, { topic: DOCUMENT_EXTRACT_TOPIC,
        idempotencyKey: `document-extract:${extraction.id}${recovery?.count ? `:${extraction.updatedAt.getTime()}` : ''}`,
        payload: { extractionId: extraction.id, organizationId: file.organizationId, source } })
    }
    return recovery?.count || pending ? { ...extraction, status: 'queued', error: null } : extraction
  })
}

/** Stable Unicode ranges, without dropping the final short section or a blank PDF page. */
export function* documentTextSections(text: string, index = 0, offset = 0, page: number | null = null) {
  let content = ''
  let characters = 0
  let emitted = false
  const section = () => ({ sectionIndex: index++, pageNumber: page, startOffset: offset,
    endOffset: offset + characters, content,
    contentHash: createHash('sha256').update(content).digest('hex') })
  for (const character of text) {
    content += character
    characters += 1
    if (characters === DOCUMENT_SECTION_CHARACTERS) {
      yield section()
      emitted = true
      offset += characters
      characters = 0
      content = ''
    }
  }
  if (content || page !== null && !emitted) yield section()
}

/** Source authority is deliberately outside this storage primitive and must run on every read. */
export const readDocumentSections = async (
  prisma: PrismaClient, extractionId: string,
  input: { section?: number; query?: string; take?: number; skip?: number } = {},
): Promise<DocumentContents> => {
  const extraction = await prisma.documentExtraction.findUniqueOrThrow({ where: { id: extractionId } })
  const retrying = extraction.status === 'failed' && await prisma.queueJob.count({ where: {
    topic: DOCUMENT_EXTRACT_TOPIC, idempotencyKey: { startsWith: `document-extract:${extraction.id}` },
    status: { in: ['pending', 'processing'] },
  } }) > 0
  const take = Math.max(1, Math.min(input.take ?? 1, 10))
  const where = { extractionId, sectionIndex: { gte: input.section ?? 0 } }
  const { rows, totalMatches }: { rows: DocumentSectionHit[]; totalMatches: number | null } = input.query
    ? await searchDocumentSections(prisma, { extractionId, query: input.query, section: input.section ?? 0,
      take, skip: input.skip ?? 0 })
    : { rows: await prisma.documentSection.findMany({ where, orderBy: { sectionIndex: 'asc' },
      take: take + 1, skip: input.skip ?? 0 }), totalMatches: null }
  const visible = rows.slice(0, take)
  const nextSection = rows.length > take ? rows[take]!.sectionIndex
    : extraction.status === 'ready' ? null : (visible.at(-1)?.sectionIndex ?? (input.section ?? 0) - 1) + 1
  return DocumentContentsSchema.parse({
    extractionId, status: retrying ? 'queued' : extraction.status, error: retrying ? null : extraction.error,
    totalPages: extraction.totalPages, processedPages: extraction.processedPages,
    totalSections: extraction.totalSections, complete: extraction.status === 'ready', nextSection, totalMatches,
    sections: visible.map(row => ({ index: row.sectionIndex, page: row.pageNumber,
      start: row.startOffset, end: row.endOffset, text: row.content,
      ...(row.matchExcerpt ? { matchExcerpt: row.matchExcerpt } : {}) })),
  })
}
