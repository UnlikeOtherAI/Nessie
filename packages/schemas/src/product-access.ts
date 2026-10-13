import { z } from 'zod'
const decimalBytes = z.string().regex(/^(0|[1-9][0-9]{0,18})$/)

/** Functional product decisions only; financial incidents belong to current administrators. */
export const ProductAccessSchema = z.object({
  availability: z.enum(['local', 'available', 'unavailable']),
  validUntil: z.string().datetime().nullable(),
  historyWindowDays: z.literal(14).nullable(),
  membership: z.enum(['admitted', 'waiting', 'unavailable']),
  uploads: z.enum(['allowed', 'restricted', 'unavailable']),
  canReadCommercialNotices: z.boolean(),
  storageCapacityBytes: decimalBytes.nullable(),
  storageUsedBytes: decimalBytes.nullable(),
  storageExpansionSetupRequired: z.boolean(),
  databaseMeasuredAt: z.string().datetime().nullable(),
}).strict()
export type ProductAccess = z.infer<typeof ProductAccessSchema>
