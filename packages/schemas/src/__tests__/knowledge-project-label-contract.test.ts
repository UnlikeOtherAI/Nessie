import assert from 'node:assert/strict'
import test from 'node:test'

import {
  KnowledgeAccessSummarySchema,
  KnowledgeBodyDisclosureReviewSchema,
  KnowledgeRootSchema,
} from '../index.js'

test('knowledge project labels may be unavailable without fabricating a stored name', () => {
  const rootSpace = {
    spaceId: '00000000-0000-4000-8000-000000000001',
    name: 'Project Documents',
    canWrite: true,
    canManageAccess: false,
    visibility: 'project',
    writeRestricted: false,
    ownerAgentId: null,
    projectId: '00000000-0000-4000-8000-000000000002',
    projectName: null,
    updatedAt: '2026-10-16T00:00:00.000Z',
  }
  assert.equal(KnowledgeRootSchema.parse({
    myDocuments: rootSpace,
    projects: [{ ...rootSpace, projectId: rootSpace.projectId, space: rootSpace }],
    agentHomes: [],
    agentHomesTruncated: false,
    shared: [],
    sharedTruncated: false,
    sharedWithMeCount: 0,
  }).projects[0]?.projectName, null)
  assert.equal(KnowledgeAccessSummarySchema.parse({
    mode: 'project', projectId: rootSpace.projectId, projectName: null, memberCount: 0,
  }).mode, 'project')
  assert.equal(KnowledgeBodyDisclosureReviewSchema.parse({
    pageId: '00000000-0000-4000-8000-000000000003',
    versionId: '00000000-0000-4000-8000-000000000004',
    versionNumber: 1,
    projectId: rootSpace.projectId,
    projectName: null,
    body: 'Reviewed body',
    contentHash: 'a'.repeat(64),
    basisHash: 'b'.repeat(64),
    grantId: null,
  }).projectName, null)
})
