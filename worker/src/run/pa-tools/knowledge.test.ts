import assert from 'node:assert/strict'
import test from 'node:test'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { computeReplyBasis, createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { mergeCurrentWorkerVersionDisclosure } from './knowledge-provider.js'
import {
  clampKbSearchLimit,
  runKbListTool,
  runKbPageReadTool,
  runKbSearchTool,
} from './knowledge.js'
import {
  installOriginalAuthorityEnvironment, runWithOriginalWorkerClaim,
} from '../original-authority.test-support.js'

const now = new Date('2026-01-01T00:00:00Z')
const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const AGENT_ID = '44444444-4444-4444-8444-444444444444'
const CHILD_AGENT_ID = '55555555-5555-4555-8555-555555555555'
const UNRELATED_AGENT_ID = '66666666-6666-4666-8666-666666666666'
const OTHER_AGENT_ID = '77777777-7777-4777-8777-777777777777'

installOriginalAuthorityEnvironment((operation) => {
  if (operation === 'auth_get_local_directory_profile') return { name: 'Fixture Team' }
  return undefined
})

const withOriginalAuthority = <T>(context: BuiltinToolRuntimeContext, body: () => Promise<T>) =>
  runWithOriginalWorkerClaim(context, body)

type PageFixtureOverrides = Partial<{
  id: string
  spaceId: string
  title: string
  sensitivityTier: 'normal' | 'sensitive' | 'restricted'
  privateToAgentId: string | null
  attachmentId: string | null
  body: string | null
  publishedVersionId: string | null
  taskId: string | null
}>

const buildPageRow = (overrides: PageFixtureOverrides = {}) => ({
  id: overrides.id ?? 'page-1',
  spaceId: overrides.spaceId ?? 'space-1',
  title: overrides.title ?? 'Runbook',
  summary: null,
  metadata: null,
  kind: 'document',
  parentPageId: null,
  position: 0,
  status: 'published',
  taskId: overrides.taskId ?? null,
  labels: [],
  versions: [
    {
      id: 'version-1',
      pageId: overrides.id ?? 'page-1',
      versionNumber: 1,
      body: overrides.body === undefined ? '<p>Hello world</p>' : overrides.body,
      bodyRef: null,
      attachmentId: overrides.attachmentId ?? null,
      authorType: 'user',
      authorId: USER_ID,
      changeComment: null,
      createdAt: now,
      basisScopes: [],
      disclosureSources: [],
    },
  ],
  publishedVersion: null,
  publishedVersionId: overrides.publishedVersionId ?? null,
  organizationId: ORGANIZATION_ID,
  projectId: 'project-1',
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'organization',
  sensitivityTier: overrides.sensitivityTier ?? 'normal',
  privateToAgentId: overrides.privateToAgentId ?? null,
  createdBy: USER_ID,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type SpaceFixtureOverrides = Partial<{
  id: string
  userId: string | null
  visibility: 'private' | 'channel' | 'team' | 'project' | 'organization'
  teamId: string | null
  sensitivityTier: 'normal' | 'sensitive' | 'restricted'
  ownerAgentId: string | null
}>

const buildSpaceRow = (overrides: SpaceFixtureOverrides = {}) => ({
  id: overrides.id ?? 'space-1',
  name: 'Engineering',
  description: null,
  metadata: null,
  writeRestricted: false,
  members: [],
  organizationId: ORGANIZATION_ID,
  projectId: 'project-1',
  teamId: overrides.teamId ?? null,
  channelId: null,
  threadId: null,
  userId: overrides.userId ?? null,
  visibility: overrides.visibility ?? 'organization',
  sensitivityTier: overrides.sensitivityTier ?? 'normal',
  privateToAgentId: null,
  ownerAgentId: overrides.ownerAgentId ?? null,
  createdBy: USER_ID,
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type FakePrismaOptions = {
  page?: ReturnType<typeof buildPageRow> | null
  space?: ReturnType<typeof buildSpaceRow> | null
  agents?: Array<{ id: string; organizationId: string; parentAgentId: string | null }>
  agentBindings?: Array<{ channelId: string; channel: { teamId: string; projectId: string } }>
  agentSpaceMemberships?: Array<{ spaceId: string }>
  parentAgentId?: string | null
  attachment?: { filename: string; mime: string; organizationId: string } | null
  onListSpaces?: (args: { where: Record<string, unknown> }) => void
  onQueryRaw?: (query: { sql: string }) => void
}

const buildFakePrisma = (options: FakePrismaOptions = {}) => {
  const agents = options.agents ?? [
    { id: AGENT_ID, organizationId: ORGANIZATION_ID, parentAgentId: null },
  ]
  const prisma = {
    agent: {
      findFirst: async (args: {
        where: { id: string; organizationId: string }
      }) => {
        const agent = agents.find(
          (candidate) => candidate.id === args.where.id && candidate.organizationId === args.where.organizationId,
        )
        if (!agent) return null
        return {
          parentAgentId: agent.parentAgentId,
          bindings: options.agentBindings ?? [],
          knowledgeSpaceMemberships: options.agentSpaceMemberships ?? [],
        }
      },
      findMany: async () => [],
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
    channelMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    projectMember: { findMany: async () => [] },
    knowledgePage: {
      findFirst: async () => options.page ?? null,
      findMany: async () => (options.page ? [options.page] : []),
    },
    knowledgePageVersion: {
      findFirst: async (args: { where: { id: string } }) =>
        options.page?.versions.find((version) => version.id === args.where.id) ?? null,
      findMany: async () => options.page?.versions ?? [],
    },
    attachment: { findUnique: async () => options.attachment ?? null },
    knowledgeSpace: {
      count: async () => (options.space ? 1 : 0),
      findFirst: async () => options.space ?? null,
      findMany: async (args: { where: Record<string, unknown> }) => {
        options.onListSpaces?.(args)
        return options.space ? [options.space] : []
      },
    },
    $queryRaw: async (query: { sql: string }) => {
      options.onQueryRaw?.(query)
      return []
    },
  }
  return prisma as unknown as BuiltinToolRuntimeContext['prisma']
}

const makeContext = (
  prisma: BuiltinToolRuntimeContext['prisma'],
  overrides: Partial<BuiltinToolRuntimeContext> = {},
): BuiltinToolRuntimeContext =>
  ({
    agentId: AGENT_ID,
    agentKind: 'shared',
    actorContext: {
      actor: { actorId: AGENT_ID, actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: ORGANIZATION_ID },
    },
    channel: { id: 'channel-1', organizationId: ORGANIZATION_ID, teamId: TEAM_ID, systemChannelType: null },
    prisma,
    realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    ...overrides,
  }) as unknown as BuiltinToolRuntimeContext

test('clampKbSearchLimit clamps to the 1-8 range and falls back to 5', () => {
  assert.equal(clampKbSearchLimit(undefined), 5)
  assert.equal(clampKbSearchLimit('not-a-number'), 5)
  assert.equal(clampKbSearchLimit(0), 1)
  assert.equal(clampKbSearchLimit(-3), 1)
  assert.equal(clampKbSearchLimit(3), 3)
  assert.equal(clampKbSearchLimit(20), 8)
  assert.equal(clampKbSearchLimit(8), 8)
})

test('kb_search degrades to lexical-only search when no modelClient is present', async () => {
  const prisma = buildFakePrisma()
  const context = makeContext(prisma) // no modelClient set

  const result = await withOriginalAuthority(context, () =>
    runKbSearchTool(context, { query: 'deployment runbook', limit: 20 }))

  assert.equal(result.toolName, 'kb_search')
  assert.match(result.outputPreview, /No knowledge-base pages matched/)
})

test('kb_search degrades to lexical-only search when embed() throws', async () => {
  const prisma = buildFakePrisma()
  const failingModelClient = {
    embed: async () => {
      throw new Error('embedding provider unavailable')
    },
  }
  const context = makeContext(prisma, {
    modelClient: failingModelClient as unknown as BuiltinToolRuntimeContext['modelClient'],
  })

  const result = await withOriginalAuthority(context, () =>
    runKbSearchTool(context, { query: 'deployment runbook' }))

  assert.equal(result.toolName, 'kb_search')
  assert.match(result.outputPreview, /No knowledge-base pages matched/)
})

test('kb_page_read denies an agent viewer when the page itself is restricted', async () => {
  const page = buildPageRow({ sensitivityTier: 'restricted' })
  const space = buildSpaceRow({ visibility: 'organization' })
  // Space is org-visibility and the agent is org-bound, so the space itself is
  // readable — the denial must come from the page's own restricted tier.
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbPageReadTool(context, { pageId: 'page-1' }))

  assert.equal(result.toolName, 'kb_page_read')
  assert.equal(result.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_page_read denies an agent viewer when the page is privately scoped to a different agent', async () => {
  const page = buildPageRow({ privateToAgentId: OTHER_AGENT_ID })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbPageReadTool(context, { pageId: 'page-1' }))

  assert.equal(result.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_page_read returns the page body when the agent is allowed to read it', async () => {
  const page = buildPageRow({ body: '<p>Restart the service, then check logs.</p>' })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbPageReadTool(context, { pageId: 'page-1' }))

  assert.match(result.outputPreview, /Title: Runbook/)
  assert.match(result.outputPreview, /link=\/knowledge-base\/spaces\/space-1\?pageId=page-1/)
  assert.match(result.outputPreview, /Restart the service, then check logs\./)
  assert.match(result.outputPreview, /versionId=version-1 versionNumber=1/)
})

test('kb_page_read pins an exact version and continues by character offset', async () => {
  const page = buildPageRow({ body: '<p>new revision</p>', publishedVersionId: 'version-2' })
  page.versions = [
    {
      ...page.versions[0]!,
      body: '<p>older stable text</p>',
      id: 'version-1',
      versionNumber: 1,
    },
    {
      ...page.versions[0]!,
      body: '<p>new revision</p>',
      id: 'version-2',
      versionNumber: 2,
    },
  ]
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)
  const result = await withOriginalAuthority(context, () => runKbPageReadTool(context, {
    limit: 6, offset: 6, pageId: 'page-1', versionId: 'version-1',
  }))

  assert.match(result.outputPreview, /versionId=version-1 versionNumber=1/)
  assert.match(result.outputPreview, /characters=6-12 of 17 nextOffset=12/)
  assert.match(result.outputPreview, /stable/)
  assert.doesNotMatch(result.outputPreview, /new revision/)
})

test('kb_page_read explains when a stored file has no readable extraction', async () => {
  const page = buildPageRow({ attachmentId: 'attachment-pdf', body: null })
  const prisma = buildFakePrisma({
    attachment: { filename: 'brief.pdf', mime: 'application/pdf', organizationId: ORGANIZATION_ID },
    page,
    space: buildSpaceRow({ visibility: 'organization' }),
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)
  const result = await withOriginalAuthority(context, () => runKbPageReadTool(context, { pageId: 'page-1' }))

  assert.match(result.outputPreview, /No extracted text is available for brief\.pdf/)
  assert.match(result.outputPreview, /file-specific tool|text-readable version/)
})

test('kb_page_read lets a subtask child read its parent agent\'s space only', async () => {
  const page = buildPageRow({ body: '<p>Parent-owned working notes.</p>' })
  const space = buildSpaceRow({ visibility: 'private', ownerAgentId: AGENT_ID })
  const agents = [
    { id: CHILD_AGENT_ID, organizationId: ORGANIZATION_ID, parentAgentId: AGENT_ID },
    { id: UNRELATED_AGENT_ID, organizationId: ORGANIZATION_ID, parentAgentId: null },
    // The same child id in another organization proves the fake honours the
    // organization predicate as well as the id predicate.
    { id: CHILD_AGENT_ID, organizationId: 'org-other', parentAgentId: null },
  ]
  const prisma = buildFakePrisma({ agents, page, space })
  const childContext = makeContext(prisma, {
    agentId: CHILD_AGENT_ID,
    actorContext: {
      actor: { actorId: CHILD_AGENT_ID, actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: ORGANIZATION_ID },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })
  const unrelatedContext = makeContext(prisma, {
    agentId: UNRELATED_AGENT_ID,
    actorContext: {
      actor: { actorId: UNRELATED_AGENT_ID, actorType: 'agent', roles: [] },
      actionContext: {},
      tenant: { organizationId: ORGANIZATION_ID },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })

  const childResult = await withOriginalAuthority(childContext, () =>
    runKbPageReadTool(childContext, { pageId: 'page-1' }))
  const unrelatedResult = await withOriginalAuthority(unrelatedContext, () =>
    runKbPageReadTool(unrelatedContext, { pageId: 'page-1' }))

  assert.match(childResult.outputPreview, /Parent-owned working notes\./)
  assert.equal(unrelatedResult.outputPreview, 'You do not have access to this knowledge page.')
})

test('kb_search passes taskId through to the hybrid search as a chunk filter', async () => {
  const queries: Array<{ sql: string }> = []
  const prisma = buildFakePrisma({ onQueryRaw: (query) => queries.push(query) })
  const context = makeContext(prisma)

  await withOriginalAuthority(context, () =>
    runKbSearchTool(context, { query: 'deployment runbook', taskId: 'task-1' }))

  assert.match(queries[0]?.sql ?? '', /AND c\.task_id = /)
})

test('kb_search omits the taskId filter when not supplied', async () => {
  const queries: Array<{ sql: string }> = []
  const prisma = buildFakePrisma({ onQueryRaw: (query) => queries.push(query) })
  const context = makeContext(prisma)

  await withOriginalAuthority(context, () => runKbSearchTool(context, { query: 'deployment runbook' }))

  assert.doesNotMatch(queries[0]?.sql ?? '', /c\.task_id/)
})

test('kb_list lists a ticket\'s accessible documents when taskId is supplied', async () => {
  const page = buildPageRow({ id: 'page-1', spaceId: 'space-1', title: 'Design notes', taskId: 'task-1' })
  const space = buildSpaceRow({ visibility: 'organization' })
  const prisma = buildFakePrisma({
    page,
    space,
    agentBindings: [{ channelId: 'channel-1', channel: { teamId: TEAM_ID, projectId: 'project-1' } }],
  })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbListTool(context, { taskId: 'task-1' }))

  assert.equal(result.toolName, 'kb_list')
  assert.match(result.outputPreview, /Design notes/)
  assert.match(result.outputPreview, /link=\/knowledge-base\/spaces\/space-1\?pageId=page-1/)
})

test('kb_list hides ticket documents whose space the agent cannot read', async () => {
  const page = buildPageRow({ id: 'page-1', spaceId: 'space-1', taskId: 'task-1' })
  const space = buildSpaceRow({ visibility: 'team', teamId: 'team-x' })
  const prisma = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbListTool(context, { taskId: 'task-1' }))

  assert.equal(result.outputPreview, 'No accessible documents are filed under this ticket.')
})

test('kb_list denies access to a space the agent cannot read', async () => {
  const space = buildSpaceRow({ visibility: 'team', teamId: 'team-x' })
  // Agent has no bindings at all, so it is not org-bound and not a member of
  // team-x — team-visibility space must be denied.
  const prisma = buildFakePrisma({ space })
  const context = makeContext(prisma)

  const result = await withOriginalAuthority(context, () => runKbListTool(context, { spaceId: 'space-1' }))

  assert.equal(result.toolName, 'kb_list')
  assert.equal(result.outputPreview, 'You do not have access to this knowledge space.')
})

test('a bare kb_list catalogue leaves a following shared-channel reply unrestricted', async () => {
  const consumedSources = createConsumedSourceSink()
  const space = buildSpaceRow({ userId: USER_ID, visibility: 'private' })
  const prisma = buildFakePrisma({ space })
  const context = makeContext(prisma, {
    actorContext: {
      actor: { actorId: USER_ID, actorType: 'user', roles: [] },
      actionContext: {},
      tenant: { organizationId: ORGANIZATION_ID },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
    consumedSources,
  })

  const result = await withOriginalAuthority(context, () => runKbListTool(context, {}))

  assert.match(result.outputPreview, /Engineering/)
  assert.deepEqual(consumedSources.list(), [])
  assert.deepEqual(computeReplyBasis(consumedSources.list(), {
    channelId: 'channel-1',
    organizationId: ORGANIZATION_ID,
    projectId: 'project-1',
    teamId: TEAM_ID,
  }, [AGENT_ID]), [])
})

test('a delegated bare kb_list catalogue includes the acting user\'s My Docs', async () => {
  const listCalls: Array<{ where: Record<string, unknown> }> = []
  const prisma = buildFakePrisma({
    onListSpaces: (args) => listCalls.push(args),
    space: buildSpaceRow({ userId: USER_ID, visibility: 'private' }),
  })
  const context = makeContext(prisma, {
    actorContext: {
      actor: { actorId: AGENT_ID, actorType: 'agent', roles: [] },
      actionContext: { effectiveUserId: USER_ID },
      tenant: { organizationId: ORGANIZATION_ID },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })

  const result = await withOriginalAuthority(context, () => runKbListTool(context, {}))

  assert.match(result.outputPreview, /Engineering/)
  const filters = listCalls[0]?.where?.AND
  assert.ok(Array.isArray(filters))
  assert.equal(filters.length, 1)
})

test('a worker version mutation sees sources read after its provider was constructed', () => {
  const consumedSources = createConsumedSourceSink()
  const context = { consumedSources } as Pick<BuiltinToolRuntimeContext, 'consumedSources'>

  // Provider construction is intentionally before the page read in several
  // tools. The source acquired by that later read must still reach the version.
  consumedSources.add({ scopeId: 'private-channel', scopeType: 'channel' })
  consumedSources.addPrivateConversationSource({
    sourceAuthorUserId: 'source-user',
    sourceChannelId: 'private-channel',
  })

  assert.deepEqual(mergeCurrentWorkerVersionDisclosure(context, {}), {
    basisScopes: [{ scopeId: 'private-channel', scopeType: 'channel' }],
    disclosureSources: [{
      sourceAuthorUserId: 'source-user',
      sourceChannelId: 'private-channel',
    }],
  })
})
