import { z } from 'zod'
import { ExecutorHostSessionListSchema } from '@nessie/executor-protocol'

/** Application source, independent of the provider running a T3 turn. */
export const ExecutorSessionSourceFilterSchema = z.enum(['all', 't3', 'codex', 'claude'])
export type ExecutorSessionSourceFilter = z.infer<typeof ExecutorSessionSourceFilterSchema>
export const NativeSessionSourceSchema = z.enum(['codex', 'claude', 'terminal'])
export type NativeSessionSource = z.infer<typeof NativeSessionSourceSchema>

/** UOA flag for listing Codex, Claude and terminal sessions beside T3 Code's. */
export const OTHER_CODING_SESSIONS_FLAG = 'other_coding_sessions'

/** What Dev offers on this install. A client treats an answer it does not have as all off. */
export const DevFeaturesSchema = z.object({ otherSessions: z.boolean() })
export type DevFeatures = z.infer<typeof DevFeaturesSchema>

export const ExecutorSessionCatalogQuerySchema = z.object({
  executorId: z.string().uuid().optional(),
  source: ExecutorSessionSourceFilterSchema.default('all'),
  // All pages each source independently; a continuation names its own source.
  pageSource: NativeSessionSourceSchema.optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().superRefine((input, context) => {
  if (input.cursor && !input.pageSource) context.addIssue({ code: 'custom', path: ['pageSource'], message: 'A cursor requires its source.' })
  if (input.pageSource && input.source !== 'all' && input.pageSource !== input.source) {
    context.addIssue({ code: 'custom', path: ['pageSource'], message: 'The page source must match the filter.' })
  }
})
export type ExecutorSessionCatalogQuery = z.infer<typeof ExecutorSessionCatalogQuerySchema>

/** No statistics or provider-derived T3 identity enter the catalog. */
export const NativeSessionCatalogRowSchema = ExecutorHostSessionListSchema.element.omit({
  totalCostUsd: true, turn: true,
}).extend({ source: NativeSessionSourceSchema }).strict()
export type NativeSessionCatalogRow = z.infer<typeof NativeSessionCatalogRowSchema>

export const NativeSessionCatalogSectionSchema = z.object({
  source: NativeSessionSourceSchema,
  // The native index is a reported subset, not proof of a complete native home.
  availability: z.literal('reported'),
  rows: z.array(NativeSessionCatalogRowSchema).max(100),
  nextCursor: z.string().nullable(),
}).strict().superRefine((section, context) => {
  if (section.rows.some(row => row.source !== section.source)) {
    context.addIssue({ code: 'custom', path: ['rows'], message: 'A section cannot contain another source.' })
  }
})
export const T3SessionCatalogUnavailableSchema = z.object({
  source: z.literal('t3'), availability: z.literal('unavailable'),
  reason: z.literal('required_retained_read_producers'),
}).strict()

export const T3SessionCatalogDirectorySchema = z.object({
  source: z.literal('t3'), availability: z.literal('directory'),
  // Discovery is not a successful source read. Each environment opens the
  // canonical finite catalog and consumes its actual read-purpose grant.
  environments: z.array(z.object({ executorId: z.string().uuid(), environmentId: z.string(),
    label: z.string(), availability: z.enum(['offline', 'source_conflict', 'source_unavailable',
      'capture_incomplete', 'transport_unbound']) }).strict()),
}).strict()

// T3 discovery never asserts a ready history. Original finite payloads and their
// codec live on the dedicated t3-session/catalog subpath, outside the main barrel.
export const ExecutorSessionCatalogSchema = z.object({
  sections: z.array(z.union([T3SessionCatalogUnavailableSchema, T3SessionCatalogDirectorySchema,
    NativeSessionCatalogSectionSchema])).max(4),
}).strict()
export type ExecutorSessionCatalog = z.infer<typeof ExecutorSessionCatalogSchema>

export const nativeSessionCatalogKey = (row: Pick<NativeSessionCatalogRow, 'source' | 'executorId' | 'sessionId'>): string =>
  JSON.stringify([row.source, row.executorId, row.sessionId])
