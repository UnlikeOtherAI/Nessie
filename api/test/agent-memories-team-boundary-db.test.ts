import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { createRememberClient } from '@nessie/memory'
import type { AuthorizedActionContext, RememberCohort } from '@nessie/schemas'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { createAgentRecord } from '@nessie/team-admin'

import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import { resolveMemoryReadableScopeKeys } from '../src/services/memory-gate.js'
import { createMemoryEntitlementFixture, memoryRouteAuthority } from './agent-memory-uoa-fixture.js'
import { createRememberStub, rememberKeyResolver, revisionOf, testRememberConnection } from './remember-stub.js'

/**
 * The team is the data boundary (docs/standards/team-model.md) for the
 * Memories view too, through the real gate: one organisation, Team A and Team
 * B, a person in both. Team A's places never reach Team B's readable places;
 * Team A's memory is absent from the view in Team B — even from a memory
 * service that returns it — and the source callback refuses it there, while
 * the same person in Team A reads it.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const SUBJECT = `uoa-sub-${randomUUID()}`
const EXT_ORG = `uoa-org-${randomUUID()}`

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  const personId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId: EXT_ORG } })
  await prisma.user.create({ data: { id: personId, uoaSub: SUBJECT } })
  await prisma.organizationPrincipal.create({ data: { organizationId, userId: personId, uoaSub: SUBJECT } })
  const makeTeam = async (name: string) => {
    const externalTeamId = `uoa-team-${randomUUID()}`
    const anchor = await prisma.project.create({ data: { name: null, organizationId } })
    const team = await prisma.team.create({
      data: { externalOrgId: EXT_ORG, externalTeamId, name: null, projectId: anchor.id },
    })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    const project = await prisma.project.create({ data: { name: `${name} work`, organizationId, teamId: team.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: personId } })
    const channel = (label: string, visibility: 'private' | 'public') => prisma.channel.create({
      data: { label, organizationId, projectId: project.id, slug: `${label}-${team.id}`, teamId: team.id, visibility },
    })
    const room = await channel(`${name.toLowerCase().replace(/\s+/g, '-')}-room`, 'private')
    await prisma.channelMember.create({ data: { channelId: room.id, userId: personId } })
    const lobby = await channel(`${name.toLowerCase().replace(/\s+/g, '-')}-lobby`, 'public')
    const secret = await channel(`${name.toLowerCase().replace(/\s+/g, '-')}-finance`, 'private')
    return { externalTeamId, lobby, project, room, secret, team }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')
  await prisma.productAccountLink.create({ data: {
    activeOrgId: EXT_ORG, activeTeamId: a.externalTeamId, organizationId,
    productSlug: 'nessie', status: 'linked', uoaSub: SUBJECT, uoaTokenVersion: 3, userId: personId,
  } })
  const uoa = createMemoryEntitlementFixture(EXT_ORG, [a.externalTeamId, b.externalTeamId])
  const agent = await createAgentRecord(prisma, {
    name: 'Docs agent', organizationId, projectId: a.project.id, role: 'assistant', teamId: a.team.id,
  })
  return { a, agent, b, organizationId, personId, uoa }
}

type Fixture = Awaited<ReturnType<typeof seed>>

const cleanup = async (prisma: PrismaClient, fixture: Fixture) => {
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: fixture.personId } })
}

const actorIn = (fixture: Fixture, team: Fixture['a']): AuthorizedActionContext => ({
  actionContext: {
    requestId: `req-${randomUUID()}`,
    teamId: team.team.id,
    uoaIdentity: { organizationId: EXT_ORG, subject: SUBJECT, teamId: team.externalTeamId, tokenVersion: 3 },
  },
  actor: { actorId: fixture.personId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: fixture.organizationId, teamId: team.team.id },
} as AuthorizedActionContext)

const entitlementsIn = async (fixture: Fixture, team: Fixture['a']) => {
  const decision = await resolveLiveEntitlementDecision(fixture.prisma, {
    organizationId: fixture.organizationId,
    uoaIdentity: { organizationId: EXT_ORG, subject: SUBJECT, teamId: team.externalTeamId, tokenVersion: 3 },
    userId: fixture.personId,
  }, fixture.uoa.deps)
  assert.equal(decision.status, 'allowed')
  if (decision.status !== 'allowed') throw new Error('bound memory fixture must resolve live UOA entitlements')
  return decision.entitlements
}

dbTest('Team B\'s readable places hold nothing of Team A, and Team A\'s hold only what the person may open', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const fixture = await seed(prisma)
  try {
    const keysIn = async (team: Fixture['a']) => resolveMemoryReadableScopeKeys(prisma, pool, {
      agentId: fixture.agent.id, entitlements: await entitlementsIn(fixture, team),
      organizationId: fixture.organizationId, teamId: team.team.id, userId: fixture.personId,
    })
    const inA = await keysIn(fixture.a)
    const inB = await keysIn(fixture.b)
    for (const key of [`channel:${fixture.a.room.id}`, `channel:${fixture.a.lobby.id}`, `project:${fixture.a.project.id}`,
      `team:${fixture.a.team.id}`]) {
      assert.ok(inA.includes(key), `Team A holds ${key}`)
      assert.ok(!inB.includes(key), `Team B never holds ${key}`)
    }
    assert.ok(!inA.includes(`channel:${fixture.a.secret.id}`), 'a private room the person is not in is not theirs to open')
    assert.ok(inB.includes(`channel:${fixture.b.room.id}`))
    assert.ok(inB.includes(`user:${fixture.personId}`) && inA.includes(`user:${fixture.personId}`))
  } finally {
    await cleanup(prisma, fixture)
    await pool.end()
    await prisma.$disconnect()
  }
})

dbTest('a memory of Team A is absent from the Memories view in Team B, and present in Team A', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const fixture = await seed(prisma)
  const app = Fastify({ logger: false })
  // A memory service that returns everything it holds, whatever team asks.
  const stub = createRememberStub({ app: () => app, leak: true })
  const state = { actor: actorIn(fixture, fixture.b) }
  const authority = memoryRouteAuthority(prisma, pool, fixture.uoa)
  try {
    const shared = (externalTeamId: string): RememberCohort =>
      ({ agentId: fixture.agent.id, organizationId: EXT_ORG, scope: 'shared', subject: null, teamId: externalTeamId })
    const teamA = stub.add(revisionOf({
      cohort: shared(fixture.a.externalTeamId), markdown: 'Team A launches on Friday.', scopeKeys: [`channel:${fixture.a.room.id}`],
    }))
    const teamB = stub.add(revisionOf({
      cohort: shared(fixture.b.externalTeamId), markdown: 'Team B ships billing.', scopeKeys: [`channel:${fixture.b.room.id}`],
    }))
    const delegation = {
      requestHeaders: async (_attribution: unknown, input: { delegationScope: string }) =>
        ({ 'X-UOA-Delegation': `uoa.${input.delegationScope}` }),
    }
    registerAgentMemoryRoutes(app, {
      isAgentAccessibleToActor: async () => true,
      memories: {
        client: createRememberClient({ connection: testRememberConnection, delegation, fetch: stub.fetch }),
        connection: testRememberConnection,
        pool,
        prisma,
        ...authority.memories,
      },
      rememberKeys: rememberKeyResolver,
      requireActorContext: () => state.actor,
      sourceAuthority: authority.sourceAuthority,
    } as Parameters<typeof registerAgentMemoryRoutes>[1])
    const list = async () => {
      const response = await app.inject({ method: 'GET', url: `/api/agents/${fixture.agent.id}/memories?scope=shared` })
      assert.equal(response.statusCode, 200, response.body)
      return (response.json().data.records as { text: string }[]).map((record) => record.text)
    }
    const inspect = (revisionId: string) =>
      app.inject({ method: 'GET', url: `/api/agents/${fixture.agent.id}/memories/${revisionId}` })

    assert.deepEqual(await list(), ['Team B ships billing.'], 'Team B lists only its own memory')
    const discover = stub.requests.find((request) => request.endpoint === 'discover')!
    const sentKeys = (discover.body.filters as { scopeKeys: string[] }).scopeKeys
    assert.ok(!sentKeys.includes(`channel:${fixture.a.room.id}`), 'no Team A place is sent from Team B')
    assert.equal(discover.binding?.teamId, fixture.b.externalTeamId)
    const refused = await inspect(teamA.revisionId)
    assert.equal(refused.statusCode, 404, 'Team A\'s memory does not exist in Team B')
    assert.deepEqual(stub.callbacks.at(-1)?.decision?.allowedRevisionIds, [], 'the source callback refused it, by the real gate')
    assert.equal((await inspect(teamB.revisionId)).statusCode, 200)

    state.actor = actorIn(fixture, fixture.a)
    assert.deepEqual(await list(), ['Team A launches on Friday.'], 'the same person in Team A reads Team A\'s memory')
    const allowed = await inspect(teamA.revisionId)
    assert.equal(allowed.statusCode, 200, allowed.body)
    const sources = allowed.json().data.sources as { kind: string; label: string }[]
    assert.deepEqual(sources.map((source) => [source.kind, source.label]), [['channel', 'team-a-room']])
  } finally {
    await app.close()
    await cleanup(prisma, fixture)
    await pool.end()
    await prisma.$disconnect()
  }
})
