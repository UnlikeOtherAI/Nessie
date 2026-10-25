import assert from 'node:assert/strict'
import test from 'node:test'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runKbDraftWriteTool, runKbFileTool, runKbPublishRequestTool } from './knowledge-write.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'

const now = new Date('2026-01-01T00:00:00Z')

type PageFixtureOverrides = Partial<{
  id: string
  kind: 'document' | 'file' | 'folder'
  spaceId: string
  title: string
  status: 'draft' | 'published' | 'archived'
  authorType: 'user' | 'agent'
  authorId: string
  projectId: string
  teamId: string | null
  taskId: string | null
}>

const buildPageRow = (overrides: PageFixtureOverrides = {}) => ({
  id: overrides.id ?? 'page-1',
  spaceId: overrides.spaceId ?? 'space-1',
  title: overrides.title ?? 'Runbook',
  summary: null,
  metadata: null,
  kind: overrides.kind ?? 'document',
  parentPageId: null,
  position: 0,
  status: overrides.status ?? 'published',
  taskId: overrides.taskId ?? null,
  labels: [],
  versions: [
    {
      id: 'version-1',
      pageId: overrides.id ?? 'page-1',
      versionNumber: 1,
      body: '<p>Hello world</p>',
      bodyRef: null,
      attachmentId: null,
      authorType: overrides.authorType ?? 'user',
      authorId: overrides.authorId ?? (overrides.authorType === 'agent' ? 'agent-1' : 'user-1'),
      changeComment: null,
      createdAt: now,
      // The native mapper refuses a version projected without its disclosure
      // relations, so an ordinary unrestricted legacy version carries both as
      // explicit empty arrays.
      basisScopes: [],
      disclosureSources: [],
    },
  ],
  publishedVersion: null,
  publishedVersionId: null,
  organizationId: 'org-1',
  projectId: overrides.projectId ?? 'project-1',
  teamId: overrides.teamId ?? null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'organization',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type SpaceFixtureOverrides = Partial<{
  id: string
  sensitivityTier: 'normal' | 'sensitive' | 'restricted'
  visibility: 'private' | 'channel' | 'team' | 'project' | 'organization'
  ownerAgentId: string | null
}>

const buildSpaceRow = (overrides: SpaceFixtureOverrides = {}) => ({
  id: overrides.id ?? 'space-1',
  name: 'Engineering',
  description: null,
  metadata: null,
  writeRestricted: false,
  members: [],
  organizationId: 'org-1',
  projectId: 'project-1',
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: overrides.visibility ?? 'organization',
  sensitivityTier: overrides.sensitivityTier ?? 'normal',
  privateToAgentId: null,
  ownerAgentId: overrides.ownerAgentId ?? null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type ApprovalRow = { id: string; context: Record<string, unknown> | null }

// The shared approval creator maps the rows it reads and returns, so the
// fake owes it whole ApprovalRequest-shaped rows, not the two-field stubs
// the old inline find-then-create was content with.
const buildApprovalRow = (row: { id: string } & Record<string, unknown>) => ({
  agentAccessCredentialId: null,
  agentId: 'agent-1',
  channelId: 'channel-1',
  context: null,
  continuationToken: 'token-1',
  createdAt: now,
  expiresAt: new Date(now.getTime() + 86_400_000),
  organizationId: 'org-1',
  projectId: 'project-1',
  requesterId: 'agent-1',
  resolution: null,
  resolutionNote: null,
  resolvedAt: null,
  resolverId: null,
  requiredApproverRole: null,
  runId: 'run-1',
  status: 'pending',
  taskId: null,
  teamId: 'team-1',
  toolCallId: null,
  toolName: null,
  updatedAt: now,
  action: 'knowledge.page.publish',
  reason: 'reason',
  ...row,
})

type AgentFixture = {
  id: string
  organizationId: string
  ownerMembershipActive: boolean
  ownerUserId: string | null
  parentAgentId: string | null
  systemManaged: boolean
}

type FakePrismaOptions = {
  page?: ReturnType<typeof buildPageRow> | null
  space?: ReturnType<typeof buildSpaceRow> | null
  agents?: AgentFixture[]
  pendingApprovals?: ApprovalRow[]
  task?: { id: string } | null
  // Extra pages `getPage` can answer for, keyed by id. `kb_file` reads the move
  // target's `kind` before asking for the move, so a fixture that answered the
  // subject page for every id could never exercise that check.
  otherPages?: Array<ReturnType<typeof buildPageRow>>
}

const buildFakePrisma = (options: FakePrismaOptions = {}) => {
  const agents = options.agents ?? [
    {
      id: 'agent-1',
      organizationId: 'org-1',
      ownerMembershipActive: true,
      ownerUserId: 'user-1',
      parentAgentId: null,
      systemManaged: false,
    },
  ]
  const approvalCreateCalls: unknown[] = []
  const cardCreateCalls: Array<Record<string, unknown>> = []
  const createPageCalls: Array<Record<string, unknown>> = []
  const createVersionCalls: Array<Record<string, unknown>> = []
  const updatePageCalls: unknown[] = []
  const movePageCalls: unknown[] = []
  const prisma = {
    // Every worker save announces its version to the document triggers of its
    // page's project; this fake's project has none.
    agentTrigger: { findMany: async () => [] },
    project: {
      findMany: async () => [{ id: 'project-1' }],
      findUnique: async (args: unknown) => {
        assert.deepEqual(args, { where: { id: 'project-1' }, select: { teamId: true, teams: {
          where: { systemManaged: false }, select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1,
        } } })
        return { teamId: 'team-1', teams: [] }
      },
    },
    agent: {
      findUnique: async (args: { where: { id: string } }) => {
        const agent = agents.find((candidate) => candidate.id === args.where.id)
        return agent ? { ...agent, visibility: 'shared' } : null
      },
      findFirst: async (args: {
        where: { id: string; organizationId: string }
      }) => {
        const agent = agents.find(
          (candidate) => candidate.id === args.where.id && candidate.organizationId === args.where.organizationId,
        )
        if (!agent) return null
        return {
          parentAgentId: agent.parentAgentId,
          bindings: [{
            channelId: 'channel-1',
            channel: { teamId: 'team-1', projectId: 'project-1' },
          }],
          knowledgeSpaceMemberships: [],
        }
      },
      findMany: async (args: {
        select: { id?: boolean }
        where: {
          organizationId?: string
          systemManaged?: boolean
          AND?: Array<{
            OR?: Array<{
              ownerMembership?: { deactivatedAt?: null }
              ownerUserId?: string
              parentAgentId?: null
            }>
          }>
          OR?: Array<{
            ownerMembership?: { deactivatedAt?: null }
            ownerUserId?: string
            parentAgentId?: null
          }>
        }
      }) => {
        // The run's team: every agent of the organisation is in it.
        if ((args.where as { teamId?: string }).teamId !== undefined && !args.where.AND && !args.where.OR) {
          return agents
            .filter((agent) => agent.organizationId === args.where.organizationId)
            .map((agent) => ({ id: agent.id }))
        }
        const ownerFilters = [
          ...(args.where.OR ?? []),
          ...(args.where.AND?.flatMap((condition) => condition.OR ?? []) ?? []),
        ].filter(
          (candidate) => candidate.ownerUserId !== undefined,
        )
        return agents
          .filter(
            (agent) =>
              agent.organizationId === args.where.organizationId
              && (args.where.systemManaged === undefined || agent.systemManaged === args.where.systemManaged)
              && ownerFilters.some(
                (filter) =>
                  agent.ownerUserId === filter.ownerUserId
                  && (!filter.ownerMembership || agent.ownerMembershipActive)
                  && (filter.parentAgentId === undefined || agent.parentAgentId === filter.parentAgentId),
              ),
          )
          .map((agent) => ({ ...(args.select.id ? { id: agent.id } : {}) }))
      },
    },
    knowledgePage: {
      findFirst: async (args?: { where?: { id?: string } }) => {
        const other = options.otherPages?.find((candidate) => candidate.id === args?.where?.id)
        return other ?? options.page ?? null
      },
      findMany: async () => (options.page ? [options.page] : []),
      update: async (args: unknown) => {
        updatePageCalls.push(args)
        return options.page
      },
      updateMany: async (args: unknown) => {
        movePageCalls.push(args)
        return { count: 1 }
      },
      aggregate: async (args: unknown) => {
        assert.deepEqual(args, { where: { spaceId: options.space?.id ?? 'space-1',
          parentPageId: null, deletedAt: null }, _max: { position: true } })
        return { _max: { position: 7 } }
      },
      create: async (args: { data: Record<string, unknown> }) => {
        createPageCalls.push(args.data)
        return { id: options.page?.id ?? 'page-new', title: args.data['title'] }
      },
    },
    knowledgePageVersion: {
      findFirst: async () => options.page?.versions[0] ?? null,
      // Filing and publish requests check every retained version against the
      // viewer's disclosure first; these fixtures carry no restricted version.
      findMany: async () => [],
      create: async (args: { data: Record<string, unknown> }) => {
        createVersionCalls.push(args.data)
        return options.page?.versions[0] ?? {
          id: 'version-1',
          pageId: options.page?.id ?? 'page-new',
          versionNumber: 1,
          body: '<p>hi</p>',
          bodyRef: null,
          attachmentId: null,
          authorType: 'agent',
          authorId: 'agent-1',
          changeComment: null,
          createdAt: now,
        }
      },
    },
    knowledgeSpace: {
      findFirst: async (args: { select?: unknown; where: unknown }) => {
        if (!args.select) return options.space ?? null
        assert.deepEqual(args, { where: { id: options.space?.id ?? 'space-1', organizationId: 'org-1' },
          select: { ownerAgent: { select: { teamId: true } },
            project: { select: { channelRoot: true } }, projectId: true } })
        return options.space ? { projectId: options.space.projectId,
          ownerAgent: options.space.ownerAgentId ? { teamId: 'team-1' } : null,
          project: { channelRoot: false } } : null
      },
    },
    // A personal assistant delegated to a person resolves that person's live
    // entitlement: an unbound local organisation with an active membership.
    channelMember: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1', role: 'member' }) },
    teamMember: { findMany: async () => [] },
    projectMember: {
      findMany: async () => [{ projectId: 'project-1' }],
    },
    task: {
      findFirst: async () => options.task === undefined ? { id: 'task-1' } : options.task,
    },
    channel: {
      findFirst: async () => ({ id: 'channel-1', members: [{ id: 'member-1' }], systemChannelType: null, visibility: 'private' }),
    },
    message: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        cardCreateCalls.push(data)
        return { ...data, createdAt: new Date(), id: 'card-1', reactions: [] }
      },
    },
    thread: {
      findFirst: async () => ({ id: 'thread-1' }),
    },
    approvalRequest: {
      findMany: async () => (options.pendingApprovals ?? []).map(buildApprovalRow),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        approvalCreateCalls.push(data)
        return buildApprovalRow({ id: 'approval-new', ...data })
      },
    },
    // The creator emits `approval.created` through the audit chain after the
    // commit; the chain reads the tip and appends.
    auditLog: {
      findFirst: async () => null,
      create: async () => ({}),
    },
    knowledgePageLink: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async () => ({ count: 0 }),
    },
    $queryRaw: async () => [],
    // Wikilink title-resolution (resolveLinksToPage) issues a raw UPDATE on
    // title changes; these fixtures carry no pending links.
    $executeRaw: async () => 0,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      fn(Object.fromEntries(Object.entries(prisma).filter(([key]) => key !== '$transaction'))),
  }
  return {
    prisma: prisma as unknown as BuiltinToolRuntimeContext['prisma'],
    approvalCreateCalls,
    cardCreateCalls,
    createPageCalls,
    createVersionCalls,
    movePageCalls,
    updatePageCalls,
  }
}

const makeContext = (
  prisma: BuiltinToolRuntimeContext['prisma'],
  overrides: Partial<BuiltinToolRuntimeContext> = {},
): BuiltinToolRuntimeContext =>
  ({
    agentId: 'agent-1',
    agentKind: 'shared',
    actorContext: {
      actor: { actorId: 'agent-1', actorType: 'agent', roles: [] },
      actionContext: {
        requestId: 'request-1',
      },
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
    },
    channel: { id: 'channel-1', organizationId: 'org-1', owningTeamId: 'team-1', systemChannelType: null },
    prisma,
    realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
    run: {
      id: 'run-1',
      messageId: 'message-1',
      originatingUserId: 'user-1',
      threadId: 'thread-1',
    },
    ...overrides,
  }) as unknown as BuiltinToolRuntimeContext

test('kb_file denies an agent filing a published, human-authored page', async () => {
  const page = buildPageRow({ status: 'published', authorType: 'user' })
  const space = buildSpaceRow()
  const { prisma } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbFileTool(context, { pageId: 'page-1', title: 'Renamed' }),
    /file draft pages you authored/,
  )
})

test('kb_file allows an agent filing its own agent-authored draft', async () => {
  const page = buildPageRow({ status: 'draft', authorType: 'agent' })
  const space = buildSpaceRow()
  const { prisma } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  const result = await runKbFileTool(context, { pageId: 'page-1', title: 'Renamed draft' })

  assert.equal(result.toolName, 'kb_file')
  assert.match(result.outputPreview, /updated title/)
})

test('kb_file denies an agent filing another agent\'s draft', async () => {
  const page = buildPageRow({ authorId: 'agent-2', authorType: 'agent', status: 'draft' })
  const space = buildSpaceRow()
  const { prisma, movePageCalls, updatePageCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbFileTool(context, { pageId: 'page-1', parentPageId: 'folder-1', title: 'Takeover' }),
    /file draft pages you authored/,
  )
  assert.equal(movePageCalls.length, 0)
  assert.equal(updatePageCalls.length, 0)
})

test('kb_file preserves its authorship limit when a PA is delegated to a user', async () => {
  const page = buildPageRow({ authorId: 'agent-2', authorType: 'agent', status: 'draft' })
  const space = buildSpaceRow()
  const { prisma, movePageCalls, updatePageCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma, {
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: 'agent-1', actorType: 'agent', roles: [] },
      actionContext: { effectiveUserId: 'user-1', requestId: 'request-1' },
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })
  context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)

  await assert.rejects(
    () => runKbFileTool(context, { pageId: 'page-1', parentPageId: 'folder-1', title: 'Takeover' }),
    /file draft pages you authored/,
  )
  assert.equal(movePageCalls.length, 0)
  assert.equal(updatePageCalls.length, 0)
})

// `movePage` refuses a `file` parent by returning null, which the tool cannot
// tell from "no such page". These two cases pin the reason the agent is told:
// the target's `kind` is the whole test, and a folder is the ordinary target.
test('kb_file names the reason when the move target is an uploaded file', async () => {
  const page = buildPageRow({ authorType: 'agent', status: 'draft' })
  const target = buildPageRow({ id: 'file-1', kind: 'file', title: 'contract.pdf' })
  const space = buildSpaceRow()
  const { prisma, movePageCalls } = buildFakePrisma({ otherPages: [target], page, space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbFileTool(context, { pageId: 'page-1', parentPageId: 'file-1' }),
    /uploaded file, not a folder/,
  )
  assert.equal(movePageCalls.length, 0, 'the move is refused before it is attempted')
})

test('kb_file files a page under a folder', async () => {
  const page = buildPageRow({ authorType: 'agent', status: 'draft' })
  const target = buildPageRow({ id: 'folder-1', kind: 'folder', title: 'Contracts' })
  const space = buildSpaceRow()
  const { prisma, movePageCalls } = buildFakePrisma({ otherPages: [target], page, space })
  const context = makeContext(prisma)

  const result = await runKbFileTool(context, { pageId: 'page-1', parentPageId: 'folder-1' })

  assert.equal(result.toolName, 'kb_file')
  assert.match(result.outputPreview, /updated location/)
  assert.equal(movePageCalls.length, 1)
})

test('kb_draft_write denies an agent writing into a restricted space', async () => {
  const space = buildSpaceRow({ sensitivityTier: 'restricted' })
  const { prisma } = buildFakePrisma({ space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbDraftWriteTool(context, { spaceId: 'space-1', title: 'New page', body: '<p>hi</p>' }),
    /restricted knowledge space/,
  )
})

test('kb_draft_write rejects a body carrying a script tag', async () => {
  const { prisma } = buildFakePrisma()
  const context = makeContext(prisma)

  await assert.rejects(
    () =>
      runKbDraftWriteTool(context, {
        spaceId: 'space-1',
        title: 'New page',
        body: '<p>hi</p><script>alert(1)</script>',
      }),
    /disallowed active content/,
  )
})

test('kb_draft_write rejects a body carrying an inline event-handler attribute', async () => {
  const { prisma } = buildFakePrisma()
  const context = makeContext(prisma)

  await assert.rejects(
    () =>
      runKbDraftWriteTool(context, {
        spaceId: 'space-1',
        title: 'New page',
        body: '<img src="x" onerror="alert(1)">',
      }),
    /disallowed active content/,
  )
})

test('kb_draft_write binds a newly created page to its ticket via taskId', async () => {
  const page = buildPageRow({ id: 'page-new', title: 'Design notes', taskId: 'task-1' })
  const space = buildSpaceRow()
  const { prisma, createPageCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  const result = await runKbDraftWriteTool(context, {
    spaceId: 'space-1',
    title: 'Design notes',
    body: '<p>hi</p>',
    taskId: 'task-1',
  })

  assert.equal(result.toolName, 'kb_draft_write')
  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.['taskId'], 'task-1')
  assert.equal(createPageCalls[0]?.['teamId'], 'team-1', 'legacy space inherits its project’s team')
  assert.equal(createPageCalls[0]?.['position'], 8, 'append after the highest live sibling position')
  assert.match(result.outputPreview, /Created draft page "Design notes"/)
})

test('kb_draft_write rejects binding a writable space to a ticket in another project', async () => {
  const page = buildPageRow({ id: 'page-new', title: 'Design notes' })
  const space = buildSpaceRow()
  const { prisma, createPageCalls } = buildFakePrisma({ page, space, task: null })
  const context = makeContext(prisma)

  await assert.rejects(
    () =>
      runKbDraftWriteTool(context, {
        spaceId: 'space-1',
        title: 'Design notes',
        body: '<p>hi</p>',
        taskId: 'foreign-task',
      }),
    /Ticket not found in this knowledge space project/,
  )
  assert.equal(createPageCalls.length, 0)
})

test('kb_draft_write defaults taskId to null on a new page when not supplied', async () => {
  const page = buildPageRow({ id: 'page-new', title: 'Design notes' })
  const space = buildSpaceRow()
  const { prisma, createPageCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  await runKbDraftWriteTool(context, { spaceId: 'space-1', title: 'Design notes', body: '<p>hi</p>' })

  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.['taskId'], null)
  assert.equal(createPageCalls[0]?.['teamId'], 'team-1')
  assert.equal(createPageCalls[0]?.['position'], 8)
})

test('a delegating personal assistant writes with user access but agent authorship', async () => {
  const page = buildPageRow({ id: 'page-new', title: 'Delegated notes', authorType: 'agent' })
  const space = buildSpaceRow({ visibility: 'private', ownerAgentId: 'agent-1' })
  const { prisma, createPageCalls, createVersionCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma, {
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: 'agent-1', actorType: 'agent', roles: [] },
      actionContext: {
        effectiveUserId: 'user-1',
        requestId: 'request-1',
      },
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
    } as unknown as BuiltinToolRuntimeContext['actorContext'],
  })
  context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)

  await runKbDraftWriteTool(context, {
    spaceId: 'space-1',
    title: 'Delegated notes',
    body: '<p>Generated by the PA.</p>',
  })

  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.['createdBy'], 'agent-1')
  assert.equal(createPageCalls[0]?.['teamId'], 'team-1', 'agent home retains its owner’s team')
  assert.equal(createPageCalls[0]?.['position'], 8)
  assert.equal(createVersionCalls.length, 1)
  assert.equal(createVersionCalls[0]?.['authorType'], 'agent')
  assert.equal(createVersionCalls[0]?.['authorId'], 'agent-1')
})

test('kb_publish_request rejects a human-authored draft', async () => {
  const page = buildPageRow({ status: 'draft', authorType: 'user' })
  const space = buildSpaceRow()
  const { prisma, approvalCreateCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbPublishRequestTool(context, { pageId: 'page-1' }),
    /Only agent-authored drafts/,
  )
  assert.equal(approvalCreateCalls.length, 0)
})

test('kb_publish_request denies a draft written by another agent', async () => {
  const page = buildPageRow({ authorId: 'agent-2', authorType: 'agent', status: 'draft' })
  const space = buildSpaceRow()
  const { prisma, approvalCreateCalls } = buildFakePrisma({ page, space })
  const context = makeContext(prisma)

  await assert.rejects(
    () => runKbPublishRequestTool(context, { pageId: 'page-1' }),
    /Only agent-authored drafts/,
  )
  assert.equal(approvalCreateCalls.length, 0)
})

test('kb_publish_request returns the existing pending approval instead of creating a duplicate', async () => {
  const page = buildPageRow({ status: 'draft', authorType: 'agent' })
  const space = buildSpaceRow()
  const { prisma, approvalCreateCalls } = buildFakePrisma({
    page,
    space,
    pendingApprovals: [{ id: 'approval-existing', context: { pageId: 'page-1', versionId: 'version-1' } }],
  })
  const context = makeContext(prisma)

  const result = await runKbPublishRequestTool(context, { pageId: 'page-1' })

  assert.match(result.outputPreview, /approval-existing/)
  assert.equal(approvalCreateCalls.length, 0)
})

test('kb_publish_request creates a new approval when none is pending', async () => {
  const page = buildPageRow({ status: 'draft', authorType: 'agent' })
  const space = buildSpaceRow()
  const { prisma, approvalCreateCalls, cardCreateCalls } = buildFakePrisma({ page, space, pendingApprovals: [] })
  const context = makeContext(prisma, {
    realtimeTransport: { publishWs: async () => undefined } as unknown as BuiltinToolRuntimeContext['realtimeTransport'],
  })

  const result = await runKbPublishRequestTool(context, { pageId: 'page-1' })

  assert.match(result.outputPreview, /approval-new/)
  assert.equal(approvalCreateCalls.length, 1)
  // The card is the only way this can be answered — there is no approvals
  // list behind it — so the request and the card are one act, not two.
  assert.equal(cardCreateCalls.length, 1)
  const card = cardCreateCalls[0] as { metadata: { approvalGate: Record<string, unknown> }; threadId: string }
  assert.equal(card.threadId, 'thread-1')
  assert.equal(card.metadata.approvalGate['action'], 'knowledge.page.publish')
  assert.equal(card.metadata.approvalGate['status'], 'pending')
})
