import { z } from 'zod'

export const DASHBOARD_MAX_COLUMNS = 32

// ---------------------------------------------------------------------------
// Formatting — a closed enum, never a format string and never a function.
// ---------------------------------------------------------------------------

export const NumberFormatSchema = z.object({
  kind: z.enum(['number', 'compact_number', 'percent', 'currency', 'duration', 'bytes']),
  precision: z.union([
    z.literal(0), z.literal(1), z.literal(2),
    z.literal(3), z.literal(4), z.literal(5), z.literal(6),
  ]).optional(),
  // ISO 4217. Exactly three ASCII letters, so it cannot smuggle content.
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  unit: z.string().trim().max(8).optional(),
}).strict().superRefine((format, context) => {
  if (format.kind === 'currency' && !format.currency) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'currency format requires an ISO 4217 currency code',
      path: ['currency'],
    })
  }
})
export type NumberFormat = z.infer<typeof NumberFormatSchema>

/**
 * A reference to one column of the source's declared output schema. Validated
 * against that schema at write time — a binding cannot name a field the source
 * does not produce.
 */
export const ColumnKeySchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)

export const DashboardColumnTypeSchema = z.enum(['string', 'number', 'boolean', 'datetime'])
export type DashboardColumnType = z.infer<typeof DashboardColumnTypeSchema>

export const DashboardOutputColumnSchema = z.object({
  key: ColumnKeySchema,
  label: z.string().trim().min(1).max(80),
  type: DashboardColumnTypeSchema,
  nullable: z.boolean().default(false),
}).strict()
export type DashboardOutputColumn = z.infer<typeof DashboardOutputColumnSchema>

export const DashboardOutputColumnsSchema = z
  .array(DashboardOutputColumnSchema)
  .min(1)
  .max(DASHBOARD_MAX_COLUMNS)
  .superRefine((columns, context) => {
    const seen = new Set<string>()
    for (const column of columns) {
      if (seen.has(column.key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate column key: ${column.key}`,
          path: ['columns'],
        })
      }
      seen.add(column.key)
    }
  })
