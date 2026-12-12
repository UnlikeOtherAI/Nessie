import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { metaApp, metaRouteDeps, mutation, withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * The agents on a Clients channel (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §2): the four routes, their refusal table, and a manager-only surface that
 * everybody else is told does not exist.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const agentsApp = (fixture: MetaFixture, userId = fixture.memberId) => {
  const app = metaApp()
  const deps = metaRouteDeps(fixture, userId)
  // The viewer stands in the fixture's team, where its agents are.
  registerCustomerCommsEndpointAgentRoutes(app, {
    ...deps,
    requireActorContext: (...args: Parameters<typeof deps.requireActorContext>) => {
      const context = deps.requireActorContext(...args)
      return { ...context, tenant: { ...context.tenant, teamId: fixture.teamId } }
    },
  })
  return app
}

type Seeded = { juno: string; mira: string; system: string; archived: string; foreign: string; othersPrivate: string }

const withAgents = (run: (fixture: MetaFixture, agents: Seeded) => Promise<void>) =>
  withMetaFixture(async (fixture, addOrganization) => {
    const { prisma, organizationId, memberId, outsiderId } = fixture
    const other = await addOrganization()
    const make = (data: Record<string, unknown>) => prisma.agent.create({
      data: { organizationId, ownerUserId: memberId, teamId: fixture.teamId, visibility: 'team', ...data } as never,
      select: { id: true },

    }).then((agent) => agent.id)
    const agents: Seeded = {
      juno: await make({ name: 'Juno' }),
      mira: await make({ name: 'Mira' }),
      system: await make({ name: 'Agent Designer', systemManaged: true, ownerUserId: null }),
      archived: await make({ name: 'Old Juno', deletedAt: new Date() }),
      foreign: await prisma.agent.create({
        data: { name: 'Stranger', organizationId: other.organizationId, visibility: 'team' }, select: { id: true },
      }).then((agent) => agent.id),
      othersPrivate: await make({ name: 'Ondřej\'s own', visibility: 'private', ownerUserId: outsiderId }),
    }
    try {
      await run(fixture, agents)
    } finally {
      await prisma.commsEndpointAgentAccess.deleteMany({ where: { organizationId } })
      await prisma.agentBinding.deleteMany({ where: { agentId: { in: Object.values(agents) } } })
      await prisma.agent.deleteMany({ where: { id: { in: Object.values(agents) } } })
    }
  })

const base = (fixture: MetaFixture, endpointId = fixture.facebookEndpointId) => `/api/v1/comms/endpoints/${endpointId}`

databaseTest('a manager lists, adds, changes and removes the channel\'s agents', async () => {
  await withAgents(async (fixture, agents) => {
    const app = agentsApp(fixture)
    try {
      const empty = await app.inject({ method: 'GET', url: `${base(fixture)}/agents` })
      assert.equal(empty.statusCode, 200, empty.body)
      assert.deepEqual(empty.json().data, { agents: [], roomChannelId: null })
      const candidates = await app.inject({ method: 'GET', url: `${base(fixture)}/agent-candidates` })
      assert.deepEqual(candidates.json().data.agents.map((agent: { name: string }) => agent.name), ['Juno', 'Mira'],
        'team agents the viewer may see, never a system, archived, foreign or private one')

      const added = await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.juno}`, { mode: 'auto' }))
      assert.equal(added.statusCode, 200, added.body)
      assert.deepEqual(added.json().data, { agentId: agents.juno, mode: 'auto' })
      await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.mira}`, { mode: 'on_request' }))
      const listed = (await app.inject({ method: 'GET', url: `${base(fixture)}/agents` })).json().data
      assert.ok(listed.roomChannelId)
      assert.deepEqual(listed.agents, [
        { agentId: agents.juno, name: 'Juno', visibility: 'team', mode: 'auto', authorized: true, instructions: null,
          questionChannelId: null, questionChannels: [], questionToolPolicy: 'default' },
        { agentId: agents.mira, name: 'Mira', visibility: 'team', mode: 'on_request', authorized: true,
          instructions: null, questionChannelId: null, questionChannels: [], questionToolPolicy: 'default' },
      ])
      assert.deepEqual((await app.inject({ method: 'GET', url: `${base(fixture)}/agent-candidates` })).json().data,
        { agents: [] })

      const second = await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.mira}`, { mode: 'draft' }))
      assert.equal(second.statusCode, 409)
      assert.equal(second.json().error.code, 'RESPONDER_EXISTS')
      assert.deepEqual(second.json().error.details, { agentName: 'Juno' })

      const removed = await app.inject(mutation('DELETE', `${base(fixture)}/agents/${agents.juno}`, { remove: true }))
      assert.equal(removed.statusCode, 200, removed.body)
      assert.deepEqual(removed.json().data, { removed: true })
      assert.equal((await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.mira}`, { mode: 'draft' })))
        .statusCode, 200, 'with Juno gone, Mira may answer')
    } finally {
      await app.close()
    }
  })
})

databaseTest('the refusal table: not found, unavailable, not eligible, and malformed requests', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    const email = await prisma.commsEndpoint.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'email',
      externalAccountId: `support-${randomUUID()}@example.test`, label: 'Support', address: 'support@example.test',
      status: 'active',
      grants: { create: { userId: fixture.memberId, role: 'manager', grantedByUserId: fixture.memberId } },
    } })
    const app = agentsApp(fixture)
    const put = (agentId: string, endpointId = fixture.facebookEndpointId, body: unknown = { mode: 'on_request' }) =>
      app.inject(mutation('PUT', `${base(fixture, endpointId)}/agents/${agentId}`, body))
    const code = async (response: Promise<{ statusCode: number; json: () => { error?: { code?: string } } }>) => {
      const answered = await response
      return [answered.statusCode, answered.json().error?.code]
    }
    try {
      assert.deepEqual(await code(put(agents.juno, email.id)), [404, 'NOT_FOUND'],
        'an unattached email endpoint has no shared-mail authority; its manager grant alone cannot add a role')
      assert.deepEqual(await code(put(agents.system)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.archived)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.foreign)), [404, 'NOT_FOUND'], 'another organisation\'s agent')
      assert.deepEqual(await code(put(agents.othersPrivate)), [404, 'NOT_FOUND'], 'an agent the manager may not see')
      assert.deepEqual(await code(put(randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'always' })), [400, 'VALIDATION_ERROR'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'auto', extra: true })),
        [400, 'VALIDATION_ERROR'])
      const noBody = await app.inject(mutation('DELETE', `${base(fixture)}/agents/${agents.juno}`, {}))
      assert.equal(noBody.statusCode, 400, 'removal says so explicitly')
      const foreignOrigin = await app.inject({
        method: 'PUT', url: `${base(fixture)}/agents/${agents.juno}`,
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        payload: JSON.stringify({ mode: 'auto' }),
      })
      assert.deepEqual([foreignOrigin.statusCode, foreignOrigin.json().error.code], [403, 'ORIGIN_FORBIDDEN'])
      await prisma.commsEndpoint.update({ where: { id: fixture.instagramEndpointId },
        data: { status: 'disconnected' } })
      assert.deepEqual(await code(put(agents.juno, fixture.instagramEndpointId)),
        [409, 'AGENT_ACCESS_UNAVAILABLE'])
      assert.equal(await prisma.commsEndpointAgentAccess.count({
        where: { organizationId: fixture.organizationId },
      }), 0)
    } finally {
      await app.close()
    }
  })
})

databaseTest('a channel\'s instructions save with the role, and the agent\'s page lists its channels in this team only',
  async () => {
    await withAgents(async (fixture, agents) => {
      const app = agentsApp(fixture)
      try {
        const saved = await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.juno}`,
          { mode: 'auto', instructions: 'Odpovídejte stručně; ceny pro skupiny jen po domluvě.' }))
        assert.equal(saved.statusCode, 200, saved.body)
        const tooLong = await app.inject(mutation('PUT', `${base(fixture)}/agents/${agents.juno}`,
          { mode: 'auto', instructions: 'a'.repeat(4001) }))
        assert.equal(tooLong.statusCode, 400)
        const listed = await app.inject({ method: 'GET', url: `/api/v1/comms/agents/${agents.juno}/clients-channels` })
        assert.equal(listed.statusCode, 200, listed.body)
        assert.deepEqual(listed.json().data, { channels: [{
          endpointId: fixture.facebookEndpointId, label: 'Harbour Books', provider: 'facebook', status: 'active',
          mode: 'auto', authorized: true, hasInstructions: true, websiteChat: null,
        }] })
        // A teammate without a grant on the channel reads where the agent works, as the agent's page shows it.
        const teammate = agentsApp(fixture, fixture.outsiderId)
        try {
          const read = await teammate.inject({ method: 'GET', url: `/api/v1/comms/agents/${agents.juno}/clients-channels` })
          assert.equal(read.json().data.channels.length, 1, read.body)
        } finally {
          await teammate.close()
        }
        // Standing in another team, nothing of this team's is listed.
        const otherTeam = metaApp()
        const deps = metaRouteDeps(fixture, fixture.memberId)
        registerCustomerCommsEndpointAgentRoutes(otherTeam, { ...deps,
          requireActorContext: (...args: Parameters<typeof deps.requireActorContext>) => {
            const context = deps.requireActorContext(...args)
            return { ...context, tenant: { ...context.tenant, teamId: randomUUID() } }
          } })
        try {
          const other = await otherTeam.inject({ method: 'GET', url: `/api/v1/comms/agents/${agents.juno}/clients-channels` })
          assert.ok(other.statusCode === 404 || other.json().data.channels.length === 0, other.body)
        } finally {
          await otherTeam.close()
        }
      } finally {
        await app.close()
      }
    })
  })

databaseTest('someone who does not manage the channel is told it does not exist', async () => {
  await withAgents(async (fixture, agents) => {
    const manager = agentsApp(fixture)
    await manager.inject(mutation('PUT', `${base(fixture)}/agents/${agents.juno}`, { mode: 'auto' }))
    await manager.close()
    const outsider = agentsApp(fixture, fixture.outsiderId)
    try {
      for (const request of [
        { method: 'GET' as const, url: `${base(fixture)}/agents` },
        { method: 'GET' as const, url: `${base(fixture)}/agent-candidates` },
        mutation('PUT', `${base(fixture)}/agents/${agents.mira}`, { mode: 'on_request' }),
        mutation('DELETE', `${base(fixture)}/agents/${agents.juno}`, { remove: true }),
      ]) {
        const answered = await outsider.inject(request)
        assert.deepEqual([answered.statusCode, answered.json().error.code], [404, 'NOT_FOUND'], request.url)
      }
      assert.equal(await fixture.prisma.commsEndpointAgentAccess.count({
        where: { endpointId: fixture.facebookEndpointId },
      }), 1, 'nothing changed')
    } finally {
      await outsider.close()
    }
  })
})
