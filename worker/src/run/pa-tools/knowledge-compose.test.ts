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
import { runKbDocumentComposeTool } from './knowledge-compose.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'

const agentSpace = (ownerAgentId: string | null): KnowledgeSpaceRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: ownerAgentId ?? 'user-1',
  deletedAt: null,
  description: null,
  id: 'space-1',
  memberAgentIds: [],
  memberUserIds: [],
  metadata: null,
  name: ownerAgentId ? 'Writer — Documents' : 'My Docs',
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

const createdPage = (): KnowledgePageRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: 'agent-1',
  deletedAt: null,
  documentRole: 'knowledge',
  id: 'page-1',
  kind: 'file',
  labels: [],
  latestVersion: {
    attachmentId: 'attachment-1',
    authorId: 'agent-1',
    authorType: 'agent',
    basisScopes: [],
    body: null,
    bodyRef: null,
    changeComment: null,
    createdAt: '2026-08-31T00:00:00.000Z',
    id: 'version-1',
    disclosureSources: [],
    pageId: 'page-1',
    origin: 'user_authored',
    sourceContentHash: null,
    trust: 'unverified_import',
    versionNumber: 1,
  },
  metadata: null,
  organizationId: 'org-1',
  parentPageId: null,
  position: 0,
  privateToAgentId: null,
  projectId: 'project-1',
  publishedVersion: null,
  publishedVersionId: null,
  revision: 0,
  sensitivityTier: 'normal',
  spaceId: 'space-1',
  status: 'draft',
  summary: null,
  taskId: null,
  teamId: null,
  threadId: null,
  title: 'notes.md',
  userId: null,
  visibility: 'private',
  updatedAt: '2026-08-31T00:00:00.000Z',
})

const makeHarness = (
  space: KnowledgeSpaceRecord,
  task: { id: string } | null = { id: 'task-1' },
) => {
  const consumedSources = createConsumedSourceSink()
  const publishCalls: unknown[] = []
  const createCalls: unknown[] = []
  const storeCalls: unknown[] = []
  const provider = {
    createPage: async (input: unknown) => {
      createCalls.push(input)
      return createdPage()
    },
    getSpace: async () => space,
    publishPage: async (input: unknown) => {
      publishCalls.push(input)
      return createdPage()
    },
  } as unknown as KnowledgeProvider
  const files = {
    store: async (input: unknown) => {
      storeCalls.push(input)
      return { attachment: { id: 'attachment-1' }, bytesWritten: 5 }
    },
  } as unknown as FileService
  const context = {
    actorContext: {
      actor: space.ownerAgentId
        ? { actorId: 'agent-1', actorType: 'agent', roles: [] }
        : { actorId: 'user-1', actorType: 'user', roles: [] },
      actionContext: {},
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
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
        findMany: async (args?: { where?: { teamId?: string; AND?: unknown } }) => (
          args?.where?.teamId !== undefined && !args.where.AND ? [{ id: 'agent-1' }] : []
        ),
        findFirst: async () => ({
          bindings: [],
          knowledgeSpaceMemberships: [],
          parentAgentId: null,
        }),
      },
      // A person composing is resolved through the live entitlement seam: an
      // unbound local organisation with an active membership row.
      channelMember: { findMany: async () => [] },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      user: { findUnique: async () => ({ uoaSub: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      organizationMember: { findFirst: async () => ({ id: 'member-1', role: 'member' }) },
      projectMember: { findMany: async () => [] },
      knowledgeSpace: { findMany: async () => [] },
      task: { findFirst: async () => task },
      guestSetup: { count: async () => 0 },
      teamMember: { findMany: async () => [] },
    },
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumedSources, context, createCalls, files, provider, publishCalls, storeCalls }
}

const compose = async (
  harness: ReturnType<typeof makeHarness>,
  input: Partial<{ taskId: string }> = {},
) => {
  if (harness.context.actorContext.actor.actorType === 'user') {
    harness.context.actorContext = await prepareLocalFixtureActor(harness.context.prisma, harness.context.actorContext)
  }
  return runKbDocumentComposeTool(
    harness.context,
    { markdown: 'Hello', spaceId: 'space-1', title: 'Notes', ...input },
    { files: harness.files, provider: harness.provider },
  )
}

test('compose auto-publishes an agent-owned document when nothing was consumed', async () => {
  const harness = makeHarness(agentSpace('agent-1'))

  const result = await compose(harness)

  assert.match(result.outputPreview, /\[Notes\.md\]\(\/knowledge-base\/spaces\/space-1\?pageId=page-1\)/)
  assert.match(result.outputPreview, /versionId=version-1/)
  assert.doesNotMatch(result.outputPreview, /link=/)
  assert.equal(harness.createCalls.length, 1)
  assert.equal(harness.publishCalls.length, 1)
  assert.deepEqual(result.knowledgeDiscovery, { kind: 'write' })
  assert.match(result.outputPreview, /published in that private space/)
})

test('compose after a wider-audience read retains that basis on the saved version', async () => {
  const harness = makeHarness(agentSpace('agent-1'))
  harness.consumedSources.add({ scopeId: 'project-foreign', scopeType: 'project' })

  const result = await compose(harness)

  // The document is saved, but its version carries the foreign project in its
  // own basis, so a reader of the private home who cannot read that project
  // never sees it (docs/standards/disclosure-boundaries.md, "Document versions
  // retain their source boundary").
  assert.equal(harness.storeCalls.length, 1)
  assert.equal(harness.createCalls.length, 1)
  const [created] = harness.createCalls as Array<{ basisScopes: unknown[] }>
  assert.deepEqual(created?.basisScopes, [
    { scopeId: 'project-foreign', scopeType: 'project' },
  ])
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /published in that private space/)
})

test('compose rejects a ticket outside its destination project before storing an attachment', async () => {
  const harness = makeHarness(agentSpace('agent-1'), null)

  await assert.rejects(
    () => compose(harness, { taskId: 'foreign-task' }),
    /Ticket not found in this knowledge space project/,
  )
  assert.equal(harness.storeCalls.length, 0)
  assert.equal(harness.createCalls.length, 0)
  assert.equal(harness.publishCalls.length, 0)
})

test('compose auto-publishes an agent document after an organization-visibility read', async () => {
  const harness = makeHarness(agentSpace('agent-1'))
  harness.consumedSources.add({ scopeId: 'org-1', scopeType: 'organization' })

  const result = await compose(harness)

  assert.equal(harness.createCalls.length, 1)
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /published in that private space/)
})

test('ordinary private spaces retain their existing auto-publish result', async () => {
  const harness = makeHarness(agentSpace(null))
  harness.consumedSources.add({ scopeId: 'project-foreign', scopeType: 'project' })

  const result = await compose(harness)

  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /It is published in that private space\.$/)
})

test('an unavailable publication result does not prove the saved version is unpublished', async () => {
  const harness = makeHarness(agentSpace('agent-1'))
  harness.provider.publishPage = async () => null
  const result = await compose(harness)
  assert.match(result.outputPreview, /publication could not be confirmed/i)
  assert.doesNotMatch(result.outputPreview, /not published|is published|remains a draft/i)
})
