import type { CommsCustomerImportBatch as BatchRow } from '@prisma/client'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { CommsCustomerImportMappingSchema, CommsCustomerImportPropertySchema,
  CommsCustomerImportRowSchema, CommsCustomerImportSelectionSchema, COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import { z } from 'zod'
import { CustomerImportWorkbookSchema } from './parser.js'
import { CustomerImportError } from './errors.js'

/**
 * Another service still being read into the staged table, a bounded page per
 * request. Only what the next page needs is kept: which source, the sign-in it
 * reads through, the source's own field keys in column order, and where the
 * next page starts. No credential is ever staged.
 */
export const CustomerImportRemoteSchema = z.object({
  // `hubspot` is read only: an import staged before HubSpot moved to its connector still opens, and none is made.
  kind: z.enum(['mailchimp', 'linkedin', 'hubspot']),
  sessionId: z.string().uuid().nullable(),
  target: z.string().max(64).nullable(),
  fields: z.array(z.string().max(200)).max(COMMS_CUSTOMER_IMPORT_LIMITS.columns),
  cursor: z.string().max(2000).nullable(),
}).strict()
export type CustomerImportRemote = z.infer<typeof CustomerImportRemoteSchema>

export const CustomerImportStagingSchema = z.object({
  workbook: CustomerImportWorkbookSchema,
  selection: CommsCustomerImportSelectionSchema.nullable(),
  properties: z.array(CommsCustomerImportPropertySchema),
  mappings: z.array(CommsCustomerImportMappingSchema),
  schemaHash: z.string().nullable(),
  suggestion: z.object({ state: z.enum(['idle', 'suggested', 'manual_required']), code: z.string().nullable(), message: z.string().nullable() }),
  validation: z.array(CommsCustomerImportRowSchema).nullable(),
  propertyAttempts: z.array(z.string()),
  // Both default, so staging sealed before they existed still opens.
  remote: CustomerImportRemoteSchema.nullable().default(null),
  /** The source rows the person chose to add, ascending; null while every row is in. */
  included: z.array(z.number().int().min(1)).max(COMMS_CUSTOMER_IMPORT_LIMITS.rows).nullable().default(null),
}).strict()
export type CustomerImportStaging = z.infer<typeof CustomerImportStagingSchema>
const purpose = (id: string): string => `comms.customer-import.${id}`
export const sealImportStaging = (ring: EncryptionKeyRingInput, id: string, stage: CustomerImportStaging): string =>
  sealSecret(ring, JSON.stringify(CustomerImportStagingSchema.parse(stage)), purpose(id))
export const openImportStaging = (ring: EncryptionKeyRingInput, batch: BatchRow): CustomerImportStaging => {
  if (!batch.stagingCiphertext) throw new CustomerImportError(410, 'IMPORT_STAGING_GONE', 'The temporary spreadsheet contents are no longer retained.')
  try {
    return CustomerImportStagingSchema.parse(JSON.parse(openSecret(ring, batch.stagingCiphertext, purpose(batch.id))))
  } catch {
    throw new CustomerImportError(409, 'IMPORT_STAGING_INVALID', 'The staged spreadsheet cannot be read safely. Start a new import.')
  }
}

export const selectedImportRows = (stage: CustomerImportStaging) => {
  const sheet = stage.workbook.find((sheet) => sheet.name === stage.selection?.sheet)
  if (!sheet || !stage.selection) throw new CustomerImportError(409, 'IMPORT_SELECTION_REQUIRED', 'Choose the source worksheet and header row.')
  return sheet.rows.filter((row) => row.ordinal > stage.selection!.headerRow)
}

/**
 * The rows an import writes: every selected row, or only those the person
 * kept. A row left out never reaches conversion, so it cannot shadow a later
 * row's identity or count towards the total.
 */
export const importableRows = (stage: CustomerImportStaging) => {
  const rows = selectedImportRows(stage)
  if (!stage.included) return rows
  const kept = new Set(stage.included)
  return rows.filter((row) => kept.has(row.ordinal))
}
