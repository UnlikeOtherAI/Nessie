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
import {
  createOriginalAuthorityFixture,
  installOriginalAuthorityEnvironment,
} from '../original-authority.test-support.js'
import { runKbDocumentComposeTool } from './knowledge-compose.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const PROJECT_ID = '00000000-0000-4000-8000-000000000002'
const TEAM_ID = '00000000-0000-4000-8000-000000000003'
const USER_ID = '00000000-0000-4000-8000-000000000004'
const AGENT_ID = '00000000-0000-4000-8000-000000000005'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000006'

installOriginalAuthorityEnvironment()

const agentSpace = (ownerAgentId: string | null): KnowledgeSpaceRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: ownerAgentId ?? USER_ID,
  deletedAt: null,
  description: null,
  id: '00000000-0000-4000-8000-000000000007',
  memberAgentIds: [],
  memberUserIds: [],
  metadata: null,
  name: ownerAgentId ? 'Writer — Documents' : 'My Docs',
  organizationId: ORGANIZATION_ID,
  ownerAgentId,
  privateToAgentId: null,
  projectId: PROJECT_ID,
  sensitivityTier: 'normal',
  teamId: TEAM_ID,
  threadId: null,
  updatedAt: '2026-08-31T00:00:00.000Z',
  userId: ownerAgentId ? null : USER_ID,
  visibility: 'private',
  writeRestricted: false,
})

const createdPage = (): KnowledgePageRecord => ({
  channelId: null,
  createdAt: '2026-08-31T00:00:00.000Z',
  createdBy: 'agent-1',
  deletedAt: null,
  documentRole: 'knowledge',
  id: '00000000-0000-4000-8000-000000000008',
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
  organizationId: ORGANIZATION_ID,
  parentPageId: null,
  position: 0,
  privateToAgentId: null,
  projectId: PROJECT_ID,
  publishedVersion: null,
  publishedVersionId: null,
  revision: 0,
  sensitivityTier: 'normal',
  spaceId: '00000000-0000-4000-8000-000000000007',
  status: 'draft',
  summary: null,
  taskId: null,
  teamId: TEAM_ID,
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
        ? { actorId: AGENT_ID, actorType: 'agent', roles: [] }
        : { actorId: USER_ID, actorType: 'user', roles: [] },
      actionContext: {},
      tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    },
    agentId: AGENT_ID,
    agentKind: 'shared',
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID as never, teamId: TEAM_ID },
    consumedSources,
    prisma: {
      agent: {
        findMany: async () => [],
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
      organizationMember: { findFirst: async () => ({ id: 'member-1', role: 'member' }) },
      projectMember: { findMany: async () => [] },
      task: { findFirst: async () => task },
      teamMember: { findMany: async () => [] },
    },
    run: { id: '00000000-0000-4000-8000-000000000009', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumedSources, context, createCalls, files, provider, publishCalls, storeCalls }
}

const withComposeAuthority = async <T>(
  harness: ReturnType<typeof makeHarness>,
  body: () => Promise<T>,
): Promise<T> => {
  const actor = harness.context.actorContext.actor
  const authority = await createOriginalAuthorityFixture({
    localOrganizationRole: 'member',
    organizationId: ORGANIZATION_ID,
    principalId: actor.actorType === 'user' ? USER_ID : AGENT_ID,
    principalKind: actor.actorType,
    teamId: TEAM_ID,
  })
  return authority.run(body)
}

const compose = (
  harness: ReturnType<typeof makeHarness>,
  input: Partial<{ taskId: string }> = {},
) =>
  runKbDocumentComposeTool(
    harness.context,
    { markdown: 'Hello', spaceId: '00000000-0000-4000-8000-000000000007', title: 'Notes', ...input },
    { files: harness.files, provider: harness.provider },
  )

test('compose auto-publishes an agent-owned document when nothing was consumed', async () => {
  const harness = makeHarness(agentSpace(AGENT_ID))

  const result = await withComposeAuthority(harness, () => compose(harness))

  assert.equal(harness.createCalls.length, 1)
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /published in that private space/)
})

test('compose after a wider-audience read retains that basis on the saved version', async () => {
  const harness = makeHarness(agentSpace(AGENT_ID))
  harness.consumedSources.add({ scopeId: 'project-foreign', scopeType: 'project' })

  const result = await withComposeAuthority(harness, () => compose(harness))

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
  const harness = makeHarness(agentSpace(AGENT_ID), null)

  await assert.rejects(
    () => withComposeAuthority(harness, () => compose(harness, { taskId: 'foreign-task' })),
    /Ticket not found in this knowledge space project/,
  )
  assert.equal(harness.storeCalls.length, 0)
  assert.equal(harness.createCalls.length, 0)
  assert.equal(harness.publishCalls.length, 0)
})

test('compose auto-publishes an agent document after an organization-visibility read', async () => {
  const harness = makeHarness(agentSpace(AGENT_ID))
  harness.consumedSources.add({ scopeId: 'org-1', scopeType: 'organization' })

  const result = await withComposeAuthority(harness, () => compose(harness))

  assert.equal(harness.createCalls.length, 1)
  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /published in that private space/)
})

test('ordinary private spaces retain their existing auto-publish result', async () => {
  const harness = makeHarness(agentSpace(null))
  harness.consumedSources.add({ scopeId: 'project-foreign', scopeType: 'project' })

  const result = await withComposeAuthority(harness, () => compose(harness))

  assert.equal(harness.publishCalls.length, 1)
  assert.match(result.outputPreview, /It is published in that private space\.$/)
})
