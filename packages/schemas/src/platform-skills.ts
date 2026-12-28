import { z } from 'zod'
import { CatalogContentOriginSchema, CatalogContentReviewSchema, CatalogSourceSchema } from './catalog-content-review.js'

export const PlatformSkillIdParamsSchema = z.object({ skillId: z.string().uuid() })
export const PlatformSkillPageParamsSchema = PlatformSkillIdParamsSchema.extend({ pageId: z.string().uuid() })
export const PlatformSkillListQuerySchema = z.object({
  cursor: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
})
export const PlatformSkillManagementListQuerySchema = PlatformSkillListQuerySchema.extend({
  category: z.string().min(1).max(120).optional(),
  categoryId: z.string().uuid().optional(), query: z.string().trim().max(200).optional(),
  status: z.enum(['draft', 'published']).optional(),
})
export const PlatformSkillCategoryListQuerySchema = PlatformSkillListQuerySchema.extend({
  cursor: z.string().min(1).max(120).optional(),
})
export const PlatformSkillCatalogueQuerySchema = PlatformSkillListQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(20).default(10),
  query: z.string().trim().max(200).optional(), categoryId: z.string().uuid().optional(),
})
export const PlatformSkillVersionListQuerySchema = PlatformSkillListQuerySchema.extend({
  cursor: z.string().regex(/^[1-9][0-9]{0,9}$/).optional(),
})
export const CreatePlatformSkillSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/),
  name: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(600),
  category: z.string().trim().min(1).max(120).optional(), categoryId: z.string().uuid().optional(),
  origin: CatalogContentOriginSchema.optional(), source: CatalogSourceSchema.nullable().optional(),
}).strict()
export const UpdatePlatformSkillSchema = CreatePlatformSkillSchema.omit({ slug: true }).partial().extend({
  revision: z.number().int().min(0),
  endorsed: z.boolean().optional(),
})
export const CreatePlatformSkillPageSchema = z.object({
  parentPageId: z.string().uuid().nullable().optional(),
  kind: z.enum(['folder', 'document']),
  title: z.string().trim().min(1).max(160).refine((title) => !/[\\/\u0000-\u001f:%?#]/u.test(title)
    && title !== '.' && title !== '..', 'Use a single safe filename or folder name'),
  body: z.string().max(200_000).optional(), changeComment: z.string().max(500).optional(),
})
export const UpdatePlatformSkillPageSchema = CreatePlatformSkillPageSchema.omit({ kind: true }).partial().extend({
  revision: z.number().int().min(0), status: z.enum(['draft', 'archived']).optional(),
})
export const PublishPlatformSkillSchema = z.object({ revision: z.number().int().min(0) })
export const RestorePlatformSkillVersionSchema = PublishPlatformSkillSchema.extend({ versionId: z.string().uuid() })
export const ReadPlatformSkillSchema = z.object({
  skillId: z.string().uuid(), path: z.string().min(1).max(500).default('SKILL.md'),
  releaseId: z.string().uuid().optional(), versionId: z.string().uuid().optional(),
  offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(20_000).default(12_000),
}).refine((input) => input.offset === 0 || Boolean(input.releaseId && input.versionId), {
  message: 'Continuation requires releaseId and versionId',
})

export const PlatformSkillVersionSchema = z.object({
  activeDraft: z.boolean().optional(),
  id: z.string().uuid(), pageId: z.string().uuid(), versionNumber: z.number().int(), body: z.string(),
  changeComment: z.string().nullable(), authorType: z.enum(['user', 'service']), authorId: z.string(), createdAt: z.string(),
})
export const PlatformSkillSchema = CreatePlatformSkillSchema.extend({
  id: z.string().uuid(), revision: z.number().int(), publishedReleaseId: z.string().uuid().nullable(),
  category: z.string(), categoryId: z.string().uuid(), origin: CatalogContentOriginSchema,
  source: CatalogSourceSchema.nullable(), defaultLoadMode: z.enum(['available', 'always']).nullable(),
  endorsed: z.boolean().default(false),
  hasUnpublishedChanges: z.boolean().optional(),
  currentDigest: z.string().nullable(), latestReview: CatalogContentReviewSchema.nullable(),
  createdAt: z.string(), updatedAt: z.string(),
})
export const PlatformSkillPageSchema = z.object({
  id: z.string().uuid(), skillId: z.string().uuid(), parentPageId: z.string().uuid().nullable(),
  kind: z.enum(['folder', 'document']), title: z.string(), path: z.string(),
  status: z.enum(['draft', 'published', 'archived']), revision: z.number().int(),
  publishedVersionId: z.string().uuid().nullable(),
  latestVersion: PlatformSkillVersionSchema.nullable(), publishedVersion: PlatformSkillVersionSchema.nullable(),
  createdAt: z.string(), updatedAt: z.string(),
})
export type PlatformSkill = z.infer<typeof PlatformSkillSchema>
export type PlatformSkillPage = z.infer<typeof PlatformSkillPageSchema>
export type PlatformSkillVersion = z.infer<typeof PlatformSkillVersionSchema>
