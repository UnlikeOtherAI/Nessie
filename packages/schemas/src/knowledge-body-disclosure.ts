import { z } from 'zod'

export const KnowledgeBodyDisclosureReviewSchema = z.object({
  pageId: z.string().uuid(), versionId: z.string().uuid(), versionNumber: z.number().int().positive(),
  projectId: z.string().uuid(), projectName: z.string().nullable(), body: z.string(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  grantId: z.string().uuid().nullable(),
})
export type KnowledgeBodyDisclosureReview = z.infer<typeof KnowledgeBodyDisclosureReviewSchema>
export const ShareKnowledgeBodyDisclosureSchema = KnowledgeBodyDisclosureReviewSchema.pick({
  versionId: true, projectId: true, contentHash: true, basisHash: true,
}).strict()


/** Shared doorway predicate; authorization still requires current human/project/source checks. */
export const isProjectPublishedBodySharingHome = (page: {
  kind: string; status: string; projectId?: string; publishedVersionId: string | null
  visibility?: string; sensitivityTier?: string; privateToAgentId?: string | null
  userId?: string | null; deletedAt?: string | Date | null
}, space: {
  projectId: string; visibility: string; sensitivityTier: string; ownerAgentId: string | null
  ownerUserId?: string | null; userId?: string | null
  privateToAgentId?: string | null; deletedAt?: string | Date | null
} | null): boolean => Boolean(space && page.kind === 'document' && page.status !== 'archived'
  && page.publishedVersionId && page.projectId === space.projectId
  && page.visibility === 'project' && page.sensitivityTier === 'normal'
  && page.privateToAgentId == null && page.userId == null && page.deletedAt == null
  && space.visibility === 'project' && space.sensitivityTier === 'normal' && space.ownerAgentId == null
  && space.ownerUserId == null && space.userId == null && space.privateToAgentId == null && space.deletedAt == null)
