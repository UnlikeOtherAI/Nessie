import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import Fastify from 'fastify'
import { registerAgentRoutes } from '../src/routes/agents.js'
import { deepWaterBundleMarkerKey } from '../src/services/deepwater-policy-markers.js'

/** In-memory route and tenant fixture for agent policy authorization regressions. */
export const organizationId = '00000000-0000-4000-8000-000000000001'
export const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
export const projectId = '00000000-0000-4000-8000-000000000003'
export const teamId = '00000000-0000-4000-8000-000000000004'
export const userId = '00000000-0000-4000-8000-000000000005'
export const otherUserId = '00000000-0000-4000-8000-000000000006'
export const channelId = '00000000-0000-4000-8000-000000000006'
export const agentId = '00000000-0000-4000-8000-000000000010'
export const foreignAgentId = '00000000-0000-4000-8000-000000000011'
export const projectedPolicyKey = '00000000-0000-4000-8000-000000000020'
export const marker = deepWaterBundleMarkerKey(teamId)

type AgentRow = ReturnType<typeof makeAgent>
type SkillPolicyRow = {
  agentId: string
  mode: 'all_published' | 'selected_only'
  unavailableSelections: unknown[]
}

export const makeAgent = (
  id: string,
  agentOrganizationId: string,
  toolPolicy: Record<string, boolean> = {},
) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: [] as Array<{ channelId: string }>,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  delegationMode: 'none' as const,
  id,
  messages: [] as Array<{ createdAt: Date }>,
  model: 'gpt-5',
  name: 'Researcher',
  organizationId: agentOrganizationId,
  // No steward: the pre-stewardship shape, read as "team-owned" by edit
  // authority — anyone entitled to it may edit it.
  ownerUserId: null as string | null,
  parentAgentId: null,
  projectId,
  provider: 'openai',
  role: 'assistant',
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  teamId,
  todosEnabled: false,
  toolPolicy,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  visibility: 'team' as const,
})

const selectRow = (
  row: AgentRow,
  select?: Record<string, true>,
): AgentRow | Record<string, unknown> => {
  if (!select) return row
  return Object.fromEntries(
    Object.keys(select).map((key) => [key, row[key as keyof AgentRow]]),
  )
}

export const makeApp = (
  role: 'member' | 'owner',
  initialAgents: AgentRow[],
) => {
  const agents = new Map(initialAgents.map((agent) => [agent.id, agent]))
  const homeFor = (agent: AgentRow) => ({ id: agent.id, ownerAgentId: agent.id,
    organizationId: agent.organizationId, projectId: agent.projectId,
    deletedAt: null, name: `${agent.name} — Documents` })
  const agentHomes = new Map(initialAgents.map(agent => [agent.id, homeFor(agent)]))
  const skillPolicies = new Map<string, SkillPolicyRow>()
  let createCalls = 0
  let pausedPrivateCountReads = 0
  let updateCalls = 0
  const db = {
    $executeRaw: async () => 0,
    agentSkillPolicy: {
      findUnique: async ({ where }: { where: { agentId: string } }) =>
        skillPolicies.get(where.agentId) ?? null,
      upsert: async ({ where, create, update }: {
        where: { agentId: string }
        create: SkillPolicyRow
        update: Partial<SkillPolicyRow>
      }) => {
        const current = skillPolicies.get(where.agentId)
        const row = current ? { ...current, ...update } : create
        skillPolicies.set(where.agentId, row)
        return row
      },
    },
    // This fixture has an empty catalogue and no explicit skill selections.
    agentSkillSelection: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    platformSkill: {
      findMany: async ({ where }: { where: { slug: { in: string[] } } }) => {
        assert.deepEqual(where.slug.in, [])
        return []
      },
    },
    // These policy fixtures have no visible message, run or tool-call history.
    // The bounded single-agent record reader probes their delegates directly.
    message: { findFirst: async () => null },
    run: { findFirst: async () => null },
    toolCall: { findFirst: async () => null },
    // No standing machine access to suspend when the agent's policy changes.
    executorStandingPolicy: { findMany: async () => [] },
    agent: {
      // Two different reads land here: the owner-only paused-private aggregate,
      // and the entitlement count `canEditAgent` composes for a team-owned
      // agent. Distinguished by the `where`, so the owner-gate assertion stays
      // honest.
      count: async ({ where }: { where?: { visibility?: string } } = {}) => {
        if (where?.visibility === 'private') {
          pausedPrivateCountReads += 1
          return 2
        }
        return 1
      },
      create: async ({ data }: { data: Partial<AgentRow> }) => {
        createCalls += 1
        assert.ok(data.organizationId)
        const id = `00000000-0000-4000-8000-${String(100 + createCalls).padStart(12, '0')}`
        const row = {
          ...makeAgent(id, data.organizationId),
          ...data,
          id,
          toolPolicy: (data.toolPolicy ?? {}) as Record<string, boolean>,
        }
        agents.set(id, row)
        agentHomes.set(id, homeFor(row))
        return row
      },
      findFirst: async ({
        select,
        where,
      }: {
        select?: Record<string, true>
        where: { id?: string; organizationId?: string }
      }) => {
        const row = where.id ? agents.get(where.id) : undefined
        if (
          !row
          || (
            where.organizationId
            && row.organizationId !== where.organizationId
          )
        ) {
          return null
        }
        return selectRow(row, select)
      },
      update: async ({
        data,
        where,
      }: {
        data: Partial<AgentRow>
        where: { id: string }
      }) => {
        updateCalls += 1
        const current = agents.get(where.id)
        assert.ok(current)
        const row = { ...current, ...data, updatedAt: new Date() }
        agents.set(where.id, row)
        return row
      },
      // The knowledge viewer lists the agents a person can see; every agent in
      // this fixture is team-visible.
      findMany: async ({ where }: { where?: { organizationId?: string } } = {}) =>
        [...agents.values()]
          .filter((row) => !where?.organizationId || row.organizationId === where.organizationId)
          .map((row) => ({ id: row.id })),
      // A created or cloned agent's project decides whether its core documents
      // home is prepared.
      findUnique: async ({
        select,
        where,
      }: {
        select?: Record<string, true>
        where: { id: string }
      }) => {
        const row = agents.get(where.id)
        return row ? selectRow(row, select) : null
      },
    },
    // Core instructions live in the agent's documents home. These agents have
    // no legacy instructions and no migration marker yet, so preparing that
    // home finds it and asks the provider for the (empty) migration.
    agentBinding: { findMany: async () => [] },
    agentCoreDocumentMigration: { findUnique: async () => null },
    channelMember: { findMany: async () => [] },
    knowledgeSpace: {
      findFirst: async ({ where }: { where: { ownerAgentId?: string; organizationId?: string } }) =>
        [...agentHomes.values()].find(home => (!where.ownerAgentId || home.ownerAgentId === where.ownerAgentId)
          && (!where.organizationId || home.organizationId === where.organizationId)) ?? null,
      updateMany: async ({ where, data }: {
        where: { ownerAgentId: string; organizationId: string; deletedAt: null }
        data: { name: string }
      }) => {
        let count = 0
        for (const home of agentHomes.values()) {
          if (home.ownerAgentId !== where.ownerAgentId || home.organizationId !== where.organizationId
            || home.deletedAt !== where.deletedAt) continue
          home.name = data.name
          count += 1
        }
        return { count }
      },
    },
    knowledgeSpaceMember: { findMany: async () => [] },
    project: {
      findFirst: async () => ({ id: projectId }),
      // The viewer's team holds the one project.
      findMany: async () => [{ id: projectId }],
    },
    projectMember: { findMany: async () => [{ projectId }] },

    teamMember: { findMany: async () => [] },
    team: { findFirst: async ({ where }: { where: { id: string } }) => where.id === teamId
      ? { id: teamId, systemManaged: false, externalOrgId: null, externalTeamId: null } : null },
    // Agent creation now stamps the acting user as the agent's steward, which
    // first checks they are an active member of the agent's organization.
    organizationMember: {
      count: async ({ where }: { where: { organizationId: string; userId: string } }) =>
        where.organizationId === organizationId && where.userId === userId ? 1 : 0,
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string }
      }) =>
        where.organizationId === organizationId && where.userId === userId
          ? { id: '00000000-0000-4000-8000-000000000099' }
          : null,
      // Edit authority re-derives the acting role from the LIVE membership row
      // rather than the session claim, so the fake has to serve it.
      findUnique: async ({
        where,
      }: {
        where: { organizationId_userId: { organizationId: string; userId: string } }
      }) =>
        where.organizationId_userId.organizationId === organizationId
        && where.organizationId_userId.userId === userId
          ? { deactivatedAt: null, role }
          : null,
    },
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    // Named in an edit refusal ("this agent is owned by <name>").
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        [userId, otherUserId].includes(where.id) ? { id: where.id, displayName: 'Another member', uoaSub: null } : null,
    },
    toolRegistryEntry: {
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] } }
      }) =>
        where.id.in.includes(projectedPolicyKey)
          ? [{
              handlerKind: 'mcp',
              id: projectedPolicyKey,
              metadata: { requiresExplicitGrant: true },
              toolId: 'mcp:deep-water:research_start',
            }]
          : [],
    },
  }
  const prisma = {
    ...db,
    $transaction: async <T>(action: (tx: typeof db) => Promise<T>) =>
      action(db),
  } as unknown as PrismaClient

  const actorContext: AuthorizedActionContext = {
    actionContext: { requestId: `request-${role}` },
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId, projectId, teamId },
  }
  const humanAuthority = createUoaHumanAdmission(prisma)
  let admittedActor = actorContext
  const app = Fastify({ logger: false })
  app.addHook('preHandler', async () => {
    const prepared = await prepareActorHumanAuthority(humanAuthority, actorContext)
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    admittedActor = prepared.actorContext
  })
  registerAgentRoutes(app, {
    // The create/update handlers read `config.model` before touching the
    // catalog; payloads without a model/provider short-circuit inside
    // `assertLedgerAgentModelSelection`, so an empty model config is enough.
    config: { model: {} },
    createAgentVisibilityScope: () => ({}),
    getChannelIfMember: async () => null,
    isAgentAccessibleToActor: async (
      _context: AuthorizedActionContext,
      id: string,
    ) => agents.get(id)?.organizationId === organizationId,
    // Core provisioning stages both required Markdown files even when their
    // initial contents are empty.
    fileService: {
      delete: async () => true,
      store: async (input: { filename: string }) => ({
        attachment: { id: `attachment-${input.filename}` },
        bytesWritten: 0,
      }),
    },
    knowledgeProvider: {
      getSpace: async () => null,
      migrateAgentCoreDocuments: async () => ({ kind: 'migrated', pageIds: [] }),
      updateAgentCoreDocuments: async () => ({ kind: 'updated', pageIds: [] }),
    },
    prisma,
    humanAuthority,
    requireActorContext: () => admittedActor,
    requireOrgAdmin: (_context: AuthorizedActionContext, reply) => {
      if (role === 'owner' || role === 'admin') return true
      void reply.code(403).send({ error: { code: 'FORBIDDEN' } })
      return false
    },
  } as unknown as Parameters<typeof registerAgentRoutes>[1])

  return {
    app,
    agents,
    agentHomes,
    skillPolicies,
    get createCalls() {
      return createCalls
    },
    get pausedPrivateCountReads() {
      return pausedPrivateCountReads
    },
    get updateCalls() {
      return updateCalls
    },
  }
}

