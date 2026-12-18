import type { BuiltinToolRuntimeContext } from '../tool-types.js'

const now = new Date('2026-01-01T00:00:00Z')

type PageFixtureOverrides = Partial<{
  id: string
  spaceId: string
  title: string
  kind: 'document' | 'file' | 'folder' | 'spreadsheet'
  sensitivityTier: 'normal' | 'sensitive' | 'restricted'
  privateToAgentId: string | null
  attachmentId: string | null
  body: string | null
  publishedVersionId: string | null
  taskId: string | null
}>

export const buildPageRow = (overrides: PageFixtureOverrides = {}) => ({
  id: overrides.id ?? 'page-1',
  spaceId: overrides.spaceId ?? 'space-1',
  title: overrides.title ?? 'Runbook',
  summary: null,
  metadata: null,
  kind: overrides.kind ?? 'document',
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
      authorId: 'user-1',
      changeComment: null,
      createdAt: now,
      basisScopes: [],
      disclosureSources: [],
    },
  ],
  publishedVersion: null,
  publishedVersionId: overrides.publishedVersionId ?? null,
  organizationId: 'org-1',
  projectId: 'project-1',
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'organization',
  sensitivityTier: overrides.sensitivityTier ?? 'normal',
  privateToAgentId: overrides.privateToAgentId ?? null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type SpaceFixtureOverrides = Partial<{
  id: string
  name: string
  userId: string | null
  visibility: 'private' | 'channel' | 'team' | 'project' | 'organization'
  teamId: string | null
  sensitivityTier: 'normal' | 'sensitive' | 'restricted'
  ownerAgentId: string | null
}>

export const buildSpaceRow = (overrides: SpaceFixtureOverrides = {}) => ({
  id: overrides.id ?? 'space-1',
  name: overrides.name ?? 'Engineering',
  description: null,
  metadata: null,
  writeRestricted: false,
  members: [],
  organizationId: 'org-1',
  projectId: 'project-1',
  teamId: overrides.teamId ?? null,
  channelId: null,
  threadId: null,
  userId: overrides.userId ?? null,
  visibility: overrides.visibility ?? 'organization',
  sensitivityTier: overrides.sensitivityTier ?? 'normal',
  privateToAgentId: null,
  ownerAgentId: overrides.ownerAgentId ?? null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

type FakePrismaOptions = {
  searchRows?: Array<{
    id: string; pageId: string; versionId: string; content: string;
    startOffset: number; endOffset: number; updatedAt: Date
  }>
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

export const buildFakePrisma = (options: FakePrismaOptions = {}) => {
  const agents = options.agents ?? [
    { id: 'agent-1', organizationId: 'org-1', parentAgentId: null },
  ]
  const prisma = {
    agent: {
      findUnique: async (args: { where: { id: string } }) => {
        const agent = agents.find((candidate) => candidate.id === args.where.id)
        return agent ? { ...agent, visibility: 'shared', ownerUserId: null } : null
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
          bindings: options.agentBindings ?? [],
          knowledgeSpaceMemberships: options.agentSpaceMemberships ?? [],
        }
      },
      // The run's team holds every test agent's home; any other read lists none.
      findMany: async (args?: { where?: { teamId?: string; AND?: unknown } }) => (
        args?.where?.teamId !== undefined && !args.where.AND
          ? [...agents.map(({ id }) => ({ id })), { id: 'agent-parent' }]
          : []
      ),
    },
    project: { findMany: async () => [{ id: 'project-1' }] },
    disclosureGrant: { findMany: async () => [], findFirst: async () => null },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
    channelMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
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
    knowledgePageShare: { groupBy: async () => [] },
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
      // The search's card read admits the fixture page as fully readable, at its latest version.
      if (query.sql.includes('"visibleVersionId"')) {
        return options.page && options.searchRows?.length ? [{ id: options.page.id, fullAccess: true,
          visibleVersionId: options.page.versions[0]!.id, spaceName: options.space?.name ?? 'Space',
          restricted: false }] : []
      }
      return query.sql.includes('FROM knowledge_page_chunks c') ? options.searchRows ?? [] : []
    },
  }
  return prisma as unknown as BuiltinToolRuntimeContext['prisma']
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
      actionContext: {},
      tenant: { organizationId: 'org-1' },
    },
    channel: { id: 'channel-1', organizationId: 'org-1', owningTeamId: 'team-1', systemChannelType: null },
    prisma,
    realtimeTransport: {} as BuiltinToolRuntimeContext['realtimeTransport'],
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    ...overrides,
  }) as unknown as BuiltinToolRuntimeContext
