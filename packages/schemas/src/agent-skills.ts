import { z } from 'zod'
import { CatalogClassificationSchema, CatalogSourceSchema } from './catalog-content-review.js'

export const AgentSkillModeSchema = z.enum(['all_published', 'selected_only'])
export const AgentSkillLoadModeSchema = z.enum(['available', 'always', 'excluded'])
export const AgentSkillSelectionSchema = z.object({
  skillId: z.string().uuid(), loadMode: AgentSkillLoadModeSchema,
}).strict()
export const UnavailableAgentSkillSelectionSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/u), loadMode: AgentSkillLoadModeSchema,
}).strict()
export const PortableAgentSkillPolicySchema = z.object({
  mode: AgentSkillModeSchema,
  selections: z.array(UnavailableAgentSkillSelectionSchema).max(200),
}).strict().refine(input => new Set(input.selections.map(row => row.slug)).size === input.selections.length,
  { message: 'Choose each skill once' })
export const AgentSkillPolicyWriteSchema = z.object({
  mode: AgentSkillModeSchema, revision: z.number().int().min(0),
  selections: z.array(AgentSkillSelectionSchema).max(200),
  unavailableSelections: z.array(UnavailableAgentSkillSelectionSchema).max(200).default([]),
}).strict().refine((input) => new Set(input.selections.map((row) => row.skillId)).size === input.selections.length,
  { message: 'Choose each skill once' })
export const PublishedSkillSummarySchema = z.object({
  id: z.string().uuid(), slug: z.string(), name: z.string(), description: z.string(),
  categoryId: z.string().uuid(), category: z.string(), releaseId: z.string().uuid(),
  classification: CatalogClassificationSchema, source: CatalogSourceSchema.nullable(),
  defaultLoadMode: z.enum(['available', 'always']).nullable(),
})
export const AgentSkillEffectiveRowSchema = z.object({
  skillId: z.string().uuid(), name: z.string(), slug: z.string(),
  loadMode: AgentSkillLoadModeSchema, inherited: z.boolean(), available: z.boolean(),
  releaseId: z.string().uuid().nullable(),
  defaultLoadMode: z.enum(['available', 'always']).nullable().default(null),
  classification: CatalogClassificationSchema.nullable().default(null),
})
export const AgentSkillPolicyRecordSchema = z.object({
  mode: AgentSkillModeSchema, revision: z.number().int(),
  selections: z.array(AgentSkillSelectionSchema), effective: z.array(AgentSkillEffectiveRowSchema),
  canEdit: z.boolean(),
  supported: z.boolean().default(true),
  unavailableSelections: z.array(UnavailableAgentSkillSelectionSchema).default([]),
})
export type AgentSkillPolicyInput = z.infer<typeof AgentSkillPolicyWriteSchema>
export type AgentSkillPolicyRecord = z.infer<typeof AgentSkillPolicyRecordSchema>
export type PublishedSkillSummary = z.infer<typeof PublishedSkillSummarySchema>

export const PlatformSkillCategorySchema = z.object({
  id: z.string().uuid(), slug: z.string(), name: z.string(), revision: z.number().int(),
  position: z.number().int(), archivedAt: z.string().nullable(),
})
export const CreatePlatformSkillCategorySchema = z.object({
  name: z.string().trim().min(1).max(120), position: z.number().int().min(0).max(1000).default(0),
}).strict()
export const UpdatePlatformSkillCategorySchema = CreatePlatformSkillCategorySchema.partial().extend({
  revision: z.number().int().min(0), archive: z.boolean().optional(),
  moveToCategoryId: z.string().uuid().optional(),
}).strict()
export type PlatformSkillCategoryRecord = z.infer<typeof PlatformSkillCategorySchema>
