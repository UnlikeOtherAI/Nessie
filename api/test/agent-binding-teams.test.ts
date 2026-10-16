import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { channelInTeamWhere } from '@nessie/db'
import { registerAgentRoutes } from '../src/routes/agents.js'

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const org = id(1)
const team = id(2)
const user = id(3)
const agentId = id(4)
const channelId = id(5)

const fixture = (input: { ownerTeam?: string; rowTeam?: string; private?: boolean; readOnly?: boolean } = {}) => {
  const agent = {
    id: agentId, organizationId: org, teamId: team, ownerUserId: user,
    name: 'Decisions Scribe', role: 'assistant', status: 'idle',
    agentKind: 'shared', visibility: input.private ? 'private' : 'team',
    executionMode: 'inference', systemManaged: false, surfacePolicy: 'shared', delegationMode: 'none',
    provider: null, model: null, modelSubscriptionId: null, effort: 'medium',
    systemPrompt: null, toolPolicy: {}, avatarAttachmentId: null, parentAgentId: null,
    todosEnabled: false, createdAt: new Date(), updatedAt: new Date(), bindings: [],
  }
  const channel = {
    id: channelId, organizationId: org, systemChannelType: null, dashboardId: null,
    deletedAt: null, type: 'standard', members: [], dmKey: null,
    teamId: input.rowTeam ?? id(6), adminOnlyPosting: input.readOnly ?? false,
  }
  let writes = 0
  const scopedReads: unknown[] = []
  const prisma = {
    channel: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => {
        assert.deepEqual(where, { id: channelId, AND: [channelInTeamWhere(input.ownerTeam ?? team)] })
        return channel
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.id, channelId)
        assert.equal(where.organizationId, org)
        const scope = { ...where }
        delete scope.id
        delete scope.organizationId
        if (Object.keys(scope).length) {
          scopedReads.push(scope)
          assert.deepEqual(scope, channelInTeamWhere(team))
          return (input.ownerTeam ?? team) === team ? { id: channelId } : null
        }
        return channel
      },
    },
    agent: { findFirst: async () => ({ ...agent, bindings: writes ? [{ channelId }] : [] }) },
    agentBinding: { createMany: async () => { writes += 1; return { count: 1 } } },
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, team)
        return {
          externalOrgId: null,
          externalTeamId: null,
          project: { organization: { externalOrgId: null } },
        }
      },
    },
    organizationMember: {
      findMany: async ({ where }: { where: { organizationId: string; userId: { in: string[] } } }) => {
        assert.deepEqual(where, { organizationId: org, userId: { in: [user] } })
        return [{ deactivatedAt: null, user: { id: user, displayName: 'Local owner' } }]
      },
    },
    $queryRaw: async () => [{
      action: 'bind', actorId: 'admin', actorType: 'role', conditions: null,
      effect: 'allow', id: id(10), priority: 1, resourceType: 'agent', scope: 'organization', scopeId: org,
    }],
  } as unknown as PrismaClient
  const context = {
    actor: { actorId: user, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: org, teamId: input.ownerTeam ?? team }, actionContext: { requestId: id(11) },
  } as AuthorizedActionContext
  const app = Fastify({ logger: false })
  registerAgentRoutes(app, {
    prisma, config: { model: {} }, requireActorContext: () => context,
    requireOrgAdmin: () => true, createAgentVisibilityScope: () => ({}),
  } as unknown as Parameters<typeof registerAgentRoutes>[1])
  return { app, scopedReads, get writes() { return writes } }
}

test('an admin binds an agent to an ordinary channel under its own team’s hidden root container', async () => {
  const f = fixture()
  try {
    const response = await f.app.inject({ method: 'POST', url: `/api/agents/${agentId}/bindings`,
      payload: { channelId } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.channelIds, [channelId])
    assert.equal(f.writes, 1)
    assert.equal(f.scopedReads.length, 1, 'the canonical owning-project team is checked')
  } finally { await f.app.close() }
})

test('a matching structural channel team never permits placement in another owning team', async () => {
  const f = fixture({ ownerTeam: id(7), rowTeam: team })
  try {
    const response = await f.app.inject({ method: 'POST', url: `/api/agents/${agentId}/bindings`,
      payload: { channelId } })
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'AGENT_BINDING_CROSS_TEAM')
    assert.equal(f.writes, 0)
  } finally { await f.app.close() }
})

for (const [name, input, code] of [
  ['private', { private: true }, 'AGENT_VISIBILITY_PRIVATE'],
  ['read-only', { readOnly: true }, 'AGENT_BINDING_READ_ONLY_CHANNEL'],
] as const) {
  test(`${name} binding refusal preserves its typed 403 response`, async () => {
    const f = fixture(input)
    try {
      const response = await f.app.inject({ method: 'POST', url: `/api/agents/${agentId}/bindings`,
        payload: { channelId } })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error.code, code)
      assert.equal(f.writes, 0)
    } finally { await f.app.close() }
  })
}
