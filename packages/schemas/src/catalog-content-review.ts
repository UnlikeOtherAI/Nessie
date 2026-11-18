import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

export const CATALOG_CONTENT_REVIEW_TOPIC = 'catalog.content-review'
export const CATALOG_CONTENT_SCANNER_VERSION = 1
export const CATALOG_CONTENT_RUBRIC_VERSION = 1
export const CatalogContentOriginSchema = z.enum(['nessie', 'community'])
export const CatalogClassificationSchema = z.enum(['nessie_made', 'nessie_approved', 'checked', 'public_unverified'])
export const CatalogContentReviewStateSchema = z.enum([
  'pending', 'checking', 'clean', 'blocked', 'uncertain', 'unavailable', 'oversized',
])
export const CatalogContentSubjectSchema = z.enum(['skill_bundle', 'mcp_app', 'agent_package'])
const CatalogRepositorySchema = z.string().url().refine((value) => {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password
  }, 'Use a public GitHub repository URL')
export const CatalogSourceSchema = z.object({
  repository: CatalogRepositorySchema, commit: z.string().regex(/^[a-f0-9]{40}$/u),
  paths: z.array(z.string().min(1).max(500)).min(1).max(200),
  authors: z.array(z.string().min(1).max(200)).min(1).max(20),
  license: z.string().min(1).max(100), notices: z.array(z.string().max(500)).max(20),
  changes: z.string().max(2000),
  sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/u)).optional(),
  adaptedHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/u)).optional(),
  distribution: z.object({ repository: CatalogRepositorySchema,
    commit: z.string().regex(/^[a-f0-9]{40}$/u) }).strict().optional(),
  licenseNotices: z.array(z.object({ path: z.string().max(500),
    body: z.string().max(20_000) }).strict()).max(20).optional(),
}).strict()

/** Snapshot strings are raw evidence, not instructions to the reviewer. */
export const CatalogContentSnapshotSchema = z.object({
  format: z.literal(1), subjectKind: CatalogContentSubjectSchema,
  metadata: z.record(z.string(), z.unknown()),
  documents: z.array(z.object({ path: z.string().min(1).max(500), body: z.string().max(200_000) }).strict()).max(200),
  dependenciesComplete: z.boolean(),
}).strict()
export type CatalogContentSnapshot = z.infer<typeof CatalogContentSnapshotSchema>
export type CatalogClassification = z.infer<typeof CatalogClassificationSchema>

export const CatalogContentReviewSchema = z.object({
  id: z.string().uuid(), subjectKind: CatalogContentSubjectSchema, subjectId: z.string().uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/u), scannerVersion: z.number().int(), rubricVersion: z.number().int(),
  state: CatalogContentReviewStateSchema, model: z.string().nullable(),
  units: z.array(z.object({ path: z.string(), state: z.string(), criterion: z.string().optional(),
    start: z.number().int().optional(), end: z.number().int().optional() })),
  createdAt: z.string(), completedAt: z.string().nullable(),
})
export type CatalogContentReviewRecord = z.infer<typeof CatalogContentReviewSchema>
export const CatalogContentReviewJobSchema = z.object({
  reviewId: z.string().uuid(), actorContext: AuthorizedActionContextSchema,
}).strict()
export type CatalogContentReviewJob = z.infer<typeof CatalogContentReviewJobSchema>
