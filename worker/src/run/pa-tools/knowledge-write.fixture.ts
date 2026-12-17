import assert from 'node:assert/strict'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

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

export const buildPageRow = (overrides: PageFixtureOverrides = {}) => ({
  id: overrides.id ?? 'page-1',
  spaceId: overrides.spaceId ?? 'space-1',
  title: overrides.title ?? 'Runbook',
  revision: 1,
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
      draftRevision: 0,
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

export const buildSpaceRow = (overrides: SpaceFixtureOverrides = {}) => ({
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
  expiresAt: new Date(Date.now() + 86_400_000),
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
  action: 'knowledge.page.publish.v2',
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

export const buildFakePrisma = (options: FakePrismaOptions = {}) => {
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
    project: { findMany: async () => [{ id: 'project-1' }] },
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
        return { id: options.page?.id ?? 'page-new', title: args.data['title'], projectId: args.data['projectId'] }
      },
    },
    knowledgeChangeJournal: { updateMany: async () => ({ count: 1 }) },
    knowledgePageChunk: { deleteMany: async () => ({ count: 0 }) },
    knowledgePageVersion: {
      findFirst: async () => options.page?.versions[0] ?? null,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        const current = options.page?.versions[0]
        assert.ok(current)
        return { ...current, ...data }
      },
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
      findFirst: async () => options.space ?? null,
      findMany: async () => [],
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
      updateManyAndReturn: async () => [],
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
    $queryRaw: async (sql?: TemplateStringsArray | { sql: string }) => {
      const query = sql && 'sql' in sql ? sql.sql : sql?.join('') ?? ''
      if (query.includes('SELECT MAX(created_at) FROM agent_triggers')) return [{ time: now }]
      if (query.includes('FROM approval_requests')) return [{ status: 'pending' }]
      if (query.includes('AS pinned')) return [{ pinned: false }]
      return []
    },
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

export const makeContext = (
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
