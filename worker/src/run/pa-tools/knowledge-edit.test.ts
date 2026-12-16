import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  KnowledgePageRecord,
  KnowledgeProvider,
  KnowledgeSpaceRecord,
} from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { runKbDocumentEditTool } from './knowledge-edit.js'

const space = (ownerAgentId: string | null): KnowledgeSpaceRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: ownerAgentId ?? 'user-1',
  deletedAt: null,
  description: null,
  id: 'space-1',
  memberAgentIds: [],
  memberUserIds: [],
  metadata: null,
  name: 'Documents',
  organizationId: 'org-1',
  ownerAgentId,
  privateToAgentId: null,
  projectId: 'project-1',
  sensitivityTier: 'normal',
  teamId: null,
  threadId: null,
  updatedAt: '2026-08-31T00:00:00.000Z',
  userId: ownerAgentId ? null : 'user-1',
  visibility: 'private',
  writeRestricted: false,
})

const page = (status: 'draft' | 'published'): KnowledgePageRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: 'agent-1',
  deletedAt: null,
  documentRole: 'knowledge',
  id: 'page-1',
  kind: 'file',
  labels: [],
  latestVersion: null,
  metadata: null,
  organizationId: 'org-1',
  parentPageId: null,
  position: 0,
  privateToAgentId: null,
  projectId: 'project-1',
  publishedVersion: null,
  publishedVersionId: status === 'published' ? 'version-1' : null,
  revision: 0,
  sensitivityTier: 'normal',
  spaceId: 'space-1',
  status,
  summary: null,
  taskId: null,
  teamId: null,
  threadId: null,
  title: 'notes.md',
  updatedAt: '2026-08-31T00:00:00.000Z',
  userId: null,
  visibility: 'private',
})

const makeHarness = (
  targetSpace: KnowledgeSpaceRecord,
  targetPage: KnowledgePageRecord,
) => {
  const consumedSources = createConsumedSourceSink()
  type PublishInput = Parameters<KnowledgeProvider['publishPage']>[0]
  type VersionInput = Parameters<KnowledgeProvider['addFileVersion']>[0]
  const publishCalls: PublishInput[] = []
  const versionCalls: VersionInput[] = []
  const storeCalls: unknown[] = []
  const provider = {
    addFileVersion: async (input: VersionInput) => {
      versionCalls.push(input)
      return { versionNumber: 2, id: 'version-2' }
    },
    getPage: async () => targetPage,
    getSpace: async () => targetSpace,
    publishPage: async (input: PublishInput) => {
      publishCalls.push(input)
      return targetPage
    },
  } as unknown as KnowledgeProvider
  const files = {
    store: async (input: unknown) => {
      storeCalls.push(input)
      return { attachment: { id: 'attachment-2' }, bytesWritten: 5 }
    },
  } as unknown as FileService
  const context = {
    actorContext: {
      actor: { actorId: 'agent-1', actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: 'org-1' },
    },
    agentId: 'agent-1',
    agentKind: 'shared',
    channel: { id: 'channel-1', organizationId: 'org-1' as never, owningTeamId: 'team-1' },
    consumedSources,
    prisma: {
      // The run's team: its one project and the test agent's home.
      project: { findMany: async () => [{ id: 'project-1' }] },
      agent: {
        findUnique: async () => ({ visibility: 'shared' }),
        findMany: async () => [{ id: 'agent-1' }],
        findFirst: async () => ({
          bindings: [],
          knowledgeSpaceMemberships: [],
          parentAgentId: null,
        }),
      },
      // Every retained version of the page is checked against the viewer's
      // disclosure before an edit; these fixtures carry no restricted version.
      knowledgePage: { findFirst: async () => ({ id: targetPage.id }) },
      knowledgePageVersion: { findMany: async () => [{
        id: 'version-1', pageId: targetPage.id, versionNumber: 1, body: 'old text',
        bodyRef: null, attachmentId: 'attachment-1', sourceContentHash: null,
        trust: 'trusted', origin: 'user', authorType: 'agent', authorId: 'agent-1',
        changeComment: null, createdAt: new Date('2026-08-31T00:00:00.000Z'),
        basisScopes: [], disclosureSources: [],
      }] },
    },
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumedSources, context, files, provider, publishCalls, storeCalls, versionCalls }
}

const edit = (harness: ReturnType<typeof makeHarness>) =>
  runKbDocumentEditTool(
    harness.context,
    { edits: [{ find: 'old', replace: 'new' }], pageId: 'page-1', baseVersionId: 'version-1' },
    {
      files: harness.files,
      provider: harness.provider,
      readDocument: async () => ({
        versionId: 'version-1',
        attachmentId: 'attachment-1',
        content: 'old text',
        parentPageId: null,
        spaceId: 'space-1',
        title: 'notes.md',
      }),
    },
  )

test('editing a published agent document republishes only audience-covered content', async () => {
  const harness = makeHarness(space('agent-1'), page('published'))

  const result = await edit(harness)

  assert.deepEqual(harness.publishCalls.map(call => call.expectedVersionId), ['version-2'])
  assert.deepEqual(harness.versionCalls.map(call => call.expectedLatestVersionId), ['version-1'])
  assert.match(result.outputPreview, /versionId=version-2/)
  assert.deepEqual(harness.consumedSources.list(), [
    { scopeId: 'agent-1', scopeType: 'agent' },
  ])
  assert.match(result.outputPreview, /new version is published/)
  assert.ok(result.outputPreview.includes('[notes.md](/knowledge-base/spaces/space-1?pageId=page-1)'))
  assert.doesNotMatch(result.outputPreview, /link=/)
})

test('editing after a wider-audience read retains that basis on the new version', async () => {
  const harness = makeHarness(space('agent-1'), page('published'))
  harness.consumedSources.add({ scopeId: 'project-foreign', scopeType: 'project' })

  const result = await edit(harness)

  // The version is saved, but it carries the foreign project in its own basis,
  // so a reader of the agent home who cannot read that project never sees it
  // (docs/standards/disclosure-boundaries.md, "Document versions retain their
  // source boundary").
  assert.equal(harness.storeCalls.length, 1)
  assert.equal(harness.versionCalls.length, 1)
  const [version] = harness.versionCalls
  assert.deepEqual(version?.basisScopes, [
    { scopeId: 'project-foreign', scopeType: 'project' },
    { scopeId: 'agent-1', scopeType: 'agent' },
  ])
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /new version is published/)
  assert.ok(result.outputPreview.includes('[notes.md](/knowledge-base/spaces/space-1?pageId=page-1)'))
  assert.doesNotMatch(result.outputPreview, /link=/)
})

test('editing a published agent document republishes after an organization-visibility read', async () => {
  const harness = makeHarness(space('agent-1'), page('published'))
  harness.consumedSources.add({ scopeId: 'org-1', scopeType: 'organization' })

  const result = await edit(harness)

  assert.equal(harness.versionCalls.length, 1)
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /new version is published/)
  assert.ok(result.outputPreview.includes('[notes.md](/knowledge-base/spaces/space-1?pageId=page-1)'))
  assert.doesNotMatch(result.outputPreview, /link=/)
})

test('editing an existing draft never flips it to published', async () => {
  const harness = makeHarness(space('agent-1'), page('draft'))

  const result = await edit(harness)

  assert.equal(harness.publishCalls.length, 0)
  assert.match(result.outputPreview, /already a draft/)
})
