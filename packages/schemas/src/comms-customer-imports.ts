import { z } from 'zod'
import { CommsCustomerKeySchema } from './comms-customers.js'

/** Refuse oversized input; these limits never mean truncating an import. */
export const COMMS_CUSTOMER_IMPORT_LIMITS = {
  bytes: 8 * 1024 * 1024,
  expandedBytes: 32 * 1024 * 1024,
  sheets: 20,
  rows: 10000,
  columns: 100,
  cellCharacters: 4000,
  sampleRows: 5,
  sampleCharacters: 20000,
  modelInputCharacters: 40000,
  pageSize: 5,
  parserTimeoutMs: 10000,
  stagingHours: 24,
} as const

export const CommsCustomerImportPropertySchema = z.object({
  key: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  type: z.enum(['text', 'personal_name', 'email', 'phone', 'number', 'date', 'datetime', 'boolean', 'enum', 'unsupported']),
  providerType: z.string().min(1).max(100),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  writable: z.boolean(),
  required: z.boolean(),
  hasDefault: z.boolean(),
  multi: z.boolean(),
  identity: z.enum(['email', 'phone']).nullable(),
  isName: z.boolean(),
  maxLength: z.number().int().positive().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).max(1000).default([]),
}).strict()
export type CommsCustomerImportProperty = z.infer<typeof CommsCustomerImportPropertySchema>

export const CommsCustomerImportMappingSchema = z.object({
  /** Zero-based original column index, independent of duplicate/blank headings. */
  column: z.number().int().min(0).max(COMMS_CUSTOMER_IMPORT_LIMITS.columns - 1),
  destination: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ignore') }).strict(),
    z.object({ kind: z.literal('existing'), key: z.string().min(1).max(200) }).strict(),
    z.object({ kind: z.literal('new'), key: z.string().regex(/^[a-z][a-z0-9_]{1,62}$/),
      label: z.string().trim().min(1).max(200) }).strict(),
  ]),
}).strict()
export type CommsCustomerImportMapping = z.infer<typeof CommsCustomerImportMappingSchema>
export const CommsCustomerImportMappingBodySchema = z.object({
  mappings: z.array(CommsCustomerImportMappingSchema).max(COMMS_CUSTOMER_IMPORT_LIMITS.columns),
}).strict()

export const CommsCustomerImportSourceInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload'), filename: z.string().min(1).max(255),
    contentBase64: z.string().min(1).max(Math.ceil(COMMS_CUSTOMER_IMPORT_LIMITS.bytes / 3) * 4) }).strict(),
  z.object({ kind: z.literal('document'), pageId: z.string().uuid(), versionId: z.string().uuid() }).strict(),
])
export const CommsCustomerImportCreateSchema = z.object({
  teamId: z.string().uuid(), source: CommsCustomerImportSourceInputSchema,
  destinationConfirmed: z.literal(true),
}).strict()
export type CommsCustomerImportCreate = z.infer<typeof CommsCustomerImportCreateSchema>
export const CommsCustomerImportSelectionSchema = z.object({
  sheet: z.string().min(1).max(255), headerRow: z.number().int().min(1).max(COMMS_CUSTOMER_IMPORT_LIMITS.rows),
}).strict()
export type CommsCustomerImportSelection = z.infer<typeof CommsCustomerImportSelectionSchema>
export const CommsCustomerImportExecuteSchema = z.object({ mappingHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export const CommsCustomerImportRetrySchema = z.object({
  mappingHash: z.string().regex(/^[a-f0-9]{64}$/), ordinal: z.number().int().min(1),
}).strict()

export const CommsCustomerImportSourceSchema = z.object({
  kind: z.enum(['upload', 'document']), filename: z.string().max(255),
  hash: z.string(), pageId: z.string().uuid().nullable(), versionId: z.string().uuid().nullable(),
  savedAt: z.string().nullable(), native: z.boolean(),
}).strict()
export const CommsCustomerImportSourcesSchema = z.object({
  sources: z.array(z.object({ pageId: z.string().uuid(), versionId: z.string().uuid(),
    title: z.string(), filename: z.string(), savedAt: z.string(), native: z.boolean() })),
  nextCursor: z.string().uuid().nullable().default(null),
}).strict()

export const CommsCustomerImportRowSchema = z.object({
  ordinal: z.number().int().min(1),
  outcome: z.enum(['imported', 'skipped', 'invalid', 'failed', 'uncertain', 'pending']),
  code: z.string().max(100).nullable(), reason: z.string().max(300).nullable(),
  propertyKey: z.string().max(200).nullable(), recordKey: CommsCustomerKeySchema.nullable(),
  retryEligible: z.boolean().default(false),
}).strict()
export type CommsCustomerImportRow = z.infer<typeof CommsCustomerImportRowSchema>
export const CommsCustomerImportCountsSchema = z.object({
  total: z.number().int().nonnegative(), imported: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(), invalid: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(), uncertain: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
}).strict()
export type CommsCustomerImportCounts = z.infer<typeof CommsCustomerImportCountsSchema>
const CellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])
export const CommsCustomerImportBatchSchema = z.object({
  id: z.string().uuid(), teamId: z.string().uuid(), provider: z.enum(['deepcrm', 'hubspot']),
  state: z.enum(['source', 'mapping', 'ready', 'importing', 'completed', 'cancelled', 'expired',
    'blocked', 'approval_required', 'input_required', 'denied']),
  source: CommsCustomerImportSourceSchema,
  expiresAt: z.string(),
  sheets: z.array(z.object({ name: z.string(), rows: z.number().int(), columns: z.number().int() })),
  selection: CommsCustomerImportSelectionSchema.nullable(),
  columns: z.array(z.object({ index: z.number().int(), header: z.string() })),
  sample: z.array(z.object({ ordinal: z.number().int(), values: z.array(CellSchema) })),
  properties: z.array(CommsCustomerImportPropertySchema), schemaHash: z.string().nullable(),
  mappings: z.array(CommsCustomerImportMappingSchema), mappingHash: z.string().nullable(),
  suggestion: z.object({ state: z.enum(['idle', 'suggested', 'manual_required']),
    code: z.string().nullable(), message: z.string().max(300).nullable() }),
  validation: z.object({ counts: CommsCustomerImportCountsSchema,
    rows: z.array(CommsCustomerImportRowSchema), nextRowCursor: z.number().int().nullable() }).nullable(),
  counts: CommsCustomerImportCountsSchema,
  rows: z.array(CommsCustomerImportRowSchema), nextRowCursor: z.number().int().nullable(),
  notice: z.object({ code: z.string(), message: z.string().max(300) }).nullable(),
}).strict()
export type CommsCustomerImportBatch = z.infer<typeof CommsCustomerImportBatchSchema>
