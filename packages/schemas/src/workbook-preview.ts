import { z } from 'zod'

export const WorkbookPreviewQuerySchema = z.object({
  sheet: z.string().min(1).max(512).optional(),
  firstRow: z.coerce.number().int().min(1).max(1_048_576).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict()

export const WorkbookPreviewSchema = z.object({
  sheets: z.array(z.object({
    name: z.string(), rows: z.number().int().positive().nullable(), columns: z.number().int().positive().nullable(),
  })),
  sheet: z.string(),
  rows: z.array(z.object({ number: z.number().int().positive(), cells: z.array(z.string()) })),
  hasMore: z.boolean(),
})

export type WorkbookPreview = z.infer<typeof WorkbookPreviewSchema>
