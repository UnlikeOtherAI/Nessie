import { z } from 'zod'

export const SKILL_NAME_MAX = 80
export const SKILL_DESCRIPTION_MAX = 300
export const SKILL_INSTRUCTIONS_MAX_BYTES = 16_000
export const SKILL_TOOL_IDS_MAX = 12
export const SKILL_RULES_MAX = 40
export const SKILL_RULE_MAX_CHARS = 600
export const SKILL_REFERENCE_MAX_BYTES = 64 * 1024
export const SKILL_REFERENCES_MAX = 10
export const SKILLS_PER_RUN_MAX = 3

export const SkillKindSchema = z.enum(['curated', 'custom'])
export type SkillKind = z.infer<typeof SkillKindSchema>

export const SkillSlugSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, digits, and hyphens')

export const SkillReferenceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Reference name must be a plain filename without paths')

const utf8Bytes = (value: string): number => new TextEncoder().encode(value).byteLength

export const SkillInstructionsSchema = z
  .string()
  .trim()
  .min(1, 'Instructions are required')
  .refine(
    (value) => utf8Bytes(value) <= SKILL_INSTRUCTIONS_MAX_BYTES,
    `Instructions must be at most ${SKILL_INSTRUCTIONS_MAX_BYTES} UTF-8 bytes`,
  )

export const SkillReferenceInputSchema = z.object({
  body: z
    .string()
    .refine(
      (value) => utf8Bytes(value) <= SKILL_REFERENCE_MAX_BYTES,
      `Reference body must be at most ${SKILL_REFERENCE_MAX_BYTES} UTF-8 bytes`,
    ),
  mimeType: z.string().trim().min(1).max(80).default('text/markdown'),
  name: SkillReferenceNameSchema,
})
export type SkillReferenceInput = z.infer<typeof SkillReferenceInputSchema>

export const SkillToolIdsSchema = z
  .array(z.string().trim().min(1).max(120))
  .max(SKILL_TOOL_IDS_MAX)
  .default([])

export const SkillRulesSchema = z
  .array(z.string().trim().min(1).max(SKILL_RULE_MAX_CHARS))
  .max(SKILL_RULES_MAX)
  .default([])

export const SkillCreateInputSchema = z.object({
  description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX),
  instructions: SkillInstructionsSchema,
  name: z.string().trim().min(1).max(SKILL_NAME_MAX),
  references: z.array(SkillReferenceInputSchema).max(SKILL_REFERENCES_MAX).default([]),
  rules: SkillRulesSchema,
  slug: SkillSlugSchema.optional(),
  toolIds: SkillToolIdsSchema,
})
export type SkillCreateInput = z.infer<typeof SkillCreateInputSchema>

export const SkillUpdateInputSchema = z.object({
  description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX).optional(),
  instructions: SkillInstructionsSchema.optional(),
  name: z.string().trim().min(1).max(SKILL_NAME_MAX).optional(),
  references: z.array(SkillReferenceInputSchema).max(SKILL_REFERENCES_MAX).optional(),
  rules: SkillRulesSchema.optional(),
  toolIds: SkillToolIdsSchema.optional(),
})
export type SkillUpdateInput = z.infer<typeof SkillUpdateInputSchema>

export const SkillImportFileSchema = z.object({
  body: z.string(),
  mimeType: z.string().trim().min(1).max(120).optional(),
  name: z.string().trim().min(1).max(200),
})
export type SkillImportFile = z.infer<typeof SkillImportFileSchema>

export const SkillImportInputSchema = z.object({
  files: z.array(SkillImportFileSchema).max(20).optional(),
  markdown: z.string().trim().min(1).optional(),
  slug: SkillSlugSchema.optional(),
}).refine((value) => Boolean(value.markdown || (value.files && value.files.length > 0)), {
  message: 'Provide either markdown text or at least one file to import',
})
export type SkillImportInput = z.infer<typeof SkillImportInputSchema>

export const SkillPickerUpdateSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(1).max(200).optional(),
})
export type SkillPickerUpdate = z.infer<typeof SkillPickerUpdateSchema>

export const AgentSkillToggleSchema = z.object({
  enabled: z.boolean(),
})
export type AgentSkillToggle = z.infer<typeof AgentSkillToggleSchema>

export const ClosedSkillSnapshotSchema = z.object({
  body: z.string(),
  fetchedAt: z.string().min(1),
  finalUrl: z.string().min(1),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  scan: z.object({
    findings: z.array(z.string()).default([]),
    passed: z.literal(true),
  }),
  url: z.string().min(1),
})

/** Mirrors `@deep/agent` SkillArtifactSchema v2 so worker verifies it directly. */
export const ClosedSkillArtifactSchema = z.object({
  classification: z.enum(['PUBLIC', 'LICENSED', 'TENANT', 'RESTRICTED']),
  manifest: z.object({
    snapshots: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
    sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  snapshots: z.array(ClosedSkillSnapshotSchema),
  source: z.string(),
})
export type ClosedSkillArtifact = z.infer<typeof ClosedSkillArtifactSchema>

export const SkillReferenceViewSchema = z.object({
  body: z.string().optional(),
  contentHash: z.string(),
  id: z.string().uuid(),
  mimeType: z.string(),
  name: z.string(),
})
export type SkillReferenceView = z.infer<typeof SkillReferenceViewSchema>

export const SkillSummarySchema = z.object({
  agentCount: z.number().int().min(0),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  curatedSlug: z.string().nullable(),
  description: z.string(),
  id: z.string().uuid(),
  kind: SkillKindSchema,
  name: z.string(),
  referenceCount: z.number().int().min(0),
  revision: z.number().int().min(1),
  slug: z.string(),
  toolIds: z.array(z.string()),
  updatedAt: z.string(),
})
export type SkillSummary = z.infer<typeof SkillSummarySchema>

export const SkillDetailSchema = SkillSummarySchema.extend({
  agents: z.array(z.object({
    agentKind: z.string(),
    id: z.string().uuid(),
    name: z.string(),
    role: z.string(),
  })),
  artifactHash: z.string(),
  canEdit: z.boolean(),
  instructions: z.string(),
  references: z.array(SkillReferenceViewSchema),
  rules: z.array(z.string()),
})
export type SkillDetail = z.infer<typeof SkillDetailSchema>

export const CorrectionVerdictSchema = z.enum(['kept', 'recurred'])
export type CorrectionVerdict = z.infer<typeof CorrectionVerdictSchema>
