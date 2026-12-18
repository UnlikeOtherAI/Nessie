import { z } from 'zod'

export const WorkbookAgentReadSchema = z.object({
  pageId: z.string().uuid(), versionId: z.string().uuid().optional(),
  worksheet: z.string().min(1).max(512).optional(),
  headerRow: z.number().int().min(1).max(1_048_576).default(1),
  firstRow: z.number().int().min(1).max(1_048_576).default(1),
  limit: z.number().int().min(1).max(25).default(5),
  columns: z.array(z.union([z.string().min(1).max(512), z.number().int().min(1).max(512)])).min(1).max(16).optional(),
}).strict()

export const WorkbookPreviewQuerySchema = z.object({
  sheet: z.string().min(1).max(512).optional(),
  firstRow: z.coerce.number().int().min(1).max(1_048_576).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict()

export const WorkbookProgressLinkSchema = z.object({
  sourceVersionId: z.string().uuid(), sourceDraftRevision: z.number().int().nonnegative().default(0),
  sheet: z.string().min(1).max(512), progressPageId: z.string().uuid(),
}).strict()
export const WorkbookProgressUpdateSchema = WorkbookProgressLinkSchema.extend({
  sourceDraftRevision: z.number().int().nonnegative().optional(),
  progressPageId: z.string().uuid().nullable(), expectedRevision: z.number().int().nonnegative(),
})
export const WorkbookProgressReferenceSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), pageId: z.string().uuid(), spaceId: z.string().uuid(),
    versionId: z.string().uuid(), title: z.string() }),
  z.object({ state: z.literal('unavailable') }),
  z.object({ state: z.literal('none') }),
])

export const WorkbookPreviewSchema = z.object({
  sheets: z.array(z.object({
    name: z.string(), rows: z.number().int().positive().nullable(), columns: z.number().int().positive().nullable(),
  })),
  sheet: z.string(),
  rows: z.array(z.object({ number: z.number().int().positive(), cells: z.array(z.string()),
    progress: z.object({ status: z.string(), fields: z.record(z.unknown()) }).optional() })),
  hasMore: z.boolean(),
  keyColumn: z.number().int().nonnegative().optional(),
  progress: WorkbookProgressReferenceSchema.optional(),
})

export type WorkbookPreview = z.infer<typeof WorkbookPreviewSchema>
