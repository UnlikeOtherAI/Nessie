import { KnowledgeSpaceResponseSchema, type KnowledgeSpaceResponse } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'

const organizationId = '00000000-0000-4000-8000-000000000001'
export const projectId = '00000000-0000-4000-8000-000000000002'
export const spaceId = '00000000-0000-4000-8000-000000000003'
export const pageId = '00000000-0000-4000-8000-000000000004'

export const space: KnowledgeSpaceResponse = KnowledgeSpaceResponseSchema.parse({
  canManageAccess: false,
  canWrite: true,
  createdAt: '2026-09-01T12:00:00.000Z',
  createdBy: '00000000-0000-4000-8000-000000000005',
  deletedAt: null,
  description: null,
  id: spaceId,
  memberAgentIds: [],
  memberUserIds: [],
  metadata: null,
  name: 'Project documents',
  organizationId,
  ownerAgentId: null,
  policyChainTrace: ['decision:ALLOWED'],
  projectId,
  sensitivityTier: 'normal',
  sourceRef: `kb://first-party/spaces/${spaceId}`,
  updatedAt: '2026-09-01T12:00:00.000Z',
  visibility: 'private',
  visibilityReason: 'private visibility',
  writeRestricted: false,
})

export const page: KnowledgePageRecord = {
  organizationId,
  projectId,
  visibility: 'private',
  sensitivityTier: 'normal',
  taskId: null,
  revision: 0,
  createdBy: '00000000-0000-4000-8000-000000000005',
  deletedAt: null,
  childPageIds: [],
  createdAt: '2026-09-01T12:00:00.000Z',
  id: pageId,
  kind: 'document',
  labels: [],
  latestVersion: null,
  metadata: null,
  parentPageId: null,
  policyChainTrace: ['decision:ALLOWED'],
  position: 0,
  publishedVersion: null,
  publishedVersionId: null,
  sourceRef: `kb://first-party/pages/${pageId}`,
  spaceId,
  status: 'draft',
  summary: null,
  title: 'Linked document',
  updatedAt: '2026-09-01T12:00:00.000Z',
  visibilityReason: 'space visibility',
}

