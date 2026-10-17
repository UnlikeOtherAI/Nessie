import { z } from 'zod'

export const HubSpotSyncGroupSchema = z.enum([
  'companies',
  'contacts',
  'deals',
  'tickets',
  'tasks',
  'notes',
  'calls',
  'meetings',
  'emails',
])
export type HubSpotSyncGroup = z.infer<typeof HubSpotSyncGroupSchema>
export const HUBSPOT_SYNC_GROUPS = HubSpotSyncGroupSchema.options
export const HubSpotSyncDirectionSchema = z.enum(['off', 'to_hubspot', 'from_hubspot', 'both'])
export type HubSpotSyncDirection = z.infer<typeof HubSpotSyncDirectionSchema>
export const HubSpotSyncSideSchema = z.enum(['hubspot', 'deepcrm'])
export type HubSpotSyncSide = z.infer<typeof HubSpotSyncSideSchema>
const Key = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/)
  .max(100)

export const HubSpotSyncFieldSchema = z
  .object({
    hubspot: z.array(Key).min(1).max(8),
    deepcrm: Key,
    codec: z.enum([
      'text',
      'name',
      'location',
      'list',
      'number',
      'boolean',
      'date',
      'datetime',
      'currency',
      'option',
      'json',
    ]),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    options: z
      .array(z.object({ hubspot: z.string().max(200), deepcrm: z.string().max(200) }).strict())
      .max(200)
      .default([]),
  })
  .strict()
export type HubSpotSyncField = z.infer<typeof HubSpotSyncFieldSchema>
export const HubSpotSyncGroupConfigSchema = z
  .object({
    direction: HubSpotSyncDirectionSchema,
    fields: z.array(HubSpotSyncFieldSchema).max(50),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.fields.map((field) => field.deepcrm)).size !== value.fields.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Destination fields must be distinct.' })
    }
    const properties = value.fields.flatMap((field) => field.hubspot)
    if (new Set(properties).size !== properties.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'HubSpot properties must be distinct.' })
    }
  })
export const HubSpotSyncConfigSchema = z
  .object({
    groups: z.record(HubSpotSyncGroupSchema, HubSpotSyncGroupConfigSchema),
  })
  .strict()
  .refine(
    (value) => HUBSPOT_SYNC_GROUPS.every((group) => value.groups[group]),
    'Every group needs a direction.',
  )
export type HubSpotSyncConfig = z.infer<typeof HubSpotSyncConfigSchema>

export const HubSpotSyncConnectSchema = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('token'),
      accessToken: z.string().trim().min(20).max(4096),
      dedicatedScopeConfirmed: z.literal(true),
    })
    .strict(),
  z.object({ source: z.literal('clients_connection') }).strict(),
  z
    .object({
      source: z.literal('personal_access_key'),
      personalAccessKey: z.string().trim().min(20).max(4096),
      dedicatedScopeConfirmed: z.literal(true),
    })
    .strict(),
])
export const HubSpotSyncRunStateSchema = z.enum([
  'scanning',
  'review',
  'applying',
  'paused',
  'completed',
  'stopped',
  'failed',
])
export const HubSpotSyncRunSchema = z
  .object({
    id: z.string().uuid(),
    state: HubSpotSyncRunStateSchema,
    scanned: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    needsReview: z.number().int().nonnegative(),
    errorCode: z.string().nullable(),
    ownedByViewer: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict()
export type HubSpotSyncRun = z.infer<typeof HubSpotSyncRunSchema>
export const HubSpotSyncTeamSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().nullable(),
    canConfigure: z.boolean(),
    deepCrmAvailable: z.boolean(),
    linkedToUoa: z.boolean(),
    canReuseConnection: z.boolean(),
    connection: z
      .object({ portalId: z.string(), config: HubSpotSyncConfigSchema, connected: z.boolean() })
      .strict()
      .nullable(),
    run: HubSpotSyncRunSchema.nullable(),
  })
  .strict()
export const HubSpotSyncSettingsSchema = z.object({ teams: z.array(HubSpotSyncTeamSchema) }).strict()
export type HubSpotSyncSettings = z.infer<typeof HubSpotSyncSettingsSchema>

export const HubSpotSyncRecordSchema = z
  .object({
    id: z.string().min(1).max(200),
    label: z.string(),
    values: z.record(z.unknown()),
    stamp: z.string(),
    visibility: z.string().optional(),
    companies: z.array(z.string()).max(6).optional(),
  })
  .strict()
export type HubSpotSyncRecord = z.infer<typeof HubSpotSyncRecordSchema>
export const HubSpotSyncCandidatesSchema = z
  .object({ records: z.array(HubSpotSyncRecordSchema), incomplete: z.boolean() })
  .strict()
export const HubSpotSyncItemSchema = z
  .object({
    id: z.string().uuid(),
    group: HubSpotSyncGroupSchema,
    sourceSide: HubSpotSyncSideSchema,
    state: z.enum(['review', 'ready', 'done', 'skipped', 'stale', 'unknown', 'failed']),
    source: HubSpotSyncRecordSchema.nullable(),
    target: HubSpotSyncRecordSchema.nullable(),
    candidates: z.array(HubSpotSyncRecordSchema),
    reason: z.string().nullable(),
    conflictFields: z.array(z.string()),
    errorCode: z.string().nullable(),
  })
  .strict()
export type HubSpotSyncItem = z.infer<typeof HubSpotSyncItemSchema>
export const HubSpotSyncItemsSchema = z
  .object({
    items: z.array(HubSpotSyncItemSchema),
    nextCursor: z.string().nullable(),
  })
  .strict()
export const HubSpotSyncDecisionSchema = z
  .object({
    action: z.enum(['link', 'create', 'skip']),
    targetId: z.string().min(1).max(200).optional(),
    fields: z.record(Key, HubSpotSyncSideSchema).default({}),
    sourceStamp: z.string().min(1).max(200).optional(),
    targetStamp: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine(
    (value) => value.action !== 'link' || (value.targetId && value.targetStamp),
    'Choose a counterpart and its version.',
  )
  .refine((value) => value.action === 'skip' || value.sourceStamp, 'Confirm the source version.')
export type HubSpotSyncDecision = z.infer<typeof HubSpotSyncDecisionSchema>
export const HubSpotSyncSchemaFieldSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    type: z.string(),
    multi: z.boolean(),
    required: z.boolean(),
    writable: z.boolean(),
    unique: z.boolean().default(false),
    options: z.array(z.object({ id: z.string(), label: z.string() })),
  })
  .strict()
export const HubSpotSyncSchemasSchema = z
  .object({
    groups: z.array(
      z
        .object({
          group: HubSpotSyncGroupSchema,
          deepcrm: z.array(HubSpotSyncSchemaFieldSchema),
          hubspot: z.array(HubSpotSyncSchemaFieldSchema),
          errorCode: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict()
export type HubSpotSyncSchemas = z.infer<typeof HubSpotSyncSchemasSchema>
