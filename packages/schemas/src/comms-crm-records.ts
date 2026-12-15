import { z } from 'zod'
import { CrmOptionStyleSchema } from './crm-option-style.js'

export const CrmRecordKindSchema = z.enum(['contacts', 'businesses', 'objects'])
export const CrmFieldTypeSchema = z.enum([
  'text',
  'textarea',
  'number',
  'boolean',
  'date',
  'datetime',
  'email',
  'phone',
  'url',
  'select',
  'unsupported',
  'personal_name',
  'location',
  'currency',
  'hours',
  'json',
  'reference',
  'decimal',
])
export const CrmFieldOptionSchema = CrmOptionStyleSchema.extend({
  value: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
})
export const CrmFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  type: CrmFieldTypeSchema,
  multiple: z.boolean(),
  required: z.boolean(),
  readOnly: z.boolean(),
  custom: z.boolean(),
  archivable: z.boolean(),
  options: z.array(CrmFieldOptionSchema),
  hasDefault: z.boolean(),
  config: z.record(z.unknown()).optional(),
  group: z.string().optional(),
  groupLabel: z.string().optional(),
  targetObjectIds: z.array(z.string()).optional(),
  relationId: z.string().optional(),
  relationIds: z.array(z.string()).optional(),
  immutableOnUpdate: z.boolean().optional(),
  profileRequired: z.boolean().optional(),
})
export const CrmRecordSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  version: z.string().nullable(),
  values: z.record(z.unknown()),
  redactedKeys: z.array(z.string()),
  deletedAt: z.string().datetime({ offset: true }).nullable().optional(),
})
export const CrmObjectSchema = z.object({
  kind: CrmRecordKindSchema,
  teamId: z.string(),
  provider: z.enum(['deepcrm', 'hubspot']),
  objectType: z.string(),
  nameField: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  authorityId: z.string(),
  authorityBinding: z.string().optional(),
  objectId: z.string(),
  canConfigure: z.boolean(),
  fields: z.array(CrmFieldSchema),
})
export const CrmDirectorySchema = z.object({
  records: z.array(
    CrmRecordSchema.extend({
      teamId: z.string(),
      provider: z.enum(['deepcrm', 'hubspot']),
      objectId: z.string(),
      authorityId: z.string(),
      authorityVersion: z.string(),
    }),
  ),
  scopes: z.array(z.object({ teamId: z.string(), status: z.string(), nextCursor: z.string().nullable() })),
  nextCursor: z.string().nullable(),
})
export const CrmRecordDetailSchema = z.object({ schema: CrmObjectSchema, record: CrmRecordSchema })
export const CrmScopeParamsSchema = z
  .object({
    kind: CrmRecordKindSchema,
    provider: z.enum(['deepcrm', 'hubspot']),
    teamId: z.string().uuid(),
    objectId: z.string().min(1).max(200).optional(),
  })
  .strict()
export const CrmRecordParamsSchema = CrmScopeParamsSchema.extend({ recordId: z.string().min(1).max(200) })
export const CrmWriteScopeSchema = z.object({ authorityVersion: z.string(), schemaVersion: z.string() })
export const CrmRecordWriteSchema = CrmWriteScopeSchema.extend({
  idempotencyKey: z.string().uuid().optional()
    .describe('Stable UUID for this exact create attempt. Reuse after a lost response; never change its values.'),
  values: z
    .record(z.unknown())
    .refine((values) => Object.keys(values).length > 0 && Object.keys(values).length <= 200),
  version: z.string().nullable().optional(),
}).strict()
export const CrmRecordLifecycleSchema = CrmWriteScopeSchema.extend({
  version: z.string().regex(/^\d+$/), confirmed: z.literal(true),
}).strict()
export const CrmRecordStateSchema = z.enum(['active', 'deleted'])
export const CrmFieldDefinitionSchema = z
  .object({
    key: z
      .string()
      .min(2)
      .max(63)
      .regex(/^[a-z][a-z0-9_]*$/),
    label: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(''),
    type: CrmFieldTypeSchema.exclude(['unsupported']),
    multiple: z.boolean().default(false),
    options: z.array(CrmFieldOptionSchema).max(200).default([]),
    config: z.record(z.unknown()).optional(),
    targetObjectIds: z.array(z.string().min(1).max(200)).max(20).optional(),
  })
  .strict()
export const CrmFieldWriteSchema = CrmWriteScopeSchema.extend({ field: CrmFieldDefinitionSchema }).strict()
export const CrmFieldArchiveSchema = CrmWriteScopeSchema.extend({ confirmed: z.literal(true) }).strict()
export const CrmMutationResultSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('done'), recordId: z.string().optional(), objectId: z.string().optional() }),
  z.object({ state: z.literal('confirmation'), message: z.string(), continuation: z.string() }),
  z.object({ state: z.literal('approval_required') }),
  z.object({ state: z.literal('partial'), continuation: z.string(), message: z.string() }),
])
export const CrmContinuationSchema = z
  .object({ continuation: z.string().min(1).max(100_000), confirmed: z.literal(true) })
  .strict()
/** The revisions a write is judged against, without the object's fields (`nessie_clients_crm_revisions_get`). */
export const CrmRevisionsSchema = z.object({
  teamId: z.string(),
  provider: z.enum(['deepcrm', 'hubspot']),
  objectId: z.string(),
  objectType: z.string(),
  authorityId: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
}).strict()
/** DeepCRM's own bulk assert limit (`crm_records_bulk_assert`): 1–10,000 rows of one object type. */
export const CRM_BULK_UPSERT_MAX_ROWS = 10_000
/** The serialized rows a bulk upsert may carry, below DeepCRM's 10 MiB request limit. */
export const CRM_BULK_UPSERT_MAX_BYTES = 8 * 1024 * 1024
const CrmBulkValuesSchema = z.record(z.unknown())
  .refine((values) => Object.keys(values).length > 0 && Object.keys(values).length <= 200,
    'Each row names 1–200 fields.')
export const CrmBulkUpsertSchema = CrmWriteScopeSchema.extend({
  matchField: z.string().min(1).max(200)
    .describe('A unique, writable single-value field key every row carries. A row whose value matches an existing '
      + 'record updates it; any other row creates a record.'),
  rows: z.array(CrmBulkValuesSchema).min(1).max(CRM_BULK_UPSERT_MAX_ROWS)
    .describe('1–10,000 rows of field values keyed by field key, as for a record create.'),
  idempotencyKey: z.string().uuid()
    .describe('Stable UUID for this exact upsert. Reuse it with the identical body after a lost response.'),
  reason: z.string().trim().min(1).max(500).optional().describe('Why the change is made; kept in the CRM history.'),
}).strict()
export const CrmBulkTaskSchema = z.object({
  taskId: z.string(),
  status: z.enum(['working', 'input_required', 'completed', 'failed', 'cancelled']),
  createdAt: z.string(),
  lastUpdatedAt: z.string(),
  pollIntervalMs: z.number().int().positive().optional(),
  statusMessage: z.string().optional(),
}).strict()
/** At most this many failed rows are returned; `failedCount` is the full number. */
export const CRM_BULK_FAILURES_SHOWN = 500
export const CrmBulkResultSchema = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  failed: z.array(z.object({ index: z.number().int().nonnegative(), code: z.string(), message: z.string() })),
}).strict()
export const CrmBulkUpsertResultSchema = z.object({ task: CrmBulkTaskSchema, result: CrmBulkResultSchema.nullable() })
  .strict()
export const CrmBulkTaskParamsSchema = CrmScopeParamsSchema.extend({ taskId: z.string().uuid() })
export type CrmRecordKind = z.infer<typeof CrmRecordKindSchema>
export type CrmField = z.infer<typeof CrmFieldSchema>
export type CrmFieldDefinition = z.infer<typeof CrmFieldDefinitionSchema>
export type CrmRecord = z.infer<typeof CrmRecordSchema>
export type CrmRecordDetail = z.infer<typeof CrmRecordDetailSchema>
export type CrmObject = z.infer<typeof CrmObjectSchema>
export type CrmMutationResult = z.infer<typeof CrmMutationResultSchema>
export type CrmRecordWrite = z.infer<typeof CrmRecordWriteSchema>
export type CrmRevisions = z.infer<typeof CrmRevisionsSchema>
export type CrmBulkUpsert = z.infer<typeof CrmBulkUpsertSchema>
export type CrmBulkTask = z.infer<typeof CrmBulkTaskSchema>
export type CrmBulkResult = z.infer<typeof CrmBulkResultSchema>
export type CrmBulkUpsertResult = z.infer<typeof CrmBulkUpsertResultSchema>
