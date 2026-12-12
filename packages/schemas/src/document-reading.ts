import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { KnowledgeInferenceOriginSchema } from './content-indexing-jobs.js'

export const DOCUMENT_EXTRACT_TOPIC = 'document.extract'
export const DOCUMENT_INDEX_TOPIC = 'document.index'
export const DOCUMENT_READER_REVISION = 'sections-v1'
export const isStreamingSpreadsheet = (filename: string, mime: string): boolean =>
  /\.(xlsx|xlsm)$/i.test(filename) || [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroenabled.12',
  ].includes(mime.split(';')[0]!.trim().toLowerCase())
/** A changed spreadsheet reader must not invalidate completed PDF OCR or unrelated derivatives. */
export const documentReaderRevision = (filename: string, mime: string): string =>
  isStreamingSpreadsheet(filename, mime) ? 'sections-v2' : DOCUMENT_READER_REVISION

export const DocumentSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('knowledge'), pageId: z.string().uuid(), versionId: z.string().uuid(),
    origin: KnowledgeInferenceOriginSchema, allowExternalProcessing: z.boolean(),
    requestRunId: z.string().uuid().optional() }),
  z.object({ kind: z.literal('attachment'), actorContext: AuthorizedActionContextSchema,
    channelId: z.string().uuid(), teamId: z.string().uuid().nullable(), runId: z.string().uuid(),
    agentId: z.string().uuid(), allowExternalProcessing: z.boolean() }),
])
export type DocumentSource = z.infer<typeof DocumentSourceSchema>
export const DocumentExtractJobPayloadSchema = z.object({
  extractionId: z.string().uuid(), organizationId: z.string().uuid(), source: DocumentSourceSchema,
})
export type DocumentExtractJobPayload = z.infer<typeof DocumentExtractJobPayloadSchema>

export const DocumentSectionSchema = z.object({
  index: z.number().int().nonnegative(), page: z.number().int().positive().nullable(),
  start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), text: z.string(),
  matchExcerpt: z.string().max(1_000).optional(),
})
export type DocumentSection = z.infer<typeof DocumentSectionSchema>
export const DocumentContentsSchema = z.object({
  status: z.enum(['queued', 'processing', 'ready', 'failed']), error: z.string().nullable(),
  extractionId: z.string().uuid(), totalPages: z.number().int().nullable(),
  processedPages: z.number().int(), totalSections: z.number().int(),
  sections: z.array(DocumentSectionSchema), nextSection: z.number().int().nullable(),
  totalMatches: z.number().int().nullable(),
  complete: z.boolean(),
})
export type DocumentContents = z.infer<typeof DocumentContentsSchema>

export const DocumentReadControlsSchema = z.object({
  action: z.enum(['read', 'search', 'research', 'notes']).default('read'),
  section: z.number().int().min(0).default(0), query: z.string().trim().min(1).max(300).optional(),
  question: z.string().min(1).max(8_000).optional(), researchId: z.string().uuid().optional(),
  retry: z.boolean().default(false),
})
export type DocumentReadControls = z.infer<typeof DocumentReadControlsSchema>
export type DocumentReadInput = { action?: unknown; section?: unknown; query?: unknown;
  question?: unknown; researchId?: unknown; retry?: unknown }
