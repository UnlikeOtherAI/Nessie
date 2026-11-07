import { hashKey, type QueryKey } from '@tanstack/react-query'
import { z } from 'zod'
import {
  KnowledgePageSummarySchema, KnowledgeRootSpaceSchema, KnowledgeSpaceResponseSchema,
  KnowledgeVirtualRowSchema, PaginationMetaSchema,
  type KnowledgePageSummary, type KnowledgeRoot, type KnowledgeSpaceResponse, type KnowledgeVirtualRow,
} from '@nessie/schemas'
import { knowledgeKeys } from './keys'

export const SavedKnowledgeRootSpaceSchema = KnowledgeRootSpaceSchema.pick({
  spaceId: true, name: true, visibility: true, ownerAgentId: true, projectId: true, projectName: true,
  projectAvatarEmoji: true, projectAvatarAttachmentId: true, updatedAt: true,
})
export const SavedKnowledgeRootSchema = z.object({
  myDocuments: SavedKnowledgeRootSpaceSchema,
  projects: z.array(z.object({
    projectId: z.string().uuid(), projectName: z.string(), space: SavedKnowledgeRootSpaceSchema,
  })),
  agentHomes: SavedKnowledgeRootSpaceSchema.array(), agentHomesTruncated: z.boolean(),
  shared: SavedKnowledgeRootSpaceSchema.array(), sharedTruncated: z.boolean(),
  sharedWithMeCount: z.number().int().nonnegative(),
})
export const SavedKnowledgeSpaceSchema = KnowledgeSpaceResponseSchema.pick({
  id: true, name: true, organizationId: true, projectId: true, ownerAgentId: true, visibility: true,
  createdAt: true, updatedAt: true,
}).nullable()
export const SavedKnowledgePagesSchema = KnowledgePageSummarySchema.pick({
  id: true, spaceId: true, title: true, kind: true, parentPageId: true, position: true, status: true,
  labels: true, childPageIds: true, organizationId: true, projectId: true,
  createdAt: true, updatedAt: true, mime: true, sizeBytes: true,
}).array()
export const SavedKnowledgeVirtualPagesSchema = z.object({
  pages: z.array(z.object({ data: KnowledgeVirtualRowSchema.pick({
    id: true, title: true, kind: true, status: true, mime: true, sizeBytes: true,
    createdBy: true, createdAt: true, updatedAt: true, indexing: true, home: true,
  }).array(), meta: PaginationMetaSchema.optional() })).min(1),
  pageParams: z.array(z.unknown()),
}).transform(value => ({ pages: [value.pages[0]!], pageParams: [undefined] }))
export const SavedMyDocsSchema = z.object({ spaceId: z.string().uuid() })

const same = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b)
export const projectSavedKnowledgeRead = (key: QueryKey, data: unknown): unknown | undefined => {
  let schema: z.ZodTypeAny | undefined
  if (same(key, knowledgeKeys.rootNavigation)) schema = SavedKnowledgeRootSchema
  else if (same(key, knowledgeKeys.myDocs)) schema = SavedMyDocsSchema
  else if (typeof key[1] === 'string' && same(key, knowledgeKeys.spaceNavigation(key[1]))) schema = SavedKnowledgeSpaceSchema
  else if (typeof key[2] === 'string' && same(key, knowledgeKeys.projectDocumentsNavigation(key[2]))) schema = SavedKnowledgeSpaceSchema
  else if (typeof key[1] === 'string' && (same(key, knowledgeKeys.pageNavigation(key[1]))
    || (typeof key[4] === 'string' && same(key, knowledgeKeys.pageNavigation(key[1], key[4]))))) schema = SavedKnowledgePagesSchema
  else if ((typeof key[1] === 'string' && same(key, knowledgeKeys.latestNavigation(key[1] === 'organization' ? undefined : key[1])))
    || same(key, knowledgeKeys.sharedNavigation)) schema = SavedKnowledgeVirtualPagesSchema
  const result = schema?.safeParse(data)
  return result?.success ? result.data : undefined
}

const rootSpace = (space: z.infer<typeof SavedKnowledgeRootSpaceSchema>): KnowledgeRoot['myDocuments'] => ({
  ...space, canWrite: false, canManageAccess: false, writeRestricted: true,
})
export const restoreKnowledgeRoot = (root: z.infer<typeof SavedKnowledgeRootSchema>): KnowledgeRoot => ({
  ...root, myDocuments: rootSpace(root.myDocuments), shared: root.shared.map(rootSpace),
  agentHomes: root.agentHomes.map(rootSpace),
  projects: root.projects.map(project => ({ ...project, space: rootSpace(project.space) })),
})
export const restoreKnowledgeSpace = (
  space: z.infer<typeof SavedKnowledgeSpaceSchema>,
): KnowledgeSpaceResponse | null =>
  space && ({ ...space, description: null, metadata: null, writeRestricted: true, memberUserIds: [], memberAgentIds: [],
    canWrite: false, canManageAccess: false, sensitivityTier: 'normal', createdBy: '', deletedAt: null,
    sourceRef: '', visibilityReason: '', policyChainTrace: [] })

export const restoreKnowledgePages = (pages: z.infer<typeof SavedKnowledgePagesSchema>): KnowledgePageSummary[] =>
  pages.map(page => ({ ...page, summary: null, metadata: null, latestVersion: null, publishedVersion: null,
    publishedVersionId: null, publishedReadOnly: true, revision: 0, visibility: 'private', sensitivityTier: 'normal',
    taskId: null, createdBy: '', deletedAt: null, sourceRef: '', visibilityReason: '', policyChainTrace: [] }))

/** Shared grants and people labels stay live; cached virtual rows show only their location. */
export const restoreKnowledgeVirtualPages = (value: z.infer<typeof SavedKnowledgeVirtualPagesSchema>) => ({
  pages: value.pages.map(page => ({ ...page, data: page.data as KnowledgeVirtualRow[] })), pageParams: value.pageParams,
})
