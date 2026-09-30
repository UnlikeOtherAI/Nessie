import type { CommsCustomerImportBatch as BatchRow } from '@prisma/client'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { CommsCustomerImportMappingSchema, CommsCustomerImportPropertySchema,
  CommsCustomerImportRowSchema, CommsCustomerImportSelectionSchema } from '@nessie/schemas'
import { z } from 'zod'
import { CustomerImportWorkbookSchema } from './parser.js'
import { CustomerImportError } from './errors.js'

export const CustomerImportStagingSchema = z.object({
  workbook: CustomerImportWorkbookSchema,
  selection: CommsCustomerImportSelectionSchema.nullable(),
  properties: z.array(CommsCustomerImportPropertySchema),
  mappings: z.array(CommsCustomerImportMappingSchema),
  schemaHash: z.string().nullable(),
  suggestion: z.object({ state: z.enum(['idle', 'suggested', 'manual_required']), code: z.string().nullable(), message: z.string().nullable() }),
  validation: z.array(CommsCustomerImportRowSchema).nullable(),
  propertyAttempts: z.array(z.string()),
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
