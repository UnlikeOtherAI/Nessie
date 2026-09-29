import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { RECONNECT_FOR_COMMENTS } from '@nessie/team-admin'

import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agent.js'
import { metaApp, metaRouteDeps, mutation, withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * A Facebook or Instagram channel's comment agent from its own page
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): the five
 * `/comment-agent` routes and their refusal table — an email channel, a
 * connection without the comment permissions, an agent that cannot answer, a
 * second agent while one answers — a manager-only surface everybody else is
 * told does not exist, and the channel's activity record of every change.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const EVENT = 'social.page_comment'

/** Every permission comments need, beside messaging's. */
const COMMENT_SCOPES = [
  'pages_messaging', 'instagram_manage_messages',
  'pages_read_user_content', 'pages_manage_engagement', 'instagram_manage_comments',
]

const agentApp = (fixture: MetaFixture, userId = fixture.memberId, roles: string[] = ['admin']) => {
  const app = metaApp()
  registerCustomerCommsEndpointAgentRoutes(app, metaRouteDeps(fixture, userId, roles))
  return app
}

type Seeded = { juno: string; mira: string; system: string; archived: string; foreign: string; othersPrivate: string }

const withAgents = (run: (fixture: MetaFixture, agents: Seeded, managerOnly: string) => Promise<void>) =>
  withMetaFixture(async (fixture, addOrganization) => {
    const { prisma, organizationId, memberId, outsiderId, teamId, facebookEndpointId } = fixture
    const other = await addOrganization()
    const make = (data: Record<string, unknown>) => prisma.agent.create({
      data: { organizationId, ownerUserId: memberId, visibility: 'team', ...data } as never, select: { id: true },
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
    // A member holding the channel's manager grant without being an organisation administrator.
    const managerOnly = await prisma.user.create({
      data: { email: `manager-${randomUUID()}@example.test`, displayName: 'Mia Manager' }, select: { id: true },
    })
    await prisma.organizationMember.create({ data: { organizationId, userId: managerOnly.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId, userId: managerOnly.id } })
    await prisma.commsEndpointGrant.create({
      data: { endpointId: facebookEndpointId, userId: managerOnly.id, role: 'manager', grantedByUserId: memberId },
    })
    try {
      await run(fixture, agents, managerOnly.id)
    } finally {
      const triggers = await prisma.agentTrigger.findMany({ where: { agentId: { in: Object.values(agents) } }, select: { id: true } })
      for (const { id } of triggers) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      await prisma.agentTrigger.deleteMany({ where: { agentId: { in: Object.values(agents) } } })
      await prisma.agentBinding.deleteMany({ where: { agentId: { in: Object.values(agents) } } })
      await prisma.agent.deleteMany({ where: { id: { in: Object.values(agents) } } })
      await prisma.commsEndpointGrant.deleteMany({ where: { userId: managerOnly.id } })
      await prisma.teamMember.deleteMany({ where: { userId: managerOnly.id } })
      await prisma.organizationMember.deleteMany({ where: { userId: managerOnly.id } })
      await prisma.user.delete({ where: { id: managerOnly.id } })
    }
  })

const allowComments = (fixture: MetaFixture) => fixture.prisma.commsMetaPageConnection.update({
  where: { id: fixture.connectionId }, data: { grantedScopes: COMMENT_SCOPES },
})

const base = (fixture: MetaFixture, endpointId = fixture.facebookEndpointId) => `/api/comms/endpoints/${endpointId}`

const commentTriggers = (fixture: MetaFixture) => fixture.prisma.agentTrigger.findMany({
  where: { eventName: EVENT, scopeRef: fixture.facebookEndpointId },
  orderBy: { createdAt: 'asc' },
  select: { agentId: true, enabled: true, status: true },
})

databaseTest('a manager installs, changes, stops and turns back on the channel\'s comment agent, each change recorded', async () => {
  await withAgents(async (fixture, agents) => {
    await allowComments(fixture)
    const app = agentApp(fixture)
    try {
      const empty = await app.inject({ method: 'GET', url: `${base(fixture)}/comment-agent` })
      assert.equal(empty.statusCode, 200, empty.body)
      assert.deepEqual(empty.json().data, { agent: null })
      const candidates = await app.inject({ method: 'GET', url: `${base(fixture)}/comment-agent-candidates` })
      assert.deepEqual(candidates.json().data.agents.map((agent: { name: string }) => agent.name), ['Juno', 'Mira'],
        'team agents the viewer may see, never a system, archived, foreign or private one')

      const installed = await app.inject(mutation('PUT', `${base(fixture)}/comment-agent`, {
        agentId: agents.juno, mode: 'automatic', instructions: { general: 'Odpovídej česky, stručně 🙂' },
      }))
      assert.equal(installed.statusCode, 200, installed.body)
      const juno = installed.json().data
      assert.deepEqual([juno.agentId, juno.mode, juno.state, juno.installedBy, juno.instructions, juno.triggerPath], [
        agents.juno, 'automatic', 'live', { userId: fixture.memberId, authorized: true },
        { general: 'Odpovídej česky, stručně 🙂' }, `/admin/automations/triggers/${juno.triggerId}`,
      ])
      const read = (await app.inject({ method: 'GET', url: `${base(fixture)}/comment-agent` })).json().data
      assert.equal(read.agent.triggerId, juno.triggerId)
      assert.deepEqual((await app.inject({ method: 'GET', url: `${base(fixture)}/agent` })).json().data.agent, null,
        'the responding agent is a separate choice')

      const suggest = await app.inject(mutation('PUT', `${base(fixture)}/comment-agent`, {
        agentId: agents.juno, mode: 'suggest',
      }))
      assert.equal(suggest.statusCode, 200, suggest.body)
      assert.deepEqual([suggest.json().data.triggerId, suggest.json().data.mode, suggest.json().data.instructions],
        [juno.triggerId, 'suggest', { general: 'Odpovídej česky, stručně 🙂' }], 'an update, the instructions kept')

      const stopped = await app.inject(mutation('DELETE', `${base(fixture)}/comment-agent`, { stop: true }))
      assert.deepEqual([stopped.statusCode, stopped.json().data], [200, { stopped: true }])
      assert.deepEqual(await commentTriggers(fixture), [{ agentId: agents.juno, enabled: false, status: 'paused' }])
      assert.deepEqual((await app.inject(mutation('DELETE', `${base(fixture)}/comment-agent`, { stop: true }))).json().data,
        { stopped: false }, 'stopping twice is once')
      const paused = (await app.inject({ method: 'GET', url: `${base(fixture)}/comment-agent` })).json().data.agent
      assert.equal(paused.state, 'paused')

      const back = await app.inject(mutation('PUT', `${base(fixture)}/comment-agent`, {
        agentId: paused.agentId, mode: paused.mode, instructions: paused.instructions,
      }))
      assert.deepEqual([back.statusCode, back.json().data.state, back.json().data.triggerId], [200, 'live', juno.triggerId])

      const changes = await fixture.prisma.commsActivity.findMany({
        where: { endpointId: fixture.facebookEndpointId, kind: 'agent_access_changed' },
        orderBy: { createdAt: 'asc' },
        select: { actorUserId: true, detail: true },
      })
      const as = (mode: string) => ({ agentId: agents.juno, mode })
      assert.deepEqual(changes.map((change) => [change.actorUserId, change.detail]), [
        [fixture.memberId, { event: EVENT, from: null, to: as('automatic') }],
        [fixture.memberId, { event: EVENT, from: as('automatic'), to: as('suggest') }],
        [fixture.memberId, { event: EVENT, from: as('suggest'), to: null }],
        [fixture.memberId, { event: EVENT, from: null, to: as('suggest') }],
      ], 'who changed the comment agent, and from what to what')
    } finally {
      await app.close()
    }
  })
})

databaseTest('the refusal table: permissions, an email channel, an agent that cannot answer, a second agent, malformed requests', async () => {
  await withAgents(async (fixture, agents) => {
    const { prisma } = fixture
    const email = await prisma.commsEndpoint.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'email',
      externalAccountId: `support-${randomUUID()}@example.test`, label: 'Support', address: 'support@example.test',
      status: 'active',
      grants: { create: { userId: fixture.memberId, role: 'manager', grantedByUserId: fixture.memberId } },
    } })
    const app = agentApp(fixture)
    const put = (agentId: string, endpointId = fixture.facebookEndpointId, body: Record<string, unknown> = { mode: 'suggest' }) =>
      app.inject(mutation('PUT', `${base(fixture, endpointId)}/comment-agent`, { agentId, ...body }))
    const code = async (response: ReturnType<typeof put>) => {
      const answered = await response
      return [answered.statusCode, answered.json().error?.code]
    }
    try {
      const reconnect = await put(agents.juno)
      assert.deepEqual([reconnect.statusCode, reconnect.json().error], [409, {
        code: 'RECONNECT_FOR_COMMENTS', message: RECONNECT_FOR_COMMENTS,
      }], 'connected for messaging only: the sentence that says how to allow comments')
      assert.deepEqual((await app.inject({ method: 'GET', url: `${base(fixture)}/comment-agent-candidates` }))
        .json().data, { agents: [] })
      assert.deepEqual(await code(put(agents.juno, email.id)), [409, 'AGENT_ACCESS_UNAVAILABLE'],
        'comments are a Facebook and Instagram matter')

      await allowComments(fixture)
      assert.deepEqual(await code(put(agents.system)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.archived)), [409, 'AGENT_NOT_ELIGIBLE'])
      assert.deepEqual(await code(put(agents.foreign)), [404, 'NOT_FOUND'], 'another organisation\'s agent')
      assert.deepEqual(await code(put(agents.othersPrivate)), [404, 'NOT_FOUND'], 'an agent the manager may not see')
      assert.deepEqual(await code(put(randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'auto' })), [400, 'VALIDATION_ERROR'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, { mode: 'automatic', extra: true })),
        [400, 'VALIDATION_ERROR'])
      assert.deepEqual(await code(put(agents.juno, fixture.facebookEndpointId, {})), [400, 'VALIDATION_ERROR'],
        'the mode is always said')
      const noBody = await app.inject(mutation('DELETE', `${base(fixture)}/comment-agent`, {}))
      assert.equal(noBody.statusCode, 400, 'stopping says so explicitly')
      const foreignOrigin = await app.inject({
        method: 'PUT', url: `${base(fixture)}/comment-agent`,
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        payload: JSON.stringify({ agentId: agents.juno, mode: 'automatic' }),
      })
      assert.deepEqual([foreignOrigin.statusCode, foreignOrigin.json().error.code], [403, 'ORIGIN_FORBIDDEN'])
      assert.equal(await prisma.agentTrigger.count({ where: { agentId: { in: Object.values(agents) } } }), 0,
        'nothing was written by any refusal')

      // One comment agent per channel: a second is refused naming the first, who keeps answering.
      assert.equal((await put(agents.juno, fixture.facebookEndpointId, { mode: 'automatic' })).statusCode, 200)
      const second = await put(agents.mira)
      assert.deepEqual([second.statusCode, second.json().error.code, second.json().error.details],
        [409, 'RESPONDER_EXISTS', { agentName: 'Juno' }])
      assert.deepEqual(await commentTriggers(fixture), [{ agentId: agents.juno, enabled: true, status: 'active' }])

      await prisma.commsEndpoint.update({ where: { id: fixture.instagramEndpointId }, data: { status: 'disconnected' } })
      assert.deepEqual(await code(put(agents.mira, fixture.instagramEndpointId)), [409, 'AGENT_ACCESS_UNAVAILABLE'])
    } finally {
      await app.close()
    }
  })
})

databaseTest('someone who does not manage the channel is told it does not exist', async () => {
  await withAgents(async (fixture, agents, managerOnly) => {
    await allowComments(fixture)
    const manager = agentApp(fixture)
    await manager.inject(mutation('PUT', `${base(fixture)}/comment-agent`, { agentId: agents.juno, mode: 'automatic' }))
    await manager.close()
    // An organisation admin without the channel's grant, and a manager grant without the admin role, as `/agent`.
    for (const [userId, roles] of [[fixture.outsiderId, ['admin']], [managerOnly, ['member']]] as const) {
      const other = agentApp(fixture, userId, [...roles])
      try {
        for (const request of [
          { method: 'GET' as const, url: `${base(fixture)}/comment-agent` },
          { method: 'GET' as const, url: `${base(fixture)}/comment-agent-candidates` },
          mutation('PUT', `${base(fixture)}/comment-agent`, { agentId: agents.juno, mode: 'suggest' }),
          mutation('DELETE', `${base(fixture)}/comment-agent`, { stop: true }),
        ]) {
          const answered = await other.inject(request)
          assert.deepEqual([answered.statusCode, answered.json().error.code], [404, 'NOT_FOUND'], request.url)
        }
      } finally {
        await other.close()
      }
    }
    assert.deepEqual(await commentTriggers(fixture), [{ agentId: agents.juno, enabled: true, status: 'active' }],
      'nothing changed')
  })
})
