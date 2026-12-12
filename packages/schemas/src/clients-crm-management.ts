import { z } from 'zod'
import { CrmFieldArchiveSchema, CrmFieldWriteSchema, CrmRecordWriteSchema,
  CrmScopeParamsSchema } from './comms-crm-records.js'
import { CrmObjectDefineWriteSchema } from './clients-profile-actions.js'

export const CLIENTS_CRM_READ_TOOL_ID = 'clients_crm_read'
export const CLIENTS_CRM_RECORD_WRITE_TOOL_ID = 'clients_crm_record_write'
export const CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID = 'clients_crm_schema_write'
const ObjectScope = CrmScopeParamsSchema.omit({ provider: true, teamId: true })
const RecordScope = ObjectScope.extend({ recordId: z.string().min(1).max(200) })
// Internal create identity is the verified server dispatch receipt, never a model field.
const InternalRecordWrite = CrmRecordWriteSchema.omit({ idempotencyKey: true })
export const ClientsCrmReadInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('catalog') }).strict(),
  z.object({ action: z.literal('schema'), object: ObjectScope }).strict(),
  z.object({ action: z.literal('list'), object: ObjectScope,
    present: z.boolean().optional().describe('Show up to 20 returned records as a list the person can open in chat.'),
    query: z.object({ query: z.string().trim().min(1).max(200).optional(),
      cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).default(25) })
      .strict().optional() }).strict(),
  z.object({ action: z.literal('get'), record: RecordScope }).strict(),
])
export const ClientsCrmRecordWriteInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), object: ObjectScope, record: InternalRecordWrite }).strict(),
  z.object({ action: z.literal('update'), object: RecordScope, record: InternalRecordWrite }).strict(),
])
export const ClientsCrmSchemaWriteInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('field_define'), object: ObjectScope, field: CrmFieldWriteSchema }).strict(),
  z.object({ action: z.literal('field_update'), object: ObjectScope, field: CrmFieldWriteSchema }).strict(),
  z.object({ action: z.literal('field_archive'), object: ObjectScope,
    fieldKey: z.string().min(1).max(200), archive: CrmFieldArchiveSchema }).strict(),
  z.object({ action: z.literal('object_define'), definition: CrmObjectDefineWriteSchema }).strict(),
])
