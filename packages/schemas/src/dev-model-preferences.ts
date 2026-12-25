import { z } from 'zod'

export const DEV_MODEL_PREFERENCES_SETTING_KEY = 'dev.modelPreferences' as const
export const DEV_MODEL_CATALOG_SETTING_KEY = 'dev.modelPreferences.catalog' as const
export const DEV_MODEL_PREFERENCES_DEFAULTS_VERSION = 2
export const DEV_MODEL_PREFERENCES_MAX_ROWS = 64
export const DEV_MODEL_EFFORT_TOKEN_RE = /^[a-z0-9_-]{1,32}$/

export const isValidDevModelEffortToken = (value: unknown): value is string =>
  typeof value === 'string' && DEV_MODEL_EFFORT_TOKEN_RE.test(value)

export const ownRecordLookup = <T>(
  record: Readonly<Record<string, T>> | null | undefined,
  key: string,
): T | undefined =>
  record && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined

export const cleanDevModelPreferenceText = (value: string): string =>
  String(value)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Truncates so UTF-16 length <= maxUtf16Length without ever splitting a surrogate pair. */
export const truncateUtf16Safe = (value: string, maxUtf16Length: number): string => {
  if (maxUtf16Length <= 0) return ''
  if (value.length <= maxUtf16Length) return value
  let out = ''
  for (const cp of value) {
    if (out.length + cp.length > maxUtf16Length) break
    out += cp
  }
  return out
}

export const DEV_MODEL_VENDORS = ['anthropic', 'openai', 'google', 'xai', 'muse', 'local', 'other'] as const
export type DevModelVendor = (typeof DEV_MODEL_VENDORS)[number]
export const DevModelVendorSchema = z.enum(DEV_MODEL_VENDORS)

export const DEV_MODEL_WORK_TYPE_PRESET_KEYS = [
  'daily_driver',
  'standard_coding',
  'tiny_jobs',
  'complex_coding_architecture',
  'ui_design',
  'getting_unstuck',
  'coding_performance',
  'research',
  'review',
] as const
export type DevModelWorkTypePresetKey = (typeof DEV_MODEL_WORK_TYPE_PRESET_KEYS)[number]
export const DevModelWorkTypePresetKeySchema = z.enum(DEV_MODEL_WORK_TYPE_PRESET_KEYS)

export const DEV_MODEL_WORK_TYPE_LABELS: Record<DevModelWorkTypePresetKey, string> = {
  daily_driver: 'Daily driver',
  standard_coding: 'Standard coding',
  tiny_jobs: 'Tiny jobs',
  complex_coding_architecture: 'Complex coding and architecture',
  ui_design: 'UI design',
  getting_unstuck: 'Getting unstuck',
  coding_performance: 'Coding and performance',
  research: 'Research',
  review: 'Review',
}

export const DEV_MODEL_PRESET_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  'claude-opus-5-5': 'Opus 5.5',
  'sol-6.2': 'Sol 6.2',
  'astra-6.3': 'Astra 6.3',
  'claude-fable-5-2': 'Fable 5.2',
  'neon-4': 'Neon 4',
  'luna-6': 'Luna 6',
  grok: 'Grok',
}

export const KNOWN_EFFORT_ORDER = [
  'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max',
] as const

const NonBlankIdSchema = z.string().trim().min(1).max(80)
const NonBlankPresetKeySchema = z.string().trim().min(1).max(64)
const NonBlankSlugSchema = z.string().trim().min(1).max(120)

export const DevModelEffortTokenSchema = z.string().trim().regex(
  DEV_MODEL_EFFORT_TOKEN_RE,
  'Effort must be 1-32 lowercase letters, digits, hyphens, or underscores.',
)

export const DevModelPreferenceRowSchema = z.object({
  id: NonBlankIdSchema,
  presetKey: NonBlankPresetKeySchema.nullable(),
  presetVersion: z.number().int().min(1).nullable(),
  editedFromDefault: z.boolean().default(false),
  modelSlug: z.string().trim().max(120),
  workTypeKey: DevModelWorkTypePresetKeySchema.nullable(),
  workTypeCustom: z.string().max(120).default(''),
  effort: DevModelEffortTokenSchema.nullable(),
  maxEffort: DevModelEffortTokenSchema.nullable(),
  notes: z.string().max(280).default(''),
}).strict()
export type DevModelPreferenceRow = z.infer<typeof DevModelPreferenceRowSchema>

export const DevModelPreferenceWriteRowSchema = DevModelPreferenceRowSchema.extend({
  modelSlug: NonBlankSlugSchema,
}).superRefine((row, ctx) => {
  if (cleanDevModelPreferenceText(row.modelSlug).length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['modelSlug'],
      message: 'Model slug must contain visible characters.',
    })
  }
  if (row.workTypeKey === null && cleanDevModelPreferenceText(row.workTypeCustom).length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['workTypeCustom'],
      message: 'A row without a preset work type must have a non-empty custom work type.',
    })
  }
  if (row.maxEffort !== null && row.effort === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxEffort'],
      message: 'maxEffort requires a primary effort.',
    })
  } else if (row.effort !== null && row.maxEffort !== null) {
    const idxEff = KNOWN_EFFORT_ORDER.indexOf(row.effort as (typeof KNOWN_EFFORT_ORDER)[number])
    const idxMax = KNOWN_EFFORT_ORDER.indexOf(row.maxEffort as (typeof KNOWN_EFFORT_ORDER)[number])
    if (row.effort === row.maxEffort || (idxEff !== -1 && idxMax !== -1 && idxMax <= idxEff)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxEffort'],
        message: 'maxEffort must be strictly higher than effort.',
      })
    }
  }
})

const assertUniqueAndReservedDevModelRows = (
  rows: readonly Pick<DevModelPreferenceRow, 'id' | 'presetKey'>[],
  ctx: z.RefinementCtx,
) => {
  const seenIds = new Set<string>()
  const seenPresets = new Set<string>()
  rows.forEach((row, index) => {
    if (seenIds.has(row.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [index, 'id'],
        message: `Duplicate row id "${row.id}".`,
      })
    }
    seenIds.add(row.id)
    if (row.presetKey === null) {
      if (row.id.startsWith('preset:')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'id'],
          message: 'Custom row ids must not use the reserved "preset:" prefix.',
        })
      }
    } else {
      if (row.id !== `preset:${row.presetKey}`) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'id'],
          message: `Preset row id "${row.id}" must match "preset:${row.presetKey}".`,
        })
      }
      if (seenPresets.has(row.presetKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'presetKey'],
          message: `Duplicate preset key "${row.presetKey}".`,
        })
      }
      seenPresets.add(row.presetKey)
    }
  })
}

export const DevModelLastKnownSchema = z.object({
  slug: NonBlankSlugSchema,
  displayName: z.string().trim().min(1).max(160),
  vendor: DevModelVendorSchema,
  kind: z.enum(['live', 'alias']),
  efforts: z.array(DevModelEffortTokenSchema).max(16),
  lastSeenAt: z.string().datetime(),
  where: z.string().trim().max(160).nullable().optional(),
}).strict()
export type DevModelLastKnown = z.infer<typeof DevModelLastKnownSchema>

export const DevModelSourceModelSchema = z.object({
  slug: NonBlankSlugSchema,
  displayName: z.string().trim().min(1).max(160),
  vendor: DevModelVendorSchema,
  kind: z.enum(['live', 'alias']),
  efforts: z.array(DevModelEffortTokenSchema).max(16),
  where: z.string().trim().max(160).nullable().optional(),
}).strict()
export type DevModelSourceModel = z.infer<typeof DevModelSourceModelSchema>

export const DevModelDiscoverySourceSchema = z.object({
  sourceId: z.string().trim().min(1).max(160),
  sourceKind: z.enum(['executor_cli', 't3_env', 'local_host']),
  computerId: z.string().trim().min(1).max(120).nullable().optional(),
  checkedAt: z.string().datetime(),
  models: z.record(NonBlankSlugSchema, DevModelSourceModelSchema),
}).strict()
export type DevModelDiscoverySource = z.infer<typeof DevModelDiscoverySourceSchema>

export const StoredDevModelCatalogSchema = z.object({
  version: z.literal(1).default(1),
  discoveredAt: z.string().datetime().optional(),
  sources: z.record(z.string().trim().min(1).max(160), DevModelDiscoverySourceSchema).default({}),
}).strict()
export type StoredDevModelCatalog = z.infer<typeof StoredDevModelCatalogSchema>

export const DevModelAvailableSchema = DevModelLastKnownSchema.extend({
  onlineComputers: z.number().int().min(0),
  online: z.boolean(),
}).strict()
export type DevModelAvailable = z.infer<typeof DevModelAvailableSchema>

export const DevModelUpgradeSummarySchema = z.object({
  fromVersion: z.number().int().min(0),
  toVersion: z.number().int().min(1),
  upgradedKeys: z.array(NonBlankPresetKeySchema).max(64),
}).strict()
export type DevModelUpgradeSummary = z.infer<typeof DevModelUpgradeSummarySchema>

export const StoredDevModelPreferencesSchema = z.object({
  revision: z.number().int().min(0).default(0),
  defaultsVersion: z.number().int().min(0).default(DEV_MODEL_PREFERENCES_DEFAULTS_VERSION),
  deletedPresetKeys: z.array(NonBlankPresetKeySchema).max(64).default([]),
  dismissedUpgradeVersion: z.number().int().min(1).nullable().default(null),
  lastUpgradeSummary: DevModelUpgradeSummarySchema.nullable().default(null),
  rows: z.array(DevModelPreferenceRowSchema)
    .max(DEV_MODEL_PREFERENCES_MAX_ROWS)
    .superRefine(assertUniqueAndReservedDevModelRows),
  // Legacy inline cache accepted on read for backwards compatibility; new writes keep catalog separate.
  lastKnownModels: z.record(NonBlankSlugSchema, DevModelLastKnownSchema).optional(),
}).strict()
export type StoredDevModelPreferences = z.infer<typeof StoredDevModelPreferencesSchema>

export const CompiledDevModelRowSchema = z.object({
  priority: z.number().int().min(1),
  rowId: NonBlankIdSchema,
  modelCell: z.string(),
  workTypeCell: z.string(),
  effortCell: z.string(),
  notesCell: z.string(),
  modelFenced: z.boolean(),
  workTypeFenced: z.boolean(),
  notesFenced: z.boolean(),
}).strict()
export type CompiledDevModelRow = z.infer<typeof CompiledDevModelRowSchema>

export const CompiledDevModelPromptSchema = z.object({
  intro: z.array(z.string()),
  prompt: z.string(),
  rows: z.array(CompiledDevModelRowSchema),
}).strict()
export type CompiledDevModelPrompt = z.infer<typeof CompiledDevModelPromptSchema>

export const DevModelDroppedRowReasonCodeSchema = z.enum([
  'missing_model',
  'missing_work_type',
  'max_effort_requires_effort',
  'invalid_effort_range',
  'effort_not_offered',
  'invalid_row',
])
export type DevModelDroppedRowReasonCode = z.infer<typeof DevModelDroppedRowReasonCodeSchema>

export const DevModelDroppedRowSchema = z.object({
  id: NonBlankIdSchema,
  reasonCode: DevModelDroppedRowReasonCodeSchema,
  reason: z.string().min(1).max(200),
  modelSlug: z.string().max(160).default(''),
  workTypeKey: DevModelWorkTypePresetKeySchema.nullable().default(null),
  workTypeCustom: z.string().max(80).default(''),
}).strict()
export type DevModelDroppedRow = z.infer<typeof DevModelDroppedRowSchema>

export const DevModelPreferencesResponseSchema = z.object({
  revision: z.number().int().min(0),
  defaultsVersion: z.number().int().min(1),
  corrupt: z.boolean().default(false),
  canEdit: z.boolean(),
  connectedComputers: z.number().int().min(0),
  onlineComputers: z.number().int().min(0),
  discoveryIncomplete: z.boolean().default(false),
  availableModels: z.array(DevModelAvailableSchema),
  catalogModels: z.record(NonBlankSlugSchema, DevModelLastKnownSchema).default({}),
  rows: z.array(DevModelPreferenceRowSchema),
  deletedPresetKeys: z.array(z.string()),
  upgradeNotice: DevModelUpgradeSummarySchema.nullable(),
  droppedCustomRows: z.array(DevModelDroppedRowSchema).optional(),
  compiled: CompiledDevModelPromptSchema,
}).strict()
export type DevModelPreferencesResponse = z.infer<typeof DevModelPreferencesResponseSchema>

const UniqueWriteRowsSchema = z
  .array(DevModelPreferenceWriteRowSchema)
  .max(DEV_MODEL_PREFERENCES_MAX_ROWS)
  .superRefine(assertUniqueAndReservedDevModelRows)

export const DevModelPreferencesUpdateBodySchema = z.object({
  expectedRevision: z.number().int().min(0),
  rows: UniqueWriteRowsSchema.optional(),
  dismissUpgradeNotice: z.boolean().optional(),
  resetToDefaults: z.object({
    removeCustomRows: z.boolean().default(false),
  }).strict().optional(),
}).strict()
export type DevModelPreferencesUpdateBody = z.infer<typeof DevModelPreferencesUpdateBodySchema>

/** A read-only compile of unsaved rows, so every surface shows the prompt the shared compiler makes. */
export const DevModelPreferencesPreviewBodySchema = z.object({
  rows: z.array(DevModelPreferenceRowSchema).max(DEV_MODEL_PREFERENCES_MAX_ROWS),
}).strict()
export type DevModelPreferencesPreviewBody = z.infer<typeof DevModelPreferencesPreviewBodySchema>

export {
  applyDevModelDefaultsUpgrade,
  createDefaultDevModelRows,
  createDefaultStoredDevModelPreferences,
  deriveDeletedPresetKeys,
  DEV_MODEL_PRESET_DEFAULTS,
  devModelRowOrigin,
  matchesDevModelPreset,
  type DevModelPresetDefinition,
} from './dev-model-preferences-defaults.js'

export {
  aggregateCatalogModels,
  compareEffortLevels,
  compileDevFleetCatalogSummary,
  compileDevModelPreferencesPrompt,
  DEV_MODEL_PROMPT_INTRO,
  effortForChangedModel,
  fenceDevModelPreferenceValue,
  findCrossVendorReviewHint,
  inferDevModelVendor,
  isAliasModelSlug,
  isDevModelRowComplete,
  sortEffortTokens,
  staleEffortsForRow,
  truncateCodePoints,
  validateDevModelRowEfforts,
  type CrossVendorReviewHint,
  type DevFleetCatalogSummaryMeta,
} from './dev-model-preferences-compiler.js'
