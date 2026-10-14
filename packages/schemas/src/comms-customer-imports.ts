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
  /** Pasted text one model call reads people out of. */
  textCharacters: 30000,
  /** People one pasted text may name; more is refused, never cut. */
  textPeople: 500,
  /** Staged people one review page returns. */
  peoplePage: 1000,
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

/**
 * A person's name is the one destination several columns may share: a given
 * name and a family name in two columns are one name, joined in column order.
 */
export const importPropertyTakesSeveralColumns = (
  property: Pick<CommsCustomerImportProperty, 'type'>,
): boolean => property.type === 'personal_name'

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

/** Where an import's people come from. Every kind is staged as one table. */
export const COMMS_CUSTOMER_IMPORT_SOURCE_KINDS = [
  'upload', 'document', 'text', 'mailchimp', 'linkedin', 'hubspot',
] as const
export const CommsCustomerImportSourceInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload'), filename: z.string().min(1).max(255),
    contentBase64: z.string().min(1).max(Math.ceil(COMMS_CUSTOMER_IMPORT_LIMITS.bytes / 3) * 4) }).strict(),
  z.object({ kind: z.literal('document'), pageId: z.string().uuid(), versionId: z.string().uuid() }).strict(),
  /** Text a person pasted; one model call reads the people out of it. */
  z.object({ kind: z.literal('text'),
    text: z.string().min(1).max(COMMS_CUSTOMER_IMPORT_LIMITS.textCharacters) }).strict(),
  /** One audience, read through the sign-in session that authorized it. */
  z.object({ kind: z.literal('mailchimp'), sessionId: z.string().uuid(),
    audienceId: z.string().min(1).max(64) }).strict(),
  /** The signed-in member's own connections. */
  z.object({ kind: z.literal('linkedin'), sessionId: z.string().uuid() }).strict(),
  /** The team's HubSpot contacts: one list, or all of them when no list is named. */
  z.object({ kind: z.literal('hubspot'), listId: z.string().min(1).max(64).nullable() }).strict(),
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

/**
 * Which people of the staged table are added, and the list they join. The
 * person decides both on the review screen, before anything is written.
 */
export const CommsCustomerImportChoiceSchema = z.object({
  /** Source rows to add; null adds every row. */
  includedOrdinals: z.array(z.number().int().min(1)).max(COMMS_CUSTOMER_IMPORT_LIMITS.rows).nullable(),
  listId: z.string().uuid().nullable(),
}).strict()
export type CommsCustomerImportChoice = z.infer<typeof CommsCustomerImportChoiceSchema>

export const CommsCustomerImportSourceSchema = z.object({
  kind: z.enum(COMMS_CUSTOMER_IMPORT_SOURCE_KINDS), filename: z.string().max(255),
  hash: z.string(), pageId: z.string().uuid().nullable(), versionId: z.string().uuid().nullable(),
  savedAt: z.string().nullable(), native: z.boolean(),
  /** What the source calls itself where it is not a file: an audience, a list. */
  label: z.string().max(255).nullable().default(null),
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
  /** `reading`: another service is still being read, a bounded page per request. */
  state: z.enum(['reading', 'source', 'mapping', 'ready', 'importing', 'completed', 'cancelled', 'expired',
    'blocked', 'approval_required', 'input_required', 'denied']),
  source: CommsCustomerImportSourceSchema,
  expiresAt: z.string(),
  /** People read so far from another service; null once the read has ended. */
  reading: z.object({ rows: z.number().int().nonnegative() }).strict().nullable().default(null),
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
  /** The list the added and already-existing people join; null for none. */
  listId: z.string().uuid().nullable().default(null),
  /** How many rows the person chose to add; null while every row is in. */
  chosenRows: z.number().int().nonnegative().nullable().default(null),
  /** Of the skipped rows, those whose person the CRM already held. */
  existingRows: z.number().int().nonnegative().default(0),
}).strict()
export type CommsCustomerImportBatch = z.infer<typeof CommsCustomerImportBatchSchema>

/**
 * One staged row as the person checks it before adding: who it is, the few
 * values that tell them from another, and why it cannot be added if it cannot.
 * Read from the encrypted staging; never kept once the import ends.
 */
export const CommsCustomerImportPersonSchema = z.object({
  ordinal: z.number().int().min(1),
  /** The name as it will be saved; empty when the row has none. */
  name: z.string().max(300),
  details: z.array(z.string().max(300)).max(4),
  issue: z.object({
    code: z.string().max(100), reason: z.string().max(300), propertyKey: z.string().max(200).nullable(),
  }).strict().nullable(),
}).strict()
export type CommsCustomerImportPerson = z.infer<typeof CommsCustomerImportPersonSchema>
export const CommsCustomerImportPeopleSchema = z.object({
  people: z.array(CommsCustomerImportPersonSchema).max(COMMS_CUSTOMER_IMPORT_LIMITS.peoplePage),
  /** The last ordinal returned when more follow; null at the end. */
  nextCursor: z.number().int().nullable(),
  /** Rows with something in them. */
  total: z.number().int().nonnegative(),
  /** Of those, the rows that can be added. */
  addable: z.number().int().nonnegative(),
  /** Rows with nothing in them, left out of the list. */
  blank: z.number().int().nonnegative(),
}).strict()
export type CommsCustomerImportPeople = z.infer<typeof CommsCustomerImportPeopleSchema>
