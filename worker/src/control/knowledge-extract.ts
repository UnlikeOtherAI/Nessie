import type { Readable } from 'node:stream'
import { admitKnowledgeEmbeddingSourceInTransaction } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerIdentityService, ModelClient } from '@nessie/runtime'
import {
  classifyUpload,
  type ExtractKind,
  knowledgeEmbeddingJobKey,
  replaceKnowledgePageVersionChunks,
} from '@nessie/knowledge'
import {
  KNOWLEDGE_EMBED_TOPIC,
  DIRECT_DOCUMENT_READ_MAX_BYTES,
  type KnowledgeExtractJobPayload,
} from '@nessie/schemas'
import { extractOfficeText } from '../documents/office-text.js'
import { extractPdfDocument } from '../documents/pdf-extraction.js'
import { createDocumentOcr } from '../documents/mistral-ocr.js'
import { readDocumentBytes } from '../documents/source.js'
import { enqueueQueueJob } from '../queue.js'

// `knowledge.extract` worker handler — deterministic text extraction for
// uploaded file-node pages/versions (api/src/routes/knowledge-base-files.ts),
// the first stage of the file pipeline:
//   extract (this job) -> chunk (same transaction, below) -> knowledge.embed
//   (enqueued only when chunks were actually written).
// Markdown never reaches this job — it is imported as a native document
// upstream, before a file-node page exists.

// Bounds memory/CPU: pdf/docx parsers need the whole blob buffered, so a hard
// byte cap on the source attachment keeps that bounded regardless of kind. The
// number lives in @nessie/schemas because the API answers "why is this file not
// indexed?" from the same one; a local copy that drifted would make that answer
// wrong for every file between the two values.
// Retained only for already-enqueued legacy jobs, with their original paid OCR
// dispatch identities. New saves use document.index and the shared section cache.
const MAX_ATTACHMENT_BYTES = DIRECT_DOCUMENT_READ_MAX_BYTES
// Bounds how much plain text ever reaches the chunker, independent of the
// source attachment's byte size (a 20 MiB plain-text file still has far more
// than 500k characters worth of useful index content).
const MAX_EXTRACTED_CHARS = 500_000
const TEXT_STREAM_MAX_BYTES = MAX_EXTRACTED_CHARS * 4

// `classifyUpload` is imported, not restated: the defensive re-check stays
// (a job enqueued by an older api build, or hand-inserted, is still judged
// before any bytes are read), it just judges against the one shared predicate
// in @nessie/knowledge instead of a second copy of the extension list.

const normalizeExtractedText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS)

// Plain-text sources can be arbitrarily long even under the byte cap (a dense
// 20 MiB text file is nowhere near 500k characters), so stop reading as soon
// as enough bytes have accumulated to safely cover MAX_EXTRACTED_CHARS.
const readTextStreamCapped = async (stream: Readable): Promise<string> => {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of stream) {
    const buf = chunk as Buffer
    chunks.push(buf)
    total += buf.length
    if (total >= TEXT_STREAM_MAX_BYTES) {
      stream.destroy()
      break
    }
  }
  return Buffer.concat(chunks).toString('utf8')
}

// The pdf/docx parsers are injected (defaulting to the real libraries below)
// rather than called inline, so tests can exercise the pdf/docx branches —
// including buffer plumbing and text plumbing — without needing real PDF/DOCX
// binary fixtures or reaching for node module-resolution mocking.
export type PdfParser = (buffer: Buffer) => Promise<{ text: string }>
export type DocxTextExtractor = (buffer: Buffer) => Promise<{ value: string }>

const extractText = async (
  kind: ExtractKind,
  stream: Readable,
  parsers: {
    parsePdf: PdfParser
    extractDocxText: DocxTextExtractor
    extractDocument: (bytes: Buffer) => Promise<string>
  },
): Promise<string> => {
  if (kind === 'text') {
    return readTextStreamCapped(stream)
  }
  const buffer = await readDocumentBytes(stream)
  if (kind === 'pdf') {
    const parsed = await parsers.parsePdf(buffer)
    return parsed.text
  }
  if (kind === 'document') return parsers.extractDocument(buffer)
  // kind === 'docx'
  const result = await parsers.extractDocxText(buffer)
  return result.value
}

type KnowledgeExtractDeps = {
  fileService: FileService
  modelClient?: Pick<ModelClient, 'embeddingModel'>
  prisma: PrismaClient
  ledgerIdentity?: LedgerIdentityService | null
  // Overridable for tests; defaults to the real pdf-parse/mammoth calls.
  parsePdf?: PdfParser
  extractDocxText?: DocxTextExtractor
}

const loggedSkips = new Set<string>()
const logSkipOnce = (key: string, message: string, details: Record<string, unknown>): void => {
  if (loggedSkips.has(key)) return
  loggedSkips.add(key)
  console.warn(`[worker.knowledge-extract] ${message}`, details)
}

export const executeKnowledgeExtractJob = async (
  deps: KnowledgeExtractDeps,
  payload: KnowledgeExtractJobPayload,
): Promise<void> => {
  const page = await deps.prisma.knowledgePage.findFirst({
    where: {
      id: payload.pageId,
      organizationId: payload.organizationId,
      kind: 'file',
      deletedAt: null,
    },
    select: {
      id: true,
      organizationId: true,
      projectId: true,
      teamId: true,
      channelId: true,
      threadId: true,
      userId: true,
      visibility: true,
      sensitivityTier: true,
      privateToAgentId: true,
      taskId: true,
    },
  })
  // Page deleted, or converted away from a file node, since the job was
  // enqueued — nothing left to index.
  if (!page) return

  const version = await deps.prisma.knowledgePageVersion.findFirst({
    where: { id: payload.versionId, pageId: payload.pageId },
    select: { attachmentId: true },
  })
  // A newer version has since superseded this one, or it was never a file
  // version — this stale job has nothing to extract.
  if (!version || version.attachmentId !== payload.attachmentId) return

  const attachment = await deps.prisma.attachment.findUnique({
    where: { id: payload.attachmentId },
  })
  if (!attachment || attachment.organizationId !== payload.organizationId) return

  const kind = classifyUpload(attachment.filename, attachment.mime)
  if (kind === 'unsupported') return

  if (Number(attachment.sizeBytes) > MAX_ATTACHMENT_BYTES) {
    logSkipOnce(`${payload.pageId}:${payload.versionId}`, 'skipping oversized attachment', {
      attachmentId: payload.attachmentId,
      pageId: payload.pageId,
      sizeBytes: attachment.sizeBytes.toString(),
    })
    return
  }

  const opened = await deps.fileService.openStream(payload.attachmentId, payload.organizationId)
  if (!opened) return

  const ocr = createDocumentOcr({
    ledgerIdentity: deps.ledgerIdentity,
    toolCallId: `knowledge-extract:${payload.versionId}`,
    attribution: { ...payload.origin, organizationId: payload.organizationId,
      projectId: page.projectId, channelId: page.channelId, threadId: page.threadId },
  })
  const rawText = await extractText(kind, opened.stream, {
    parsePdf: deps.parsePdf ?? (async bytes => {
      const pdf = await extractPdfDocument(bytes, async (buffer, indexes) => {
        if (!payload.origin.uoaIdentity) throw new Error('Document OCR requires the originating UOA session identity.')
        if (page.teamId !== payload.origin.teamId) throw new Error('Document OCR origin does not match the page team.')
        const admitted = await deps.prisma.$transaction(tx => admitKnowledgeEmbeddingSourceInTransaction(tx, payload))
        if (!admitted) throw new Error('This private document cannot be sent to an external OCR service.')
        return ocr(buffer, indexes)
      })
      return { text: pdf.pages.join('\n\n') }
    }),
    extractDocxText: deps.extractDocxText ?? (async bytes => ({
      value: await extractOfficeText(bytes, attachment.filename, attachment.mime),
    })),
    extractDocument: bytes => extractOfficeText(bytes, attachment.filename, attachment.mime),
  })
  const text = normalizeExtractedText(rawText)
  if (!text) return

  await deps.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM knowledge_page_versions WHERE id = ${payload.versionId}::uuid FOR NO KEY UPDATE`
    const current = await tx.knowledgePageVersion.findFirst({ where: {
      id: payload.versionId, pageId: payload.pageId, attachmentId: payload.attachmentId,
    }, select: { draftRevision: true } })
    if (!current) return
    // Canonical chunk writer — passing
    // extracted plain text as the body is correct: chunking runs its
    // htmlToPlainText projection, a no-op for plain text.
    const written = await replaceKnowledgePageVersionChunks(tx, {
      page,
      version: { body: text, id: payload.versionId },
    })
    if (!written) return
    await enqueueQueueJob(tx, {
      idempotencyKey: `${knowledgeEmbeddingJobKey(
        payload.pageId, payload.versionId, deps.modelClient?.embeddingModel ?? 'unresolved',
      )}:draft:${current.draftRevision}`,
      payload: {
        organizationId: payload.organizationId,
        origin: payload.origin,
        pageId: payload.pageId,
        versionId: payload.versionId,
        draftRevision: current.draftRevision,
      },
      topic: KNOWLEDGE_EMBED_TOPIC,
    })
  })
}
