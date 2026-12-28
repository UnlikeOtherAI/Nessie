import { KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { ME, ORG, PROJECT, recentPages, SPACE, T0 } from './data'

// The Overview's recent items and the Docs folder describe the same project.
// The ensure call returns a space, even when it already exists.
export const ensureDocuments = `/api/v1/knowledge/projects/${PROJECT}/documents`
export const documents = KnowledgeSpaceResponseSchema.parse({
  id: SPACE, name: 'Spring menu', description: null, organizationId: ORG, teamId: ORG, projectId: PROJECT,
  metadata: { projectDocuments: true }, ownerAgentId: null, memberAgentIds: [], memberUserIds: [],
  visibility: 'project', sensitivityTier: 'normal', writeRestricted: false, canWrite: true, canManageAccess: false,
  createdAt: T0, updatedAt: T0, createdBy: ME, deletedAt: null, sourceRef: 'fixture:spring-menu',
  visibilityReason: 'Project readers', policyChainTrace: [],
})

const summaries = recentPages.map((item, position) => {
  const version = item.kind === 'folder' ? null : {
    id: `df200000-0000-4000-8000-00000000000${position + 1}`, pageId: item.id, versionNumber: 1,
    body: null, bodyRef: null, attachmentId: null, sourceContentHash: null, authorType: 'user',
    authorId: ME, changeComment: null, createdAt: item.updatedAt,
  }
  return KnowledgePageSummarySchema.parse({
    ...item, organizationId: ORG, teamId: ORG, projectId: PROJECT, summary: null, metadata: null,
    parentPageId: null, position, labels: [], childPageIds: [], revision: 1,
    latestVersion: version, publishedVersion: version, publishedVersionId: version?.id ?? null,
    visibility: 'project', sensitivityTier: 'normal', taskId: null, createdBy: ME, deletedAt: null,
    createdAt: T0, sourceRef: 'fixture:spring-menu', visibilityReason: 'Project readers', policyChainTrace: [],
  })
})

export const readDocuments = (path: string) => {
  const { pathname, searchParams } = new URL(path, location.origin)
  if (path === '/api/v1/knowledge/storage-usage?scopeType=organization') {
    return { usedBytes: '1000', limitBytes: null }
  }
  if (pathname === '/api/v1/knowledge/spaces') {
    return searchParams.get('projectId') === PROJECT ? [documents] : []
  }
  const space = `/api/v1/knowledge/spaces/${SPACE}`
  if (path === space) return documents
  if (path === `${space}/page-summaries`) return summaries
  if (pathname === `${space}/document-triggers`) {
    return { projectId: PROJECT, viewerCanCreateTriggers: false, reviews: [] }
  }
  return undefined
}
